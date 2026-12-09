"""桌宠：把她放到桌面上。

这一层只做两件事：

    **看得见她。**
    **点她说句话。**

不带动画、不带托管、不带自动行为——那些都属于"她过日子"，
已经在 `resident` 里跑着了。桌宠只是一个窗口，不是一套新逻辑。

---
关于立绘，有一条规矩值得单独说：

    **谁的就是谁的。**

这张图是哪个角色的，就只能给那个角色。不能因为"这张好看""大小合适"
就配给另一个人。做法上就是：

    立绘写在角色卡里（`persona["artwork"]`），没写就没有。

没有就画一个色块，写上名字。**色块比给错的图好。**
给错了，你会一直以为那个色块是别人。
"""
from __future__ import annotations

import json
import os
import tkinter as tk
from pathlib import Path
from tkinter import messagebox

from . import being as being_mod
from . import bubble as bubble_mod
from . import clock
from . import sprite as sprite_mod

# 立绘从哪儿找。**本目录的 assets/ 优先**——这样包是自足的，
# 拷到别的机器上也能看见人，不会只剩色块。
# 另外的立绘目录可以用环境变量 CONEST_PET_ASSETS 指定（多个用系统路径分隔符隔开）。
ASSET_DIRS = (
    Path(__file__).resolve().parent.parent / "assets",
    *(Path(p) for p in os.environ.get("CONEST_PET_ASSETS", "").split(os.pathsep) if p.strip()),
)

# 桌面上的高度。原项目用的就是 155。
PET_HEIGHT = 155
# 透明色。用一个人眼不会误认的洋红。
CHROMA = "#ff00ff"
# 没有立绘时的色块颜色
BLOCK = "#7f9ec4"
# 不透明时的底色
SOLID = "#efe6d8"

# 透明背景。
#
# 实测过了：Label + `-transparentcolor` 是好的——把窗口盖在桌面上，
# 同一点的屏幕像素前后不变，说明那块真的透出了桌面。
# （Canvas 那条路不行，会整块消失。所以这里坚持用 Label。）
#
# 透明之后桌面上只剩两样东西：她，和她的气泡。没有窗口，没有卡片底。
TRANSPARENT = os.environ.get("CONEST_PET_TRANSPARENT", "1") != "0"

# 单实例用的端口。一个角色一个，谁也不抢谁的。
PORT_BASE = 8770
ROLE_PORT = {"mama": 0, "long": 1, "whale": 2}

# 桌面场景里每个房间的大致位置（0–1 的相对坐标）。
# 这不是地图，是一张简图：能点、能走动、能看懂就够了。
SPOTS = {
    "厨房":   (0.14, 0.64),
    "客厅":   (0.38, 0.64),
    "走廊":   (0.56, 0.50),
    "女儿房": (0.76, 0.58),
    "主卧":   (0.52, 0.22),
    "门廊":   (0.90, 0.72),
    "浴室":   (0.22, 0.26),
}
SCENE_W, SCENE_H = 340, 230

TITLE = "共栖"


# ---- 读（不画）---------------------------------------------------------

def artwork(being) -> Path | None:
    """这个角色自己的立绘。

    只认角色卡上写的那一个。**不做任何猜测和分配**——
    没有就是没有。
    """
    name = str((being.persona or {}).get("artwork") or "").strip()
    if not name:
        return None
    path = Path(name)
    if path.is_file():
        return path
    for folder in ASSET_DIRS:
        candidate = folder / name
        if candidate.is_file():
            return candidate
    return None


def words(nest, role: str) -> str:
    """她最近主动说过的一句话。没说过就是空的。

    气泡只放这个；状态用状态栏显示，不要两处写一样的东西。
    """
    person = nest.person(role)
    rows = [
        row for row in nest.log.for_role(person.name)
        if row["kind"] == "talk"
        and row.get("data", {}).get("initiator") == "her"
    ]
    if rows:
        return rows[-1]["text"]
    for kind in ("table", "witness"):
        rows = [
            row for row in nest.log.for_role(person.name)
            if row["kind"] == kind and row.get("data", {}).get("said")
        ]
        if rows:
            return rows[-1]["data"]["said"]
    return ""


def headline(nest, role: str) -> str:
    """她现在最该说的一句。

    顺序是有意的：**她主动说过的 > 牌桌上说过的 > 看你做事时说过的 > 状态**。
    先让她说话，实在没有才播报状态——播报状态像仪表盘。
    """
    person = nest.person(role)
    said = _latest_said(nest, person.name)
    if said:
        return said
    return _status(person)


