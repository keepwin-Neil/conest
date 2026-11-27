"""Win32 桌宠帧泵。仅做计时及同进程 PostMessageW，不负责绘制或垂直同步。"""

from __future__ import annotations

import ctypes
from ctypes import wintypes as W
from functools import lru_cache
from itertools import count
import operator
import os
import sys
import threading
from time import perf_counter_ns

__all__ = ["FramePump", "monitor_hz"]

_NS = 1_000_000_000
_MONITOR_DEFAULTTONEAREST = 2
_ENUM_CURRENT_SETTINGS = 0xFFFFFFFF  # (DWORD)-1
_DM_DISPLAYFREQUENCY = 0x00400000
_HIGH_RESOLUTION = 0x00000002  # CREATE_WAITABLE_TIMER_HIGH_RESOLUTION
_TIMER_ACCESS = 0x00100002  # SYNCHRONIZE | TIMER_MODIFY_STATE
_INFINITE = 0xFFFFFFFF
_HWND_BROADCAST = 0xFFFF
_UINTPTR_MAX = (1 << (ctypes.sizeof(W.HWND) * 8)) - 1
_cookies = count(1)


class _MonitorInfoExW(ctypes.Structure):
    _fields_ = [
        ("cbSize", W.DWORD),
        ("rcMonitor", W.RECT),
        ("rcWork", W.RECT),
        ("dwFlags", W.DWORD),
        ("szDevice", W.WCHAR * 32),
    ]


class _DevModeW(ctypes.Structure):
    # 完整 DEVMODEW；两处联合只列出显示设备使用的成员，大小和对齐相同。
    _fields_ = [
        ("dmDeviceName", W.WCHAR * 32),
        ("dmSpecVersion", W.WORD),
        ("dmDriverVersion", W.WORD),
        ("dmSize", W.WORD),
        ("dmDriverExtra", W.WORD),
        ("dmFields", W.DWORD),
        ("dmPosition", W.POINT),
        ("dmDisplayOrientation", W.DWORD),
        ("dmDisplayFixedOutput", W.DWORD),
        ("dmColor", ctypes.c_short),
        ("dmDuplex", ctypes.c_short),
        ("dmYResolution", ctypes.c_short),
        ("dmTTOption", ctypes.c_short),
        ("dmCollate", ctypes.c_short),
        ("dmFormName", W.WCHAR * 32),
        ("dmLogPixels", W.WORD),
        ("dmBitsPerPel", W.DWORD),
        ("dmPelsWidth", W.DWORD),
        ("dmPelsHeight", W.DWORD),
        ("dmDisplayFlags", W.DWORD),
        ("dmDisplayFrequency", W.DWORD),
        ("dmICMMethod", W.DWORD),
        ("dmICMIntent", W.DWORD),
        ("dmMediaType", W.DWORD),
        ("dmDitherType", W.DWORD),
        ("dmReserved1", W.DWORD),
        ("dmReserved2", W.DWORD),
        ("dmPanningWidth", W.DWORD),
        ("dmPanningHeight", W.DWORD),
    ]


def _bind(dll, name, args, result):
    fn = getattr(dll, name)
    fn.argtypes = args
    fn.restype = result
    return fn


