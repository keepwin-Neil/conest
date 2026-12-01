"""原生小鲸鱼桌宠。Electron 拥有状态，子进程只做展示和鼠标反馈。"""
from __future__ import annotations

import ctypes
import json
import os
import random
import sys
import time
from ctypes import wintypes as W
from dataclasses import dataclass
from pathlib import Path
from queue import Empty, Full, Queue
from threading import Event, Thread

# 让独立展示目录保持只读，包括 Python 的模块缓存。
sys.dont_write_bytecode = True
BUNDLE = Path(__file__).resolve().parent

if sys.platform == "win32":
    import msvcrt

    try:
        # -I 不会把脚本目录写进 sys.path。仅定位此安装包内的展示模块。
        if not (BUNDLE / "nest" / "__init__.py").is_file():
            raise ImportError("原生小鲸鱼的展示模块缺失。")
        if sys.path[:1] != [str(BUNDLE)]:
            sys.path.insert(0, str(BUNDLE))
        from nest import petwin as win
        from nest.pet_whale_native import (
            CANCEL_MODE,
            CAPTURE_CHANGED,
            FRAME,
            WhaleBody,
            WhaleDesktop,
        )
    except ImportError as exc:
        if __name__ != "__main__":
            raise
        kind = "PILLOW_MISSING" if (exc.name or "").split(".")[0] == "PIL" or "_imaging" in str(exc) else "NATIVE_ERROR"
        print(f"{kind}: {exc}", file=sys.stderr)
        raise SystemExit(2) from None
else:
    win = None


ARTWORK = BUNDLE / "assets" / "blue-whale-pet.png"
MAX_LINE = 16 * 1024
WM_CLOSE = 0x0010
WM_MOUSEACTIVATE = 0x0021
WM_RBUTTONDOWN = 0x0204
MA_NOACTIVATE = 3
SWP_SHOWWINDOW = 0x0040
TPM_RIGHTBUTTON = 0x0002
WM_INPUT_LINE = 0x8040
WM_PET_MENU = 0x8041
LIFE_STATUS = {"想接着写", "先放一放", "写完一稿"}


@dataclass(frozen=True)
class Projection:
    role_id: str
    name: str
    location: str
    busy: bool
    paused: bool
    archive: bool
    revision: int
    activity: str | None = None

    @property
    def quiet(self):
        return self.busy or self.paused or self.archive

    @classmethod
    def parse(cls, row):
        strings = [row.get(key) for key in ("roleId", "name", "location")]
        flags = [row.get(key) for key in ("busy", "paused", "archive")]
        revision = row.get("revision")
        if not all(type(value) is str for value in strings) or not strings[0]:
            return None
        if not all(type(value) is bool for value in flags):
            return None
        if type(revision) is not int or not 0 <= revision <= 2**53 - 1:
            return None
        # JSON 转义也可能造出非 UTF-8 字符；在管道线程上过滤。
        for value in strings:
            value.encode("utf-8")
        activity = row.get("activity")
        if activity is not None and (type(activity) is not str or activity not in LIFE_STATUS):
            return None
        return cls(*strings, *flags, revision, activity)

    def identity(self):
        return dict(roleId=self.role_id, location=self.location, revision=self.revision)


def _lines(fd):
    """无缓冲读操作不占 Python 标准流的锁，窗口退出不等父端关管道。"""
    pending = b""
    oversized = False
    while chunk := os.read(fd, 4096):
        chunks = chunk.split(b"\n")
        for part in chunks[:-1]:
            yield b"" if oversized or len(pending) + len(part) > MAX_LINE else pending + part
            pending, oversized = b"", False
        if len(pending) + len(chunks[-1]) > MAX_LINE:
            pending, oversized = b"", True
        elif not oversized:
            pending += chunks[-1]
    if pending or oversized:
        yield pending


def _decode(line):
    try:
        row = json.loads(line.decode("utf-8"))
        if isinstance(row, dict):
            kind = row.get("type")
            if kind == "state":
                return Projection.parse(row)
            if kind in ("show", "close"):
                return kind
    except (ValueError, RecursionError):
        pass
    return None


if win is not None:
    user32 = win.user32

    class MONITORINFO(ctypes.Structure):
        _fields_ = [("cbSize", W.DWORD), ("rcMonitor", W.RECT), ("rcWork", W.RECT), ("dwFlags", W.DWORD)]

    for name, result, args in (
        ("DestroyWindow", W.BOOL, [W.HWND]),
        ("UnregisterClassW", W.BOOL, [W.LPCWSTR, W.HINSTANCE]),
        ("GetCapture", W.HWND, []),
        ("ClientToScreen", W.BOOL, [W.HWND, ctypes.POINTER(win.POINT)]),
        ("MonitorFromPoint", W.HMONITOR, [win.POINT, W.DWORD]),
        ("GetMonitorInfoW", W.BOOL, [W.HMONITOR, ctypes.POINTER(MONITORINFO)]),
        ("EndMenu", W.BOOL, []),
    ):
        function = getattr(user32, name)
        function.restype, function.argtypes = result, args