def _latest_said(nest, name: str) -> str:
    rows = [
        row for row in nest.log.for_role(name)
        if row["kind"] == "talk"
        and row.get("data", {}).get("initiator") == "her"
    ]
    if rows:
        return rows[-1]["text"]
    for kind in ("table", "witness"):
        rows = [
            row for row in nest.log.for_role(name)
            if row["kind"] == kind and row.get("data", {}).get("said")
        ]
        if rows:
            return rows[-1]["text"]
    return ""


def _status(person) -> str:
    parts = [person.location]
    if person.quiet:
        parts.append("想自己待一会儿")
    else:
        feelings = person.feelings_text()
        if feelings and feelings != "没什么特别的情绪":
            parts.append(feelings)
        else:
            parts.append(f"心情{person.mood_word()}")
    return "　".join(parts)


# ---- 画 ----------------------------------------------------------------

class Pet:
    """一个无边框、置顶、点得动的小窗口。"""

    def __init__(self, nest, role: str, slot: int = 0, scene: bool = False):
        self.nest = nest
        self.role = role
        self.slot = slot
        self.scene_mode = scene
        self.person = nest.person(role)
        self._drag = (0, 0)

        self.root = tk.Tk()
        self.root.title(TITLE)
        self.root.overrideredirect(True)
        self.root.attributes("-topmost", True)
        if TRANSPARENT:
            try:
                self.root.attributes("-transparentcolor", CHROMA)
            except tk.TclError:
                pass
        self.surface = CHROMA if TRANSPARENT else SOLID
        self.root.configure(bg=self.surface)

        self.bubble = tk.Label(
            self.root, text="", bg="#f7f2ea", fg="#3a3226",
            font=("Microsoft YaHei UI", 10), wraplength=230,
            justify="left", padx=12, pady=7, bd=0, width=22,
        )
        self.bubble.pack(pady=(0, 6))

        self.image = None if scene else self._load_artwork()
        self.atlas = None if scene else self._load_atlas()
        self.clip = sprite_mod.BY_NAME["idle"]
        self.atlas_book = sprite_mod.default_atlas()
        self.step = 0
        self._frame_job = None
        self._frame = None

        if scene:
            self.canvas = tk.Canvas(
                self.root, width=SCENE_W, height=SCENE_H,
                bg="#f3ede2", highlightthickness=0, bd=0,
            )
            self.canvas.pack()
            self.body = self.canvas
            self._draw_scene()
            self.canvas.bind("<Button-1>", self._click_scene)
        elif self.atlas is not None:
            # 有烘焙好的动作图集：会动。
            #
            # 用 Label 不用 Canvas：最小案例里 Label 是成功的，
            # Canvas 那版窗口在、点得到，但图不显示。少一个变量少一个坑。
            self.body = tk.Label(self.root, bg=self.surface, bd=0)
            self.body.pack()
            self._play("idle")
        elif self.image is not None:
            self.body = tk.Label(self.root, bg=self.surface, image=self.image, bd=0)
            self.body.pack()
        else:
            # 没有立绘就画个色块，写上名字。**不给错的图。**
            self.body = tk.Label(
                self.root, text=self.person.name, bg=BLOCK, fg="#ffffff",
                font=("Microsoft YaHei UI", 13), width=8, height=5, bd=0,
            )
            self.body.pack()

        self._place_bottom_right()
        self._bind()
        self.refresh()
        self.root.update_idletasks()
        self._place_bottom_right()
        self._raise()
        self._note_geometry()

    def _note_geometry(self) -> None:
        """把窗口落在哪写进 data/pet-start.log。

        桌宠"看不见"时，第一件事是查它到底在哪——
        可能在你没看的那块屏上，可能在任务栏后面。
        有坐标就能判断，没有就只能猜。
        """
        try:
            path = Path(self.nest.data) / "pet-start.log"
            path.parent.mkdir(parents=True, exist_ok=True)
            with path.open("a", encoding="utf-8") as handle:
                handle.write(
                    f"    window {self.person.name} at "
                    f"({self.root.winfo_x()},{self.root.winfo_y()}) "
                    f"{self.root.winfo_width()}x{self.root.winfo_height()}\n"
                )
        except Exception:
            pass

    def _raise(self) -> None:
        """把窗口真的抬到最前。

        `overrideredirect(True)` 之后，Tk 的 `-topmost` 在 Windows 上不生效——
        窗口建出来了、也"可见"，但被别的窗口盖着。所以这里直接叫 Win32 抬。

        踩过的坑：`overrideredirect` 的窗口，`winfo_id()` **本身就是顶层窗口**，
        没有 parent。先 `GetParent()` 会拿到 0，`SetWindowPos(0, HWND_TOPMOST)`
        作用在 NULL 上，静默失败——窗口看起来"健康"，就是不在屏幕上。
        所以这里用 `GetAncestor(GA_ROOT)`：有 parent 就往上找，没有就用自己。
        """
        try:
            self.root.lift()
            self.root.attributes("-topmost", True)
        except tk.TclError:
            pass
        try:
            import ctypes

            HWND_TOPMOST = -1
            GA_ROOT = 2
            SWP_NOSIZE, SWP_NOMOVE, SWP_NOACTIVATE = 0x0001, 0x0002, 0x0010
            user32 = ctypes.windll.user32
            user32.SetWindowPos.argtypes = [
                ctypes.c_void_p, ctypes.c_void_p,
                ctypes.c_int, ctypes.c_int, ctypes.c_int, ctypes.c_int,
                ctypes.c_uint,
            ]
            user32.GetAncestor.argtypes = [ctypes.c_void_p, ctypes.c_uint]
            user32.GetAncestor.restype = ctypes.c_void_p

            handle = self.root.winfo_id()
            root_handle = user32.GetAncestor(handle, GA_ROOT)
            if root_handle:
                handle = root_handle
            user32.SetWindowPos(
                handle, HWND_TOPMOST, 0, 0, 0, 0,
                SWP_NOSIZE | SWP_NOMOVE | SWP_NOACTIVATE,
            )
        except Exception:
            pass      # 非 Windows，或者被拦了，就当没这回事

    # ---- 场景 ---------------------------------------------------------

    def _draw_scene(self) -> None:
        """画一张简图：七个房间，她在其中一个。

        不是地图，是一个能看懂、能点的小平面。
        """
        canvas = self.canvas
        canvas.delete("all")
        canvas.create_text(
            SCENE_W // 2, 14, text="家", fill="#8a7d6a",
            font=("Microsoft YaHei UI", 9),
        )
        for room, (rx, ry) in SPOTS.items():
            x, y = rx * SCENE_W, ry * SCENE_H
            here = room == self.person.location
            canvas.create_oval(
                x - 10, y - 10, x + 10, y + 10,
                fill="#b8703f" if here else "#e2d8c6",
                outline="#cbbfa8",
            )
            canvas.create_text(
                x, y + 22, text=room, fill="#3a3226",
                font=("Microsoft YaHei UI", 8),
            )
            if here:
                canvas.create_text(
                    x, y - 26, text=self.person.name, fill="#b8703f",
                    font=("Microsoft YaHei UI", 9, "bold"),
                )

    def _click_scene(self, event) -> None:
        """点一个房间，她就走过去。点空白处，她说一句。

        走过去这件事会写进同一个事件日志——**桌面上的她和日志里的她是同一个人。**
        """
        for room, (rx, ry) in SPOTS.items():
            x, y = rx * SCENE_W, ry * SCENE_H
            if abs(event.x - x) <= 22 and abs(event.y - y) <= 22:
                result = self.nest.save_captured(self.role, "", going=room)
                self.person = self.nest.person(self.role)
                self._draw_scene()
                if result.get("moved"):
                    self._say(f"【开心】好，我去{room}。")
                elif result.get("error"):
                    self._say(result["error"])
                else:
                    self._say(f"我就在{room}。")
                return
        self._say(self.nest.say_pet(self.role))

    # ---- 素材 ---------------------------------------------------------

    def _load_artwork(self):
        path = artwork(self.person)
        if path is None:
            return None
        try:
            image = tk.PhotoImage(file=str(path))
        except tk.TclError:
            return None
        step = max(1, round(image.height() / PET_HEIGHT))
        if step > 1:
            image = image.subsample(step, step)
        return image

    def _load_atlas(self):
        """加载动作图集。帧数和格子大小从 PNG 元数据读，不靠猜。"""
        art = artwork(self.person)
        path = sprite_mod.motion_path(art)
        if path is None or not path.is_file():
            return None
        book = sprite_mod.load_motion(art)
        if book is None:
            return None
        try:
            atlas = tk.PhotoImage(file=str(path))
        except tk.TclError:
            return None
        self.atlas_book = book
        self.frame_w, self.frame_h = book.cell
        return atlas

    # ---- 播 -----------------------------------------------------------

    def _play(self, action: str) -> None:
        """换一段动作，从头播。"""
        if self.atlas is None:
            return
        if self._frame_job is not None:
            try:
                self.root.after_cancel(self._frame_job)
            except Exception:
                pass
            self._frame_job = None
        self.clip = sprite_mod.clip_for(action, self.atlas_book)
        self.step = 0
        self._show_frame()

    def _show_frame(self) -> None:
        if self.atlas is None:
            return
        x1, y1, x2, y2 = self.clip.box(
            self.step, frame_w=self.frame_w, frame_h=self.frame_h
        )
        frame = tk.PhotoImage()
        try:
            # Tk 的 image copy 能做真正的裁切（Python 层没有 crop）。
            self.root.tk.call(
                frame, "copy", self.atlas.name,
                "-from", x1, y1, x2, y2, "-to", 0, 0,
            )
        except tk.TclError:
            return
        scale = max(1, round(self.frame_h / PET_HEIGHT))
        if scale > 1:
            frame = frame.subsample(scale, scale)
        self._frame = frame          # 留着，不然会被回收
        self.body.configure(image=frame)
        self.body.image = frame
        self.step += 1
        if not self.clip.loop and self.step >= self.clip.frames:
            self._play("idle")           # 做完回到待机
            return
        self._frame_job = self.root.after(self.clip.frame_ms, self._show_frame)

    # ---- 位置 ---------------------------------------------------------

    def _work_area(self) -> tuple[int, int, int, int]:
        """鼠标所在那块屏幕的可用区域（已经扣掉任务栏）。

        多显示器时 `winfo_screenwidth()` 只给主屏的尺寸，
        桌宠就会跑到你不看的那块屏的右下角去——看上去就是"没有"。
        所以这里问 Windows 要鼠标所在显示器的 work area。
        """
        try:
            import ctypes
            from ctypes import wintypes

            user32 = ctypes.windll.user32

            class RECT(ctypes.Structure):
                _fields_ = [("left", wintypes.LONG), ("top", wintypes.LONG),
                            ("right", wintypes.LONG), ("bottom", wintypes.LONG)]

            class MONITORINFO(ctypes.Structure):
                _fields_ = [("cbSize", wintypes.DWORD), ("rcMonitor", RECT),
                            ("rcWork", RECT), ("dwFlags", wintypes.DWORD)]

            point = wintypes.POINT()
            user32.GetCursorPos(ctypes.byref(point))
            MONITOR_DEFAULTTONEAREST = 2
            user32.MonitorFromPoint.argtypes = [wintypes.POINT, wintypes.DWORD]
            user32.MonitorFromPoint.restype = ctypes.c_void_p
            monitor = user32.MonitorFromPoint(point, MONITOR_DEFAULTTONEAREST)
            info = MONITORINFO()
            info.cbSize = ctypes.sizeof(MONITORINFO)
            if monitor and user32.GetMonitorInfoW(monitor, ctypes.byref(info)):
                work = info.rcWork
                return work.left, work.top, work.right, work.bottom
        except Exception:
            pass
        return (0, 0,
                self.root.winfo_screenwidth(),
                self.root.winfo_screenheight())

    def _place_bottom_right(self) -> None:
        """鼠标那块屏的右下角，按她在家里排第几个往左错开一点。

        不错开就会叠在一起——两个桌宠一模一样的位置，只能看见一个。
        """
        self.root.update_idletasks()
        width = self.root.winfo_reqwidth()
        height = self.root.winfo_reqheight()
        left, top, right, bottom = self._work_area()
        slot = self.slot
        x = right - width - 48 - slot * (width + 24)
        y = bottom - height - 24
        self.root.geometry(f"{width}x{height}+{max(left, x)}+{max(top, y)}")

    # ---- 交互 ---------------------------------------------------------

    def _bind(self) -> None:
        for widget in (self.bubble, self.body):
            widget.bind("<ButtonPress-1>", self._press)
            widget.bind("<B1-Motion>", self._move)
            widget.bind("<Double-Button-1>", lambda _e: self.refresh())
            widget.bind("<Button-3>", self._menu)

    def _press(self, event) -> None:
        self._drag = (event.x_root - self.root.winfo_x(), event.y_root - self.root.winfo_y())

    def _move(self, event) -> None:
        x = event.x_root - self._drag[0]
        y = event.y_root - self._drag[1]
        self.root.geometry(f"+{x}+{y}")

    def _menu(self, event) -> None:
        menu = tk.Menu(self.root, tearoff=0)
        menu.add_command(label="说句话", command=self.refresh)
        menu.add_command(label="让她自己待一会儿", command=self._toggle_quiet)
        menu.add_command(label="看看她的一天", command=self._day)
        menu.add_separator()
        menu.add_command(label="不看了", command=self.root.destroy)
        menu.tk_popup(event.x_root, event.y_root)

    def _toggle_quiet(self) -> None:
        on = not self.person.quiet
        self.nest.quiet(self.role, on)
        self.person = self.nest.person(self.role)
        self._say("【困】好，我自己待一会儿。" if on else "【开心】我回来了。")

    def _day(self) -> None:
        messagebox.showinfo("她的一天", self.nest.day_text()[:2000], parent=self.root)

    # ---- 刷新 ---------------------------------------------------------

    def refresh(self) -> None:
        try:
            self.person = self.nest.person(self.role)
            self._say(headline(self.nest, self.role))
            if self.scene_mode:
                self._draw_scene()
        except Exception as exc:  # 窗口不该因为一条数据坏了
            self.bubble.configure(text=f"（{exc}）")

    def _say(self, text: str) -> None:
        """把一句话放进气泡，认得里面的【情绪】和<动作>。

        没有动画系统的时候，颜色是最便宜的表情：
        【开心】换个暖色，<眨眼>变成一行浅色的舞台提示。
        """
        bg, fg = bubble_mod.tone(text)
        self.bubble.configure(
            text=bubble_mod.with_stage(text), bg=bg, fg=fg,
        )
        beats = bubble_mod.beats(text)
        if beats:
            self._play(beats[0])

    def run(self) -> None:
        self.root.mainloop()

    def tick_refresh(self, every_ms: int = 60_000) -> None:
        self.refresh()
        self.root.after(every_ms, self.tick_refresh)

    def keep_on_top(self, every_ms: int = 5000) -> None:
        """每几秒抬一次。

        `-topmost` 只在你设置的那一刻有效。别的程序若也是 topmost
        （全屏应用、录屏工具、播放器），它会把桌面宠物压下去，而且
        不会再自己回来。所以这里定期抬一次——五分钟之内一定回到最上。
        """
        self._raise()
        self.root.after(every_ms, self.keep_on_top)