class _Win32:
    def __init__(self):
        user = ctypes.WinDLL("user32", use_last_error=True)
        kernel = ctypes.WinDLL("kernel32", use_last_error=True)
        self.MonitorFromPoint = _bind(
            user, "MonitorFromPoint", [W.POINT, W.DWORD], W.HMONITOR
        )
        self.GetMonitorInfoW = _bind(
            user, "GetMonitorInfoW", [W.HMONITOR, ctypes.POINTER(_MonitorInfoExW)], W.BOOL
        )
        self.EnumDisplaySettingsW = _bind(
            user, "EnumDisplaySettingsW", [W.LPCWSTR, W.DWORD, ctypes.POINTER(_DevModeW)], W.BOOL
        )
        self.GetWindowThreadProcessId = _bind(
            user, "GetWindowThreadProcessId", [W.HWND, ctypes.POINTER(W.DWORD)], W.DWORD
        )
        self.PostMessageW = _bind(user, "PostMessageW", [W.HWND, W.UINT, W.WPARAM, W.LPARAM], W.BOOL)
        self.CreateEventW = _bind(
            kernel, "CreateEventW", [W.LPVOID, W.BOOL, W.BOOL, W.LPCWSTR], W.HANDLE
        )
        self.SetEvent = _bind(kernel, "SetEvent", [W.HANDLE], W.BOOL)
        try:
            self.CreateWaitableTimerExW = _bind(
                kernel, "CreateWaitableTimerExW", [W.LPVOID, W.LPCWSTR, W.DWORD, W.DWORD], W.HANDLE
            )
        except AttributeError:
            self.CreateWaitableTimerExW = None
        self.CreateWaitableTimerW = _bind(
            kernel, "CreateWaitableTimerW", [W.LPVOID, W.BOOL, W.LPCWSTR], W.HANDLE
        )
        self.SetWaitableTimer = _bind(
            kernel,
            "SetWaitableTimer",
            [W.HANDLE, ctypes.POINTER(ctypes.c_longlong), W.LONG, W.LPVOID, W.LPVOID, W.BOOL],
            W.BOOL,
        )
        self.WaitForMultipleObjects = _bind(
            kernel, "WaitForMultipleObjects", [W.DWORD, ctypes.POINTER(W.HANDLE), W.BOOL, W.DWORD], W.DWORD
        )
        self.CloseHandle = _bind(kernel, "CloseHandle", [W.HANDLE], W.BOOL)


@lru_cache(maxsize=1)
def _win32() -> _Win32:
    if sys.platform != "win32":
        raise OSError("FramePump requires Windows")
    return _Win32()


def _int(value, name: str) -> int:
    if isinstance(value, bool):
        raise TypeError(f"{name} must be an integer, not bool")
    try:
        return operator.index(value)
    except TypeError:
        raise TypeError(f"{name} must be an integer") from None


def monitor_hz(x: int, y: int) -> int:
    """查询虚拟桌面屏幕坐标对应的当前显示模式；屏外取最近的一屏。

    返回驱动报告的整数 Hz（可能在帧泵的范围以外）；查询失败或驱动只报告
    0/1（默认频率）时返回 60。不缓存显示模式，不查询合成器相位。
    """
    x, y = _int(x, "x"), _int(y, "y")
    if not (-(1 << 31) <= x < (1 << 31) and -(1 << 31) <= y < (1 << 31)):
        raise ValueError("screen coordinates must fit a Win32 POINT")
    try:
        api = _win32()
    except OSError:
        return 60
    monitor = api.MonitorFromPoint(W.POINT(x, y), _MONITOR_DEFAULTTONEAREST)
    if not monitor:
        return 60
    info = _MonitorInfoExW()
    info.cbSize = ctypes.sizeof(info)
    if not api.GetMonitorInfoW(monitor, ctypes.byref(info)) or not info.szDevice:
        return 60
    mode = _DevModeW()
    mode.dmSize = ctypes.sizeof(mode)
    if not api.EnumDisplaySettingsW(info.szDevice, _ENUM_CURRENT_SETTINGS, ctypes.byref(mode)):
        return 60
    if mode.dmFields & _DM_DISPLAYFREQUENCY and mode.dmDisplayFrequency > 1:
        return int(mode.dmDisplayFrequency)
    return 60


def _rate(value: int) -> int:
    hz = _int(value, "hz")
    if hz != 0 and not 60 <= hz <= 240:
        raise ValueError("hz must be 0 (paused) or 60..240")
    return hz


def _owner(api: _Win32, hwnd: int) -> tuple[int, int]:
    pid = W.DWORD()
    tid = api.GetWindowThreadProcessId(hwnd, ctypes.byref(pid))
    return tid, pid.value