class NativeCompanion(win.NativePet if win else object):
    def __init__(self, projection, lines, output_fd):
        # 基类的构造和 run 会装配整个家。这里只初始化原渲染、鼠标和运动共用的字段。
        self.person = projection
        self.body = None
        self.clip = self.life = None
        self._line = ""
        self._alpha = self._hwnd = self._drag_origin = None
        self._tilt = self._look_now = 0.0
        self._squash = 1.0
        self._drag_velocity = (0.0, 0.0)
        self._hover = self._tracking = self._status_pinned = self._hidden = False
        self._rng = random.Random()
        self._last_tick = time.monotonic()
        self._next_walk = self._last_tick + self._rng.uniform(4, 10)
        self._whale = WhaleDesktop(self)
        if self._whale.layers is None:
            raise OSError("原生小鲸鱼的分层素材缺失或不可用。")
        self._last_room, self._base_x = "", 0.0
        self._status = self._projected_status()
        self._registered = self._closing = self._menu_open = False
        self._class_name = f"ConestNativeCompanion_{os.getpid()}"
        self._failure = None
        self._stop = Event()
        self._inbox, self._outbox = Queue(64), Queue(64)
        self._lines, self._output_fd = lines, output_fd
        self._writer = None

    def _artwork(self):
        return ARTWORK

    def _say(self, line, **kwargs):
        pass  # 原拖拽和休眠会清除气泡；展示端没有台词。

    def _speak(self):
        pass

    def _maybe_speak(self, now):
        pass

    def _sleeping(self):
        return False

    def _projected_status(self):
        p = self.person
        text = [" ".join(p.name.split())[:10], " ".join(p.location.split())[:10]]
        text.extend(label for label, on in (("忙碌", p.busy), ("暂停", p.paused), ("存档", p.archive)) if on)
        if p.activity and not p.quiet:
            text.append(p.activity)
        text = " · ".join(filter(None, text))
        font = win._status_font()
        if font.getlength(text) <= 190:
            return text
        while font.getlength(text + "…") > 190:
            text = text[:-1]
        return text.rstrip() + "…"

    def _status_text(self):
        return self._status

    def _place(self):
        point = win.POINT(*self._cursor())
        monitor = user32.MonitorFromPoint(point, 2)
        info = MONITORINFO(cbSize=ctypes.sizeof(MONITORINFO))
        if monitor and user32.GetMonitorInfoW(monitor, ctypes.byref(info)):
            area = info.rcWork
            left, top, right, bottom = area.left, area.top, area.right, area.bottom
        else:
            left, top = 0, 0
            right, bottom = user32.GetSystemMetrics(0), user32.GetSystemMetrics(1)
        # 沿用原小鲸鱼画布尺寸和落脚线。
        image, _ = self._compose()
        width, height = image.size
        self.body = WhaleBody(float(left), float(max(top, bottom - height)), width, height, left, top, right, bottom)
        self._last_room = self.person.location
        self._base_x = self.body.clamp_x(self._anchor_of(self.person.location))
        self.body.x = self._base_x

    def _sync_room(self):
        # 房间变化等拖放和显式走路结束，再投影到屏幕位置。
        if self._whale.press or self.body.mode in ("lift", "fall"):
            return
        if self._whale.manual_walk and self.body.mode == "walk":
            return
        self._whale.manual_walk = False
        super()._sync_room()

    def _move(self, dt):
        self._sync_room()
        super()._move(dt)

    def _emit(self, kind, **payload):
        try:
            self._outbox.put_nowait(dict(type=kind, **payload))
        except Full:
            raise RuntimeError("桌宠输出管道积压。") from None

    def _ack(self):
        p = self.person
        self._emit("state", **p.identity(), busy=p.busy, paused=p.paused, activity=p.activity)

    def _action(self, name):
        self._emit("action", action=name, roleId=self.person.role_id)

    def _read_pipe(self, hwnd):
        try:
            for line in self._lines:
                if self._stop.is_set():
                    return
                command = _decode(line)
                if command == "close":
                    break
                if command is None:
                    continue
                while not self._stop.is_set():
                    try:
                        self._inbox.put(command, timeout=.1)
                        break
                    except Full:
                        continue
                if self._stop.is_set() or not user32.PostMessageW(hwnd, WM_INPUT_LINE, 0, 0):
                    break
        except OSError:
            pass  # 父端中断管道等同 EOF。
        finally:
            if not self._stop.is_set():
                user32.PostMessageW(hwnd, WM_CLOSE, 0, 0)

    def _write_pipe(self, hwnd):
        try:
            while True:
                try:
                    row = self._outbox.get(timeout=.1)
                except Empty:
                    if self._stop.is_set():
                        return
                    continue
                data = memoryview((json.dumps(row, ensure_ascii=False, separators=(",", ":")) + "\n").encode("utf-8"))
                while data:
                    count = os.write(self._output_fd, data)
                    if not count:
                        raise OSError("stdout pipe closed")
                    data = data[count:]
        except OSError:
            if not self._stop.is_set():
                user32.PostMessageW(hwnd, WM_CLOSE, 0, 0)

    def _consume_input(self):
        try:
            command = self._inbox.get_nowait()
        except Empty:
            return
        if command == "show":
            self._show()
        elif command.role_id == self.person.role_id and command.revision >= self.person.revision:
            self.person = command
            self._status = self._projected_status()
            self._sync_room()
            self._ack()

    def _create_window(self):
        self._instance = win.kernel32.GetModuleHandleW(None)
        self._wndproc = win.WNDPROC(self._handle)
        wc = win.WNDCLASSW()
        wc.style, wc.lpfnWndProc = win.CS_DBLCLKS, self._wndproc
        wc.hInstance, wc.lpszClassName = self._instance, self._class_name
        self._registered = bool(user32.RegisterClassW(ctypes.byref(wc)))
        if not self._registered:
            raise ctypes.WinError()
        self._hwnd = user32.CreateWindowExW(
            win.WS_EX_LAYERED | win.WS_EX_TOPMOST | win.WS_EX_TOOLWINDOW | win.WS_EX_NOACTIVATE,
            self._class_name, "共栖 · 桌面伙伴", win.WS_POPUP,
            0, 0, 1, 1, None, None, self._instance, None,
        )
        if not self._hwnd:
            raise ctypes.WinError()

    def _show(self):
        if not user32.SetWindowPos(
            self._hwnd, win.HWND_TOPMOST, 0, 0, 0, 0,
            win.SWP_NOMOVE | win.SWP_NOSIZE | win.SWP_NOACTIVATE | SWP_SHOWWINDOW,
        ):
            raise ctypes.WinError()

    def _mouse_point(self, hwnd, lparam):
        # 鼠标消息是有符号的客户区坐标；合成消息也走同一条手势路径。
        point = win.POINT(ctypes.c_int16(lparam & 0xFFFF).value, ctypes.c_int16((lparam >> 16) & 0xFFFF).value)
        user32.ClientToScreen(hwnd, ctypes.byref(point))
        return point.x, point.y

    def _finish_press(self, point=None, *, cancel=False):
        if self._whale.press:
            self._whale.up(point or self._cursor(), time.monotonic(), self._move_existing_window, cancel=cancel)
        if self._hwnd and user32.GetCapture() == self._hwnd:
            user32.ReleaseCapture()

    def _menu(self, point):
        if self._menu_open:
            return
        menu = user32.CreatePopupMenu()
        if not menu:
            return
        self._menu_open = True
        try:
            for index, label in enumerate(("回家", "打开原私聊", "走两步", "收起"), 1):
                user32.AppendMenuW(menu, win.MF_STRING, index, label)
            choice = user32.TrackPopupMenu(
                menu, win.TPM_RETURNCMD | win.TPM_NONOTIFY | TPM_RIGHTBUTTON,
                *point, 0, self._hwnd, None,
            )
        finally:
            self._menu_open = False
            user32.DestroyMenu(menu)
        if self._closing:
            self._destroy_window()
        elif choice == 1:
            self._action("home")
        elif choice == 2:
            self._action("private")
        elif choice == 3:
            self._whale.walking()
        elif choice == 4:
            self._request_close()

    def _request_close(self):
        self._closing = True
        self._stop.set()
        if self._menu_open:
            user32.EndMenu()
        else:
            self._destroy_window()

    def _destroy_window(self):
        self._finish_press(cancel=True)
        self._whale.close()
        if self._hwnd:
            hwnd, self._hwnd = self._hwnd, None
            user32.DestroyWindow(hwnd)

    def _handle(self, hwnd, message, wparam, lparam):
        try:
            return self._dispatch(hwnd, message, wparam, lparam)
        except Exception as exc:
            # ctypes 回调不会把异常传播到消息循环；在退出后交给主函数报告。
            self._failure = exc
            self._request_close()
            return 0

    def _dispatch_mouse_button(self, hwnd, message, wparam, lparam):
        live = self._whale
        if message == WM_MOUSEACTIVATE:
            return MA_NOACTIVATE
        if message == win.WM_LBUTTONDOWN:
            live.down(self._mouse_point(hwnd, lparam), time.monotonic())
            user32.SetCapture(hwnd)
            return 0
        if message == win.WM_LBUTTONUP:
            self._finish_press(self._mouse_point(hwnd, lparam))
            return 0
        if message in (CAPTURE_CHANGED, CANCEL_MODE):
            self._finish_press(cancel=True)
            return 0
        if message == win.WM_LBUTTONDBLCLK:
            self._finish_press(cancel=True)
            self._action("private")
            return 0
        if message == WM_RBUTTONDOWN:
            return 0
        if message == win.WM_RBUTTONUP:
            user32.PostMessageW(hwnd, WM_PET_MENU, wparam, lparam)
            return 0
        return None

    def _dispatch_mouse_hover(self, hwnd, message, lparam):
        live = self._whale
        if message == win.WM_MOUSEMOVE:
            if live.press:
                live.motion(self._mouse_point(hwnd, lparam), time.monotonic(), self._move_existing_window)
                return 0
            if not self._tracking:
                track = win.TRACKMOUSEEVENT(ctypes.sizeof(win.TRACKMOUSEEVENT), win.TME_LEAVE, hwnd, 0)
                self._tracking = bool(user32.TrackMouseEvent(ctypes.byref(track)))
            self._hover = True
            return 0
        if message == win.WM_MOUSELEAVE:
            self._hover = self._tracking = False
            return 0
        if message == win.WM_NCHITTEST:
            return self._on_hit_test(lparam)
        return None

    def _dispatch_window(self, hwnd, message, wparam, lparam):
        live = self._whale
        if message == WM_INPUT_LINE:
            self._consume_input()
            return 0
        if message == WM_PET_MENU:
            self._menu(self._mouse_point(hwnd, lparam))
            return 0
        if message == FRAME:
            if live.pump and live.pump.consume(wparam):
                self._tick()
            return 0
        if message == win.WM_DISPLAYCHANGE:
            self._finish_press(cancel=True)
            self._place()
            live.on_visibility()
            return 0
        return None

    def _dispatch(self, hwnd, message, wparam, lparam):
        if message == win.WM_DESTROY:
            self._closing = True
            self._hwnd = None
            self._stop.set()
            self._whale.close()
            user32.PostQuitMessage(0)
            return 0
        if message == WM_CLOSE:
            self._request_close()
            return 0
        if not self._hwnd or self._closing:
            return user32.DefWindowProcW(hwnd, message, wparam, lparam)
        for result in (
            self._dispatch_window(hwnd, message, wparam, lparam),
            self._dispatch_mouse_button(hwnd, message, wparam, lparam),
            self._dispatch_mouse_hover(hwnd, message, lparam),
        ):
            if result is not None:
                return result
        return user32.DefWindowProcW(hwnd, message, wparam, lparam)

    def run(self):
        try:
            self._create_window()
            self._place()
            if not self._whale.attach():
                raise OSError("原生帧泵启动失败。")
            self._paint()
            if self._alpha is None:
                raise OSError(self._whale.surface.last_error or "原生分层窗口首帧提交失败。")
            self._show()
            self._emit("ready", hwnd=self._hwnd, renderer="native-layered", hz=self._whale.hz, **self.person.identity())
            self._ack()
            self._writer = Thread(target=self._write_pipe, args=(self._hwnd,), name="pet-output", daemon=True)
            self._writer.start()
            Thread(target=self._read_pipe, args=(self._hwnd,), name="pet-input", daemon=True).start()
            self._whale.reset_timing()
            message = W.MSG()
            while (result := user32.GetMessageW(ctypes.byref(message), None, 0, 0)) > 0:
                user32.TranslateMessage(ctypes.byref(message))
                user32.DispatchMessageW(ctypes.byref(message))
            if result < 0:
                raise ctypes.WinError()
            if self._failure is not None:
                raise self._failure
        finally:
            self._stop.set()
            self._request_close()
            if self._registered:
                user32.UnregisterClassW(self._class_name, self._instance)
            if self._writer is not None:
                self._writer.join(timeout=.35)


def main():
    if win is None:
        print("WINDOWS_REQUIRED: 原生桌宠需要 Windows。", file=sys.stderr)
        return 2
    try:
        input_fd, output_fd = sys.stdin.fileno(), sys.stdout.fileno()
        msvcrt.setmode(input_fd, os.O_BINARY)
        msvcrt.setmode(output_fd, os.O_BINARY)
        lines = _lines(input_fd)
        first = next(lines, None)
        if first is None:
            return 0
        projection = _decode(first)
        if not isinstance(projection, Projection):
            print("INPUT_ERROR: 第一条 NDJSON 必须是有效的 state。", file=sys.stderr)
            return 2
        NativeCompanion(projection, lines, output_fd).run()
        return 0
    except (OSError, ValueError, RuntimeError) as exc:
        print(f"NATIVE_ERROR: {exc}", file=sys.stderr)
        return 2


if __name__ == "__main__":
    raise SystemExit(main())