def slot_of(nest, role: str) -> int:
    """她在家里排第几个。桌宠按这个往左错开。"""
    ids = [being.id for being in nest.home.all() if being.seat != "爸爸"]
    try:
        return ids.index(role)
    except ValueError:
        return 0


def already_running(role: str) -> tuple[bool, object | None]:
    """同一个角色是不是已经有一个在桌上了。

    用占端口的方式判断，跨进程可靠：先到的那个占住端口，
    后到的 bind 失败就知道已经有一个了。这样双击两次不会叠出两个她。
    """
    import socket

    port = PORT_BASE + ROLE_PORT.get(role, 0)
    probe = socket.socket(socket.AF_INET, socket.SOCK_STREAM)
    probe.setsockopt(socket.SOL_SOCKET, socket.SO_REUSEADDR, 1)
    try:
        probe.bind(("127.0.0.1", port))
        probe.listen(1)
        return False, probe       # 拿到了，说明没有别人
    except OSError:
        probe.close()
        return True, None


def run(nest, role: str = "mama", *, refresh_ms: int = 60_000,
        slot: int | None = None, scene: bool = False,
        singleton: bool = True) -> None:
    """开窗，然后一直活着。

    用 pythonw 启动时没有控制台，出错会一声不响地消失。
    所以这里把异常写进 `data/pet-error.log`——看不见的失败最难查。
    """
    import traceback

    guard = None
    if singleton:
        taken, guard = already_running(role)
        if taken:
            return      # 已经有一个在桌上，不叠第二个

    try:
        pet = Pet(
            nest, role,
            slot=slot_of(nest, role) if slot is None else slot,
            scene=scene,
        )
        pet.tick_refresh(refresh_ms)
        pet.keep_on_top()
        pet.run()
    except Exception:
        try:
            path = nest.data / "pet-error.log"
            path.parent.mkdir(parents=True, exist_ok=True)
            path.write_text(traceback.format_exc(), encoding="utf-8")
        except Exception:
            pass
        raise
    finally:
        if guard is not None:
            guard.close()


def describe(nest, role: str) -> str:
    """不开窗口也能看它会长什么样。"""
    person = nest.person(role)
    art = artwork(person)
    if art is None:
        lines = [
            f"桌宠：{person.name}",
            f"  立绘：（没有）—— 会画一个色块，写上名字",
            f"  给她指定一张：python run.py face {role} <图片路径或资产名>",
        ]
    else:
        lines = [
            f"桌宠：{person.name}",
            f"  立绘：{art.name}",
        ]
    lines.extend([
        f"  高度：{PET_HEIGHT} 像素",
        f"  说话：{headline(nest, role)}",
        f"  位置：屏幕右下角，可拖动",
        f"  双击：换一句　右键：菜单",
    ])
    return "\n".join(lines)