def _deadline(epoch_ns: int, tick: int, hz: int) -> int:
    return epoch_ns + (tick * _NS + hz - 1) // hz


def _first_after(epoch_ns: int, now_ns: int, hz: int) -> int:
    """第一个严格晚于 now_ns 的期号；直接跳过任意数量的错过期号。"""
    return max(1, (now_ns - epoch_ns) * hz // _NS + 1)


class _Waiter:
    """工作线程持有计时器；控制线程只在帧泵锁内调用 wake()。"""

    def __init__(self, api: _Win32):
        self._api = api
        self._change = threading.Event()
        self._event = self._timer = None
        self._handles = None
        self.kind = "event"
        try:
            self._event = api.CreateEventW(None, False, False, None)  # auto-reset
            if not self._event:
                return
            if api.CreateWaitableTimerExW is not None:
                self._timer = api.CreateWaitableTimerExW(None, None, _HIGH_RESOLUTION, _TIMER_ACCESS)
            if self._timer:
                self.kind = "high-resolution"
            else:
                self._timer = api.CreateWaitableTimerW(None, False, None)  # auto-reset
                if self._timer:
                    self.kind = "standard"
            if self._timer:
                self._handles = (W.HANDLE * 2)(self._event, self._timer)
        except BaseException:
            self.close()
            raise

    def wake(self):
        self._change.set()
        if self._event:
            self._api.SetEvent(self._event)

    def wait_until(self, deadline_ns: int | None):
        if self._timer and deadline_ns is not None:
            remaining = deadline_ns - perf_counter_ns()
            if remaining <= 0:
                return
            # 负值是相对时间，单位 100 ns；单次触发，绝不让系统累积周期回调。
            due = ctypes.c_longlong(-((remaining + 99) // 100))
            if self._api.SetWaitableTimer(self._timer, ctypes.byref(due), 0, None, None, False):
                result = self._api.WaitForMultipleObjects(2, self._handles, False, _INFINITE)
                if result in (0, 1):  # 控制事件 / 计时器
                    return
            self._drop_timer()
            self.kind = "event"

        timeout = None if deadline_ns is None else max(0, deadline_ns - perf_counter_ns()) / _NS
        self._change.wait(timeout)
        # 清除后工作线程一定重新读锁保护的状态；合并控制事件不会丢状态变化。
        self._change.clear()

    def _drop_timer(self):
        if self._timer:
            self._api.CloseHandle(self._timer)
            self._timer = None
            self._handles = None

    def close(self):
        self._drop_timer()
        if self._event:
            self._api.CloseHandle(self._event)
            self._event = None


class FramePump:
    """向一个明确提供的本进程 HWND 发送帧通知，使用该窗口独占的自定义消息号。

    建议只用 WM_APP+n。在窗口线程处理此消息时，调用 consume(wParam)；
    返回 True 才绘帧。每个泵最多有一条已投递、尚未确认的消息。
    销毁 HWND 或卸下消息处理前必须 close()；已排队的一条旧消息即使被
    分派也不会生效。新实例如复用消息号，应传 wParam 识别旧实例消息。
    """

    def __init__(self, hwnd: int, message: int, hz: int = 60):
        hwnd = _int(hwnd, "hwnd")
        if not 0 < hwnd <= _UINTPTR_MAX or hwnd == _HWND_BROADCAST:
            raise ValueError("hwnd must identify a specific window")
        message = _int(message, "message")
        if not 0x0400 <= message <= 0xFFFF:
            raise ValueError("message must be a dedicated Win32 custom message (prefer WM_APP+n)")
        hz = _rate(hz)
        api = _win32()
        tid, pid = _owner(api, hwnd)
        if not tid or pid != os.getpid():
            raise ValueError("hwnd must be a live window owned by this process")
        self._api = api
        self._hwnd, self._message = hwnd, message
        self._window_owner = tid, pid
        self._cookie = next(_cookies)
        self._lock = threading.Lock()
        self._thread: threading.Thread | None = None
        self._waiter: _Waiter | None = None
        self._closed = False
        self._hz, self._revision, self._epoch_ns = hz, 0, 0
        self._pending: int | None = None  # 有物理投递时保存其速率代次
        self._dequeued_ns = 0

    @property
    def timer_kind(self) -> str | None:
        """诊断：high-resolution、standard、event；未运行或正在初始化时为 None。"""
        with self._lock:
            return self._waiter.kind if self._waiter is not None else None

    def start(self) -> None:
        """启动一次后台计时；重复 start() 无效，close() 后不可再启动。"""
        with self._lock:
            if self._closed:
                raise RuntimeError("FramePump is closed")
            if self._thread is not None:
                return
            if _owner(self._api, self._hwnd) != self._window_owner:
                raise ValueError("hwnd is no longer owned by the original window thread")
            thread = threading.Thread(target=self._run, name="FramePump", daemon=True)
            self._epoch_ns = perf_counter_ns()
            self._thread = thread
            try:
                thread.start()
            except Exception:
                self._thread = None
                raise

    def set_rate(self, hz: int) -> None:
        """0 暂停；60..240 切换速率。相同速率保留原节拍，可在启动前设置。"""
        hz = _rate(hz)
        with self._lock:
            if self._closed:
                raise RuntimeError("FramePump is closed")
            if hz == self._hz:
                return
            self._hz = hz
            self._revision += 1
            self._epoch_ns = perf_counter_ns()
            # 保留旧消息对队列槽的占用，直到窗口线程实际取出；旧消息不绘制。
            if self._waiter is not None:
                self._waiter.wake()

    def consume(self, wparam: int | None = None) -> bool:
        """仅在窗口线程收到专用帧消息时调用；True 表示这一帧可以绘制。"""
        if threading.get_native_id() != self._window_owner[0]:
            raise RuntimeError("consume() must run on the window thread")
        if wparam is not None and wparam != self._cookie:
            return False
        with self._lock:
            if self._closed or self._pending is None:
                return False
            ready = self._hz != 0 and self._pending == self._revision
            self._pending = None
            self._dequeued_ns = perf_counter_ns()
            return ready

    accept = consume

    def close(self) -> None:
        """停止投递并等待工作线程释放计时资源；可重复调用。"""
        with self._lock:
            if not self._closed:
                self._closed = True
                self._pending = None
                if self._waiter is not None:
                    self._waiter.wake()
            thread = self._thread
        if thread is not None and thread is not threading.current_thread():
            thread.join()

    def _run(self):
        waiter = None
        try:
            waiter = _Waiter(self._api)
            revision = -1
            tick = 1
            with self._lock:
                self._waiter = waiter
            while True:
                with self._lock:
                    if self._closed:
                        return
                    hz, epoch = self._hz, self._epoch_ns
                    if revision != self._revision:
                        revision, tick = self._revision, 1
                    deadline = None
                    if hz:
                        deadline = _deadline(epoch, tick, hz)
                        if deadline <= self._dequeued_ns:
                            # 上一通知仍占槽时错过的期号，取出后也不补发。
                            tick = _first_after(epoch, self._dequeued_ns, hz)
                            deadline = _deadline(epoch, tick, hz)
                        if deadline <= perf_counter_ns():
                            if _owner(self._api, self._hwnd) != self._window_owner:
                                return
                            posted = self._pending is None and self._api.PostMessageW(
                                self._hwnd, self._message, self._cookie, 0
                            )
                            if posted:
                                self._pending = revision  # 仅在 PostMessageW 成功后占槽
                            now = perf_counter_ns()
                            # 跳回原时间轴；迟到且下一期太近时再跳一期，避免密集连发。
                            guard = _NS // (2 * hz) if posted else 0
                            tick = _first_after(epoch, now + guard, hz)
                            deadline = _deadline(epoch, tick, hz)
                waiter.wait_until(deadline)
        finally:
            with self._lock:
                self._waiter = None
                self._pending = None
                self._closed = True
            if waiter is not None:
                waiter.close()
