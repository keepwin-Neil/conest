"""桌宠的原生窗口：逐像素透明。

---
为什么不用 Tk

Tk 做透明只有 `-transparentcolor` 一条路——指定一个色键，把那个颜色抠掉。
问题在边缘：角色的头发、裙边是半透明的，和色键混在一起，
就变成一圈**紫边**。这不是参数没调好，是色键本身做不到。

这里换成 Windows 的**逐像素透明**（`UpdateLayeredWindow`）：
每个像素自带 alpha，边缘按 alpha 平滑过渡，没有色键，自然没有紫边。

代价是不能再用 Tk 的控件。所以这个文件自己画、自己收消息、自己弹菜单。
画用的是 PIL（打包里已有），消息循环用 ctypes 直接调 Win32。

气泡也在这里重做：贴合文字的小圆角框，不再是横贯一整条。
"""
from __future__ import annotations

import ctypes
import math
import os
import random
import time
from ctypes import wintypes
from functools import lru_cache
from pathlib import Path

from PIL import Image, ImageDraw, ImageFont

from . import bubble as bubble_mod
from . import clock, motion
from . import sprite as sprite_mod

user32 = ctypes.windll.user32
gdi32 = ctypes.windll.gdi32
kernel32 = ctypes.windll.kernel32

# ---- Win32 常量 --------------------------------------------------------

WS_POPUP = 0x80000000
WS_VISIBLE = 0x10000000
WS_EX_LAYERED = 0x00080000
WS_EX_TOPMOST = 0x00000008
WS_EX_TOOLWINDOW = 0x00000080
WS_EX_NOACTIVATE = 0x08000000

CS_DBLCLKS = 0x0008
ULW_ALPHA = 0x00000002
AC_SRC_OVER = 0x00
AC_SRC_ALPHA = 0x01
HWND_TOPMOST = -1
SWP_NOSIZE, SWP_NOMOVE, SWP_NOACTIVATE = 0x0001, 0x0002, 0x0010
HTTRANSPARENT = -1
WM_DESTROY = 0x0002
WM_TIMER = 0x0113
WM_LBUTTONDOWN = 0x0201
WM_LBUTTONUP = 0x0202
WM_LBUTTONDBLCLK = 0x0203
WM_MOUSEMOVE = 0x0200
WM_RBUTTONUP = 0x0205
WM_NCHITTEST = 0x0084
WM_MOUSELEAVE = 0x02A3
TME_LEAVE = 0x00000002
WM_APP = 0x8000
TRAY_ID = 1
NIM_ADD, NIM_MODIFY, NIM_DELETE = 0, 1, 2
NIF_MESSAGE, NIF_ICON, NIF_TIP = 0x01, 0x02, 0x04
IMAGE_ICON = 1
LR_LOADFROMFILE = 0x0010
SW_HIDE, SW_SHOW = 0, 5
WM_DISPLAYCHANGE = 0x007E
TPM_RETURNCMD = 0x0100
TPM_NONOTIFY = 0x0080
MF_STRING = 0x0000

# ---- 外观 --------------------------------------------------------------

FONT_PATH = r"C:\Windows\Fonts\msyh.ttc"
FONT_SIZE = 13
BUBBLE_BG = (247, 242, 234, 248)
BUBBLE_LINE = (206, 194, 176, 255)
BUBBLE_INK = (58, 50, 38, 255)
PAD_X, PAD_Y = 10, 6
RADIUS = 9
GAP = 4                 # 气泡和角色之间
SHADOW = 5              # 底下那层淡影的厚度
MAX_TEXT_WIDTH = 168
PET_HEIGHT = 150        # 角色在桌面上的高度（图集兜底时用）
MAX_SPEAK_PER_HOUR = 3  # 桌面上她主动开口的上限。一夜六小时最多十八句——
# 再多就不是"她在过日子"，是弹幕。
BUBBLE_HOLD = 2.0       # 气泡额外停留的秒数（读完再加这点）
TICK_MS = 40            # 心跳间隔：25fps
STATUS_H = 20           # 顶部状态条高度（始终占位）
ZONES = ("厨房", "客厅", "走廊", "女儿房", "主卧", "门廊", "浴室")
STATUS_RESERVE_W = 172  # 给状态条固定预留的宽度（始终占着，避免变宽变窄）


class POINT(ctypes.Structure):
    _fields_ = [("x", wintypes.LONG), ("y", wintypes.LONG)]


class SIZE(ctypes.Structure):
    _fields_ = [("cx", wintypes.LONG), ("cy", wintypes.LONG)]


class BLENDFUNCTION(ctypes.Structure):
    _fields_ = [
        ("BlendOp", ctypes.c_byte), ("BlendFlags", ctypes.c_byte),
        ("SourceConstantAlpha", ctypes.c_byte), ("AlphaFormat", ctypes.c_byte),
    ]


class TRACKMOUSEEVENT(ctypes.Structure):
    _fields_ = [
        ("cbSize", wintypes.DWORD), ("dwFlags", wintypes.DWORD),
        ("hwndTrack", wintypes.HWND), ("dwHoverTime", wintypes.DWORD),
    ]


class NOTIFYICONDATAW(ctypes.Structure):
    """托盘图标的数据结构（Vista 之后的版本）。"""

    _fields_ = [
        ("cbSize", wintypes.DWORD),
        ("hWnd", wintypes.HWND),
        ("uID", wintypes.UINT),
        ("uFlags", wintypes.UINT),
        ("uCallbackMessage", wintypes.UINT),
        ("hIcon", wintypes.HICON),
        ("szTip", wintypes.WCHAR * 128),
        ("dwState", wintypes.DWORD),
        ("dwStateMask", wintypes.DWORD),
        ("szInfo", wintypes.WCHAR * 256),
        ("uVersion", wintypes.UINT),
        ("szInfoTitle", wintypes.WCHAR * 64),
        ("dwInfoFlags", wintypes.DWORD),
        ("guidItem", ctypes.c_byte * 16),
        ("hBalloonIcon", wintypes.HANDLE),
    ]


class BITMAPINFOHEADER(ctypes.Structure):
    _fields_ = [
        ("biSize", wintypes.DWORD), ("biWidth", wintypes.LONG),
        ("biHeight", wintypes.LONG), ("biPlanes", wintypes.WORD),
        ("biBitCount", wintypes.WORD), ("biCompression", wintypes.DWORD),
        ("biSizeImage", wintypes.DWORD), ("biXPelsPerMeter", wintypes.LONG),
        ("biYPelsPerMeter", wintypes.LONG), ("biClrUsed", wintypes.DWORD),
        ("biClrImportant", wintypes.DWORD),
    ]


class BITMAPINFO(ctypes.Structure):
    _fields_ = [("bmiHeader", BITMAPINFOHEADER), ("bmiColors", wintypes.DWORD * 3)]


WNDPROC = ctypes.WINFUNCTYPE(
    ctypes.c_ssize_t, wintypes.HWND, wintypes.UINT,
    ctypes.c_size_t, ctypes.c_ssize_t,
)


class WNDCLASSW(ctypes.Structure):
    _fields_ = [
        ("style", wintypes.UINT), ("lpfnWndProc", WNDPROC),
        ("cbClsExtra", ctypes.c_int), ("cbWndExtra", ctypes.c_int),
        ("hInstance", wintypes.HINSTANCE), ("hIcon", wintypes.HANDLE),
        ("hCursor", wintypes.HANDLE), ("hbrBackground", wintypes.HBRUSH),
        ("lpszMenuName", wintypes.LPCWSTR), ("lpszClassName", wintypes.LPCWSTR),
    ]


# ---- 函数签名 ----------------------------------------------------------
# 64 位下必须写清楚，尤其是带字符串和指针的那些。不写的话
# 宽字符串会被当字节串传，窗口标题变成乱码，窗口也建不出来。

HWND = wintypes.HWND
UINT = wintypes.UINT
WPARAM = ctypes.c_size_t
LPARAM = ctypes.c_ssize_t
BOOL = wintypes.BOOL

user32.RegisterClassW.argtypes = [ctypes.POINTER(WNDCLASSW)]
user32.RegisterClassW.restype = wintypes.ATOM
user32.CreateWindowExW.argtypes = [
    wintypes.DWORD, wintypes.LPCWSTR, wintypes.LPCWSTR, wintypes.DWORD,
    ctypes.c_int, ctypes.c_int, ctypes.c_int, ctypes.c_int,
    HWND, HWND, wintypes.HINSTANCE, ctypes.c_void_p,
]
user32.CreateWindowExW.restype = HWND
user32.DefWindowProcW.argtypes = [HWND, UINT, ctypes.c_size_t, ctypes.c_ssize_t]
user32.DefWindowProcW.restype = ctypes.c_ssize_t
user32.GetMessageW.argtypes = [ctypes.POINTER(wintypes.MSG), HWND, UINT, UINT]
user32.GetMessageW.restype = ctypes.c_int
user32.TranslateMessage.argtypes = [ctypes.POINTER(wintypes.MSG)]
user32.DispatchMessageW.argtypes = [ctypes.POINTER(wintypes.MSG)]
user32.DispatchMessageW.restype = ctypes.c_void_p
user32.SetTimer.argtypes = [HWND, ctypes.c_size_t, UINT, ctypes.c_void_p]
user32.SetTimer.restype = ctypes.c_size_t
user32.SetWindowPos.argtypes = [
    HWND, HWND, ctypes.c_int, ctypes.c_int, ctypes.c_int, ctypes.c_int, UINT
]
user32.SetWindowPos.restype = BOOL
user32.GetWindowRect.argtypes = [HWND, ctypes.POINTER(wintypes.RECT)]
user32.GetWindowRect.restype = BOOL
user32.GetDC.argtypes = [HWND]
user32.GetDC.restype = ctypes.c_void_p
user32.ReleaseDC.argtypes = [HWND, ctypes.c_void_p]
user32.ReleaseDC.restype = ctypes.c_int
user32.CreatePopupMenu.restype = ctypes.c_void_p
user32.AppendMenuW.argtypes = [ctypes.c_void_p, UINT, ctypes.c_size_t, wintypes.LPCWSTR]
user32.TrackPopupMenu.argtypes = [
    ctypes.c_void_p, UINT, ctypes.c_int, ctypes.c_int, ctypes.c_int, HWND, ctypes.c_void_p
]
user32.TrackPopupMenu.restype = ctypes.c_int
user32.DestroyMenu.argtypes = [ctypes.c_void_p]
user32.GetCursorPos.argtypes = [ctypes.POINTER(POINT)]
user32.GetCursorPos.restype = BOOL
user32.SetCapture.argtypes = [HWND]
user32.ReleaseCapture.restype = BOOL
user32.PostMessageW.argtypes = [HWND, UINT, WPARAM, LPARAM]
user32.PostQuitMessage.argtypes = [ctypes.c_int]
user32.MessageBoxW.argtypes = [
    HWND, wintypes.LPCWSTR, wintypes.LPCWSTR, UINT
]
user32.GetSystemMetrics.argtypes = [ctypes.c_int]
user32.GetSystemMetrics.restype = ctypes.c_int
user32.TrackMouseEvent.argtypes = [ctypes.POINTER(TRACKMOUSEEVENT)]
user32.TrackMouseEvent.restype = wintypes.BOOL
shell32 = ctypes.windll.shell32
shell32.Shell_NotifyIconW.argtypes = [wintypes.DWORD, ctypes.POINTER(NOTIFYICONDATAW)]
shell32.Shell_NotifyIconW.restype = wintypes.BOOL
user32.LoadImageW.argtypes = [wintypes.HINSTANCE, wintypes.LPCWSTR, wintypes.UINT, ctypes.c_int, ctypes.c_int, wintypes.UINT]
user32.LoadImageW.restype = wintypes.HANDLE
user32.ShowWindow.argtypes = [wintypes.HWND, ctypes.c_int]
user32.SetForegroundWindow.argtypes = [wintypes.HWND]
user32.UpdateLayeredWindow.argtypes = [
    HWND, ctypes.c_void_p, ctypes.POINTER(POINT), ctypes.POINTER(SIZE),
    ctypes.c_void_p, ctypes.POINTER(POINT), wintypes.DWORD,
    ctypes.POINTER(BLENDFUNCTION), wintypes.DWORD,
]
user32.UpdateLayeredWindow.restype = BOOL
gdi32.CreateCompatibleDC.argtypes = [ctypes.c_void_p]
gdi32.CreateCompatibleDC.restype = ctypes.c_void_p
gdi32.CreateDIBSection.argtypes = [
    ctypes.c_void_p, ctypes.POINTER(BITMAPINFO), UINT,
    ctypes.POINTER(ctypes.c_void_p), ctypes.c_void_p, wintypes.DWORD,
]
gdi32.CreateDIBSection.restype = ctypes.c_void_p
gdi32.SelectObject.argtypes = [ctypes.c_void_p, ctypes.c_void_p]
gdi32.SelectObject.restype = ctypes.c_void_p
gdi32.DeleteObject.argtypes = [ctypes.c_void_p]
gdi32.DeleteDC.argtypes = [ctypes.c_void_p]
kernel32.GetModuleHandleW.argtypes = [wintypes.LPCWSTR]
kernel32.GetModuleHandleW.restype = wintypes.HINSTANCE


@lru_cache(maxsize=1)
def _font() -> ImageFont.FreeTypeFont:
    try:
        return ImageFont.truetype(FONT_PATH, FONT_SIZE)
    except OSError:
        return ImageFont.load_default()


@lru_cache(maxsize=1)
def _status_font():
    try:
        return ImageFont.truetype(FONT_PATH, 10)
    except OSError:
        return ImageFont.load_default()


def _wrap(text: str, font, limit: int) -> list[str]:
    """按像素宽度折行。中文没有空格，所以按字切。"""
    lines: list[str] = []
    current = ""
    for char in text:
        trial = current + char
        width = font.getbbox(trial)[2] - font.getbbox(trial)[0]
        if width > limit and current:
            lines.append(current)
            current = char
        else:
            current = trial
    if current:
        lines.append(current)
    return lines or [""]


class NativePet:
    """一个逐像素透明的桌面窗口。

    只做三件事：画、动、收鼠标。
    她的内容还是从同一个 Nest 里读——这一层不产生任何状态。
    """

    def __init__(self, nest, role: str):
        self.nest = nest
        self.role = role
        self.person = nest.person(role)
        self._line = ""
        self._tone = (BUBBLE_BG, BUBBLE_INK)
        self._drag_origin = None
        self._window_origin = None
        self._alpha = None
        self._hwnd = None

        self.atlas_path = sprite_mod.motion_path(self._artwork())
        self.book = sprite_mod.load_motion(self._artwork()) if self.atlas_path else None
        self.atlas = None
        if self.atlas_path and self.atlas_path.is_file() and self.book:
            try:
                self.atlas = Image.open(self.atlas_path).convert("RGBA")
            except OSError:
                self.book = None

        self.clip = self.book.get("idle") if self.book else None
        self.step = 0
        self._started = clock.now()

        # 实时骨骼：有骨骼就用骨骼，没有就退回图集。
        # 图集是 24 帧一格一格的；骨骼可以按任意时刻取姿态，动作才顺。
        self.rig = None
        self.rig_name = ""
        self.t = 0.0
        self.life = None
        try:
            from . import rigplay

            art = self._artwork()
            if art is not None:
                self.rig = rigplay.build_rig(art)
                self.rig_name = art.name
                if self.rig is not None:
                    self.life = rigplay.Life()
        except Exception:
            self.rig = None

        # 走动与抛掷
        self.body: motion.Body | None = None
        self._rng = random.Random()
        self._next_walk = time.monotonic() + self._rng.uniform(4, 10)
        self._drag_sample = None
        self._drag_velocity = (0.0, 0.0)
        self._tilt = 0.0          # 身体倾斜（度）
        self._squash = 1.0        # 压扁比例（1 = 正常）
        self._look_now = 0.0      # 视线角度（缓动后的）
        self._hover = False       # 鼠标是不是在她身上
        self._tracking = False    # 有没有在等"鼠标离开"的消息
        self._status_pinned = False   # 右键菜单里固定显示状态
        self._last_room = ""          # 上一次看到的房间（决定她该站哪一段）
        self._base_x = 0.0            # 她那个房间在屏幕上的位置
        self._line_until = 0.0        # 气泡什么时候消失
        self._next_speak = time.monotonic() + self._rng.uniform(15, 40)
        self._spoken_since = time.monotonic()
        self._spoken_count = 0
        self._tray = None
        self._tray_icon = None
        self._hidden = False
        self._last_tick = time.monotonic()
        self._whale = None
        self._whale_capture = False
        if self.role == 'whale' and self.rig_name == 'blue-whale-pet.png':
            try:
                from .pet_whale_native import WhaleDesktop
                bundled=Path(__file__).resolve().parents[1]/'assets'/'blue-whale-pet.png'
                if self._artwork().resolve()==bundled.resolve():
                    self._whale = WhaleDesktop(self)
            except (ImportError, OSError, ValueError, KeyError):
                pass  # Missing art/runtime keeps the original renderer available.

    # ---- 素材 ---------------------------------------------------------

    def _artwork(self):
        from . import pet as pet_mod

        return pet_mod.artwork(self.person)

    def _sprite(self) -> Image.Image | None:
        if self._whale:
            return self._whale.sprite()
        clip = self.clip or (self.book.get("idle") if self.book else None)
        if self.rig is not None:
            from . import rigplay

            try:
                image = rigplay.render(
                    self.rig, self.rig_name, clip.name if clip else "idle",
                    self.t, self.life, self._look(),
                    self.body.phase if self.body else 0.0,
                    1.0 if (self.body and self.body.mode == "walk") else 0.0,
                )
                return rigplay.deform(image, tilt=self._tilt, squash=self._squash)
            except Exception:
                self.rig = None      # 坏了就退回图集，不要整只桌宠挂掉
        if self.atlas is None or self.book is None:
            return None
        x1, y1, x2, y2 = clip.box(
            self.step, frame_w=self.book.cell[0], frame_h=self.book.cell[1]
        )
        frame = self.atlas.crop((x1, y1, x2, y2))
        if frame.height > PET_HEIGHT:
            scale = PET_HEIGHT / frame.height
            frame = frame.resize(
                (max(1, round(frame.width * scale)), PET_HEIGHT),
                Image.LANCZOS,
            )
        return frame

    # ---- 画 -----------------------------------------------------------

    def _compose(self) -> tuple[Image.Image, str]:
        font = _font()
        text = bubble_mod.with_stage(self._line).strip()
        lines = _wrap(text, font, MAX_TEXT_WIDTH) if text else []

        sprite = self._sprite()
        sprite_w = sprite.width if sprite else 90
        sprite_h = sprite.height if sprite else 90

        if lines:
            text_w = max(
                font.getbbox(line)[2] - font.getbbox(line)[0] for line in lines
            )
            text_h = sum(
                font.getbbox(line)[3] - font.getbbox(line)[1] + 2 for line in lines
            )
            bubble_w = text_w + PAD_X * 2
            bubble_h = text_h + PAD_Y * 2
        else:
            bubble_w = bubble_h = 0

        status_shown = self._hover or self._status_pinned
        # 状态条出现时才占那块高度。
        #
        # 之前写成 `STATUS_H if (...) else STATUS_H`——两个分支一样，
        # 等于永远占着。结果是她站在一个大框里，上下左右全是空的。
        # 我原本担心"一显示就把人往下推"，但那是**窗口定位**要解决的问题
        # （已经按底部对齐），不是靠永远空出一块来回避。
        strip_h = STATUS_H if status_shown else 0

        # 宽度同理：只有真显示状态条时才为它留宽度，平时按立绘本身收窄。
        width_hint = max(sprite_w, bubble_w)
        if status_shown:
            width_hint = max(width_hint, STATUS_RESERVE_W)
        width = width_hint + SHADOW * 2

        height = strip_h + bubble_h + (GAP if lines else 0) + sprite_h + SHADOW
        if self._whale:
            width,height=220,243
        sprite_y=height-SHADOW-sprite_h if self._whale else strip_h+bubble_h+(GAP if lines else 0)
        bubble_top=max(STATUS_H,sprite_y+17-GAP-bubble_h) if self._whale else strip_h+SHADOW
        status_top=bubble_top-STATUS_H if self._whale else 0

        canvas = Image.new("RGBA", (width, height), (0, 0, 0, 0))
        draw = ImageDraw.Draw(canvas)

        if status_shown:
            self._draw_status(draw, width, status_top)

        if lines:
            left = (width - bubble_w) // 2
            top = bubble_top
            # 一点投影，让气泡浮起来
            draw.rounded_rectangle(
                (left + 1, top + 2, left + bubble_w + 1, top + bubble_h + 2),
                RADIUS, fill=(0, 0, 0, 34),
            )
            draw.rounded_rectangle(
                (left, top, left + bubble_w, top + bubble_h),
                RADIUS, fill=self._tone[0], outline=BUBBLE_LINE, width=1,
            )
            y = top + PAD_Y
            for line in lines:
                line_w = font.getbbox(line)[2] - font.getbbox(line)[0]
                draw.text(
                    (left + (bubble_w - line_w) // 2, y),
                    line, font=font, fill=self._tone[1],
                )
                y += font.getbbox(line)[3] - font.getbbox(line)[1] + 2

        if sprite is not None:
            sx = (width - sprite.width) // 2
            canvas.alpha_composite(sprite, (sx, sprite_y))
        elif not lines:
            draw.rounded_rectangle(
                (SHADOW, SHADOW + strip_h, SHADOW + 90, SHADOW + strip_h + 70),
                8, fill=pet_block_colour(),
            )
            draw.text(
                (SHADOW + 12, SHADOW + strip_h + 28), self.person.name,
                font=font, fill=(255, 255, 255, 255),
            )

        return canvas, ""

    def _status_text(self) -> str:
        """状态栏上写什么。

        和气泡分工：**气泡是她说的话，状态栏是数字。**
        两边写一样的东西，就等于没有状态栏。
        """
        person = self.person
        needs = person.needs
        bits = []
        mood = person.mood_word() if hasattr(person, "mood_word") else ""
        if mood:
            bits.append(f"心情 {mood}")
        bits.append(f"饱 {round(needs.satiety)}")
        bits.append(f"精神 {round(needs.energy)}")
        if needs.missing >= 55:
            bits.append("想你")
        if person.quiet:
            bits.append("想静静")
        return " · ".join(bits)

    def _draw_status(self, draw, width: int, top=0) -> None:
        """一条半透明的小条，贴着顶部。"""
        font = _status_font()
        text = self._status_text()
        text_w = font.getbbox(text)[2] - font.getbbox(text)[0]
        bar_w = min(width - SHADOW * 2, max(120, text_w + 18))
        left = (width - bar_w) // 2
        draw.rounded_rectangle(
            (left, top + 2, left + bar_w, top + STATUS_H - 2),
            7, fill=(28, 26, 24, 205),
        )
        draw.text(
            (left + (bar_w - text_w) // 2, top + 4), text,
            font=font, fill=(240, 232, 220, 255),
        )

    # ---- 贴到窗口 -----------------------------------------------------

    def _paint(self) -> None:
        image, _ = self._compose()
        width, height = image.size
        if self._whale and self._whale.surface:
            b=self.body
            if b:
                xy=(round(b.x),round(b.y))
            else:
                bounds=wintypes.RECT();user32.GetWindowRect(self._hwnd,ctypes.byref(bounds));xy=(bounds.left,bounds.top)
            if self._whale.surface.present(image,*xy):
                self._alpha=(image.getchannel('A').tobytes(),width,height)
            return
        world = self._window_origin or (0, 0)
        if self._hwnd:
            rect = wintypes.RECT()
            user32.GetWindowRect(self._hwnd, ctypes.byref(rect))
            world = (rect.left, rect.top)

        # PIL 是直通 alpha；Win32 要**预乘** alpha。
        data = bytearray(image.tobytes("raw", "BGRA"))
        alpha = image.getchannel("A").tobytes()
        for index in range(len(alpha)):
            a = alpha[index]
            if a == 255:
                continue
            base = index * 4
            if a == 0:
                data[base] = data[base + 1] = data[base + 2] = 0
            else:
                data[base] = data[base] * a // 255
                data[base + 1] = data[base + 1] * a // 255
                data[base + 2] = data[base + 2] * a // 255
        self._alpha = (alpha, width, height)

        screen_dc = user32.GetDC(None)
        memory_dc = gdi32.CreateCompatibleDC(screen_dc)

        info = BITMAPINFO()
        info.bmiHeader.biSize = ctypes.sizeof(BITMAPINFOHEADER)
        info.bmiHeader.biWidth = width
        info.bmiHeader.biHeight = -height
        info.bmiHeader.biPlanes = 1
        info.bmiHeader.biBitCount = 32
        info.bmiHeader.biCompression = 0

        bits = ctypes.c_void_p()
        bitmap = gdi32.CreateDIBSection(
            screen_dc, ctypes.byref(info), 0, ctypes.byref(bits), None, 0
        )
        ctypes.memmove(bits, bytes(data), len(data))
        gdi32.SelectObject(memory_dc, bitmap)

        size = SIZE(width, height)
        source = POINT(0, 0)
        destination = POINT(world[0], world[1])
        blend = BLENDFUNCTION(AC_SRC_OVER, 0, 255, AC_SRC_ALPHA)

        user32.UpdateLayeredWindow(
            self._hwnd, screen_dc, ctypes.byref(destination), ctypes.byref(size),
            memory_dc, ctypes.byref(source), 0, ctypes.byref(blend), ULW_ALPHA,
        )

        gdi32.DeleteObject(bitmap)
        gdi32.DeleteDC(memory_dc)
        user32.ReleaseDC(None, screen_dc)

    # ---- 位置 ---------------------------------------------------------

    def _work_area(self):
        try:
            class RECT(ctypes.Structure):
                _fields_ = [("left", wintypes.LONG), ("top", wintypes.LONG),
                            ("right", wintypes.LONG), ("bottom", wintypes.LONG)]

            class MONITORINFO(ctypes.Structure):
                _fields_ = [("cbSize", wintypes.DWORD), ("rcMonitor", RECT),
                            ("rcWork", RECT), ("dwFlags", wintypes.DWORD)]

            point = POINT()
            user32.GetCursorPos(ctypes.byref(point))
            user32.MonitorFromPoint.argtypes = [POINT, wintypes.DWORD]
            user32.MonitorFromPoint.restype = ctypes.c_void_p
            monitor = user32.MonitorFromPoint(point, 2)
            info = MONITORINFO()
            info.cbSize = ctypes.sizeof(MONITORINFO)
            if monitor and user32.GetMonitorInfoW(monitor, ctypes.byref(info)):
                work = info.rcWork
                return work.left, work.top, work.right, work.bottom
        except Exception:
            pass
        return 0, 0, user32.GetSystemMetrics(0), user32.GetSystemMetrics(1)

    def _place(self) -> None:
        image, _ = self._compose()
        width, height = image.size
        left, top, right, bottom = self._work_area()
        slot = 0
        try:
            from . import pet as pet_mod

            slot = pet_mod.slot_of(self.nest, self.role)
        except Exception:
            pass
        x = right - width - 40 - slot * (width + 20)
        y = bottom - height - (0 if self._whale else 20)
        user32.SetWindowPos(
            self._hwnd, HWND_TOPMOST, max(left, x), max(top, y),
            width, height, SWP_NOACTIVATE,
        )
        body_type=motion.Body
        if self._whale:
            from .pet_whale_native import WhaleBody
            body_type=WhaleBody
        self.body = body_type(
            x=float(max(left, x)), y=float(max(top, y)),
            width=width, height=height,
            left=left, top=top, right=right, bottom=bottom,
        )
        self._last_room = self.person.location
        self._base_x = self._anchor_of(self.person.location)
        self.body.x = self._base_x

    # ---- 说 -----------------------------------------------------------

    def _say(self, line: str, *, hold: float = BUBBLE_HOLD) -> None:
        """放一句话进气泡，并记下它什么时候该消失。

        气泡不会自己消失是之前最明显的一个毛病——她说了「浴室的镜子起雾了」，
        然后就一直挂在那儿，像一张贴纸。Coopanion 的做法是说完停两三秒就走，
        这里照做：话越短停得越短，长句给足时间读完。
        """
        self._line = line
        self._tone = bubble_mod.tone(line)
        if line:
            # 一秒钟读四五个字，最短 2.5 秒，最长 9 秒
            span = len(line) / 4.5
            self._line_until = time.monotonic() + max(2.5, min(9.0, span + hold))
        else:
            self._line_until = 0.0

    def refresh(self) -> None:
        from . import pet as pet_mod

        try:
            self.person = self.nest.person(self.role)
            # 只在**有新话**的时候换气泡。同一句话不该被反复重置计时。
            newest = pet_mod.words(self.nest, self.role)
            if newest and newest != self._line:
                self._say(newest)
        except Exception:
            self._line = ""
        self.step = 0
        if self.body and not (self._whale and (self._whale.press or self._whale.manual_walk)):
            self._sync_room()
        self._paint()

    def play(self, action: str) -> None:
        if self._whale and self._whale.play(action):
            return
        if self.book is None:
            return
        self.clip = sprite_mod.clip_for(action, self.book)
        self.t = 0.0
        self.step = 0

    # ---- 消息 ---------------------------------------------------------

    def _on_hit_test(self, lparam):
        if not self._alpha:
            return None
        alpha, width, height = self._alpha
        x = ctypes.c_int16(lparam & 0xFFFF).value
        y = ctypes.c_int16((lparam >> 16) & 0xFFFF).value
        rect = wintypes.RECT()
        user32.GetWindowRect(self._hwnd, ctypes.byref(rect))
        px, py = x - rect.left, y - rect.top
        if 0 <= px < width and 0 <= py < height:
            return None if alpha[py * width + px] > 12 else HTTRANSPARENT
        return HTTRANSPARENT

    def _speak(self) -> None:
        """真的让她说一句话。

        菜单上写着"说句话"，但之前只调了 refresh()——那是"重新读一遍她说过的话"，
        她没说过的就什么也不会发生。**菜单上写着的事，点下去就得真发生。**
        """
        from . import clock, daily

        try:
            line = daily.pick(
                self.person,
                self.nest.home,
                today_acts=[],
                mates=[],
                seed=self._rng.randint(0, 9999),
                said_recently=daily.recent_small_talk(self.nest.log),
            )
        except Exception:
            line = ""
        if not line:
            line = "嗯，我在。"
        self.nest.log.append(
            self.person.name, "talk", line,
            at=clock.stamp(), speaker="assistant", initiator="her", small=True,
        )
        self._say(line)
        self._paint()

    def _zone_of(self, x: float) -> str:
        """屏幕横坐标落在哪一段。**这只是画面，不是她的房间。**"""
        if self.body is None:
            return ""
        span = max(1.0, float(self.body.right - self.body.left - self.body.width))
        ratio = (x - self.body.left) / span
        index = max(0, min(len(ZONES) - 1, int(ratio * len(ZONES))))
        return ZONES[index]

    def _anchor_of(self, room: str) -> float:
        """某个房间在屏幕上大概落在哪儿。"""
        if self.body is None:
            return 0.0
        left = float(self.body.left)
        span = max(1.0, float(self.body.right - self.body.left - self.body.width))
        try:
            index = ZONES.index(room)
        except ValueError:
            index = 1
        # 取那一段的中间
        return left + span * (index + 0.5) / len(ZONES)

    def _sync_room(self) -> None:
        """屏幕位置**不再决定房间**。

        这一条以前是反的：把屏幕横坐标切成七段，走到哪段就算进了哪个房间，
        然后写一条 move 事件。于是她在屏幕上挪几步，日志里就"换房间"了。

        实测：两分钟换十五次区域，每 8 秒一次——那几句对话就跨了五个房间，
        完全不像一个人在一个屋子里。

        **根子上错了**：一个人在客厅里可以走上几十步、挪到窗边又回来，
        那都是同一个客厅。屏幕位置是画面，房间是状态，两者不是一回事。

        现在反过来：
            房间由她自己决定（tick 引擎、目标、意图）
            桌宠只是**跟着她所在的房间**换到对应的位置
            她在那个位置附近随便走，不会因此"换房间"
        """
        if self.body is None or self._drag_origin is not None:
            return
        if self._whale and self._whale.resting:return
        room = self.person.location
        if room == self._last_room:
            return
        self._last_room = room
        # 她换房间了（是 tick 引擎让她换的，不是屏幕走出来的）。
        # 桌宠跟着挪过去。
        self._base_x = self._anchor_of(room)
        self.body.walk_to(self._base_x)

    # ---- 托盘 ---------------------------------------------------------

    def _tray_image(self):
        """用她自己的第一帧做托盘图标——不要拿一个通用图标糊弄。"""
        sprite = self._sprite()
        if sprite is None:
            return None
        try:
            path = Path(self.nest.data) / "tray.ico"
            path.parent.mkdir(parents=True, exist_ok=True)
            sprite.resize((32, 32), Image.LANCZOS).save(path, sizes=[(32, 32)])
            return str(path)
        except Exception:
            return None

    def _add_tray(self) -> None:
        """把图标放进系统托盘。"""
        icon_path = self._tray_image()
        handle = None
        if icon_path:
            handle = user32.LoadImageW(
                None, icon_path, IMAGE_ICON, 32, 32, LR_LOADFROMFILE
            )
        nid = NOTIFYICONDATAW()
        nid.cbSize = ctypes.sizeof(NOTIFYICONDATAW)
        nid.hWnd = self._hwnd
        nid.uID = TRAY_ID
        nid.uFlags = NIF_MESSAGE | NIF_ICON | NIF_TIP
        nid.uCallbackMessage = WM_APP + 1
        nid.hIcon = handle
        nid.szTip = f"共栖 · {self.person.name}"
        if shell32.Shell_NotifyIconW(NIM_ADD, ctypes.byref(nid)):
            self._tray = nid
            self._tray_icon = handle
            try:
                log = Path(self.nest.data) / "pet-start.log"
                with log.open("a", encoding="utf-8") as fh:
                    fh.write(f"    tray 图标已添加（{self.person.name}）\n")
            except Exception:
                pass

    def _remove_tray(self) -> None:
        if self._tray is None:
            return
        try:
            shell32.Shell_NotifyIconW(NIM_DELETE, ctypes.byref(self._tray))
        except Exception:
            pass
        self._tray = None

    def _toggle_visible(self) -> None:
        self._hidden = not self._hidden
        if self._whale:
            self._whale.on_visibility()
        user32.ShowWindow(self._hwnd, SW_HIDE if self._hidden else SW_SHOW)
        if not self._hidden:
            user32.SetWindowPos(
                self._hwnd, HWND_TOPMOST, 0, 0, 0, 0,
                SWP_NOSIZE | SWP_NOMOVE | SWP_NOACTIVATE,
            )

    def _tray_menu(self) -> None:
        menu = user32.CreatePopupMenu()
        user32.AppendMenuW(menu, MF_STRING, 11, "显示她" if self._hidden else "隐藏她")
        user32.AppendMenuW(menu, MF_STRING, 12, "说句话")
        roles = user32.CreatePopupMenu()
        user32.AppendMenuW(roles, MF_STRING, 21, "妈妈")
        user32.AppendMenuW(roles, MF_STRING, 22, "大女儿")
        user32.AppendMenuW(roles, MF_STRING, 23, "小女儿")
        user32.AppendMenuW(menu, 0x00000010, 20, "换角色")   # MF_POPUP
        user32.AppendMenuW(menu, MF_STRING, 15, "看她记得什么")
        user32.AppendMenuW(menu, MF_STRING, 13, "开机自启：开" if self._autostart_on() else "开机自启：关")
        user32.AppendMenuW(menu, 0, 0, None)
        user32.AppendMenuW(menu, MF_STRING, 14, "退出")

        point = POINT()
        user32.GetCursorPos(ctypes.byref(point))
        user32.SetForegroundWindow(self._hwnd)
        choice = user32.TrackPopupMenu(
            menu, TPM_RETURNCMD | TPM_NONOTIFY,
            point.x, point.y, 0, self._hwnd, None,
        )
        user32.DestroyMenu(roles)
        user32.DestroyMenu(menu)

        if choice == 11:
            self._toggle_visible()
        elif choice == 12:
            self._speak()
        elif choice in (21, 22, 23):
            self._switch_role({21: "mama", 22: "long", 23: "whale"}[choice])
        elif choice == 13:
            self._toggle_autostart()
        elif choice == 15:
            self._open_memory()
        elif choice == 14:
            user32.PostMessageW(self._hwnd, WM_DESTROY, 0, 0)

    def _open_memory(self) -> None:
        """打开记忆窗口。

        之前这里弹的是一段纯文本——读得到，改不了，也没法按人分开看。
        现在开一个窗口；开不起来就退回文本，别让人点了个没反应。
        """
        try:
            from . import memorywin

            memorywin.run(self.nest)
            return
        except Exception as exc:
            text = f"窗口开不起来：{exc}\n\n"
        try:
            text += self.nest.memory_ledger()
        except Exception:
            text += "记忆也读不出来。"
        user32.MessageBoxW(self._hwnd, text[:1500], "她记得什么", 0x40)

    def _switch_role(self, role: str) -> None:
        """换一个人上桌：开一个新进程，自己退出。"""
        import subprocess
        import sys
        from pathlib import Path

        here = Path(__file__).resolve().parent.parent
        pythonw = Path(sys.executable).with_name("pythonw.exe")
        subprocess.Popen(
            [str(pythonw), str(here / "run.py"), "pet", role],
            cwd=str(here), stdin=subprocess.DEVNULL,
            stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL,
            creationflags=getattr(subprocess, "DETACHED_PROCESS", 0),
        )
        user32.PostMessageW(self._hwnd, WM_DESTROY, 0, 0)

    def _startup_path(self) -> Path:
        import os
        from pathlib import Path

        return (
            Path(os.environ["APPDATA"]) / "Microsoft" / "Windows"
            / "Start Menu" / "Programs" / "Startup" / "ConestPet.cmd"
        )

    def _autostart_on(self) -> bool:
        try:
            return self._startup_path().is_file()
        except Exception:
            return False

    def _toggle_autostart(self) -> None:
        import sys

        path = self._startup_path()
        try:
            if path.is_file():
                path.unlink()
                return
            from pathlib import Path

            here = Path(__file__).resolve().parent.parent
            pythonw = Path(sys.executable).with_name("pythonw.exe")
            body = (
                "@echo off\r\n"
                f'cd /d "{here}"\r\n'
                f'start "" "{pythonw}" "{here / "run.py"}" pet {self.role}\r\n'
            )
            path.parent.mkdir(parents=True, exist_ok=True)
            path.write_text(body, encoding="mbcs")
        except Exception:
            pass

    def _menu(self) -> None:
        menu = user32.CreatePopupMenu()
        user32.AppendMenuW(menu, MF_STRING, 1, "说句话")
        user32.AppendMenuW(menu, MF_STRING, 2, "让她自己待一会儿")
        user32.AppendMenuW(menu, MF_STRING, 3, "看看她的一天")
        actions=None
        if self._whale:
            actions=user32.CreatePopupMenu()
            for choice,item in ((31,'走几步'),(32,'挥挥手'),(33,'点点头'),(34,'轻跳一下'),(35,'打个盹'),(36,'探头看看')):
                user32.AppendMenuW(actions,MF_STRING,choice,item)
            if self._whale.layers:
                user32.AppendMenuW(actions, MF_STRING, 37, '分层试演：眼神、围巾与帽鳍')
            user32.AppendMenuW(menu,0x0010,actions,'动作试演')
        label = "不固定状态栏" if self._status_pinned else "固定显示状态栏"
        user32.AppendMenuW(menu, MF_STRING, 5, label)
        user32.AppendMenuW(menu, 0, 0, None)
        user32.AppendMenuW(menu, MF_STRING, 4, "不看了")
        point = POINT()
        user32.GetCursorPos(ctypes.byref(point))
        choice = user32.TrackPopupMenu(
            menu, TPM_RETURNCMD | TPM_NONOTIFY,
            point.x, point.y, 0, self._hwnd, None,
        )
        user32.DestroyMenu(menu)
        if choice==31 and self._whale:
            self._whale.walking()
        elif self._whale and choice in (32,33,34,35,36,37):
            self.perform({32:'wave',33:'nod',34:'hop',35:'doze',36:'look',37:'layers'}[choice])
        elif choice == 1:
            self._speak()
        elif choice == 2:
            on = not self.person.quiet
            self.nest.quiet(self.role, on)
            self._say("好，我自己待一会儿。" if on else "我回来了。")
            self._paint()
        elif choice == 3:
            self._show_day()
        elif choice == 5:
            self._status_pinned = not self._status_pinned
            self._paint()
        elif choice == 4:
            user32.PostMessageW(self._hwnd, WM_DESTROY, 0, 0)

    def perform(self, action: str) -> bool:
        if not self._whale:return False
        b=self.body
        if b and b.mode in ('lift','fall'):return False
        if b:b.stop()
        if not self._whale.play(action):return False
        self._paint()
        return True

    def _show_day(self) -> None:
        text = self.nest.day_text()
        user32.MessageBoxW(self._hwnd, text[:1500], "她的一天", 0x40)

    def _look(self) -> float:
        """她在看哪儿（缓动后的值）。

        鼠标一动，目标角度会立刻变；但**实际角度是慢慢追过去的**。
        直接跟过去会像甩头，追 0.18 的速度才像"转头"。
        """
        return self._look_now

    def _update_look(self, dt: float) -> None:
        if self.body is None:
            return
        point = POINT()
        user32.GetCursorPos(ctypes.byref(point))
        center_x = self.body.x + self.body.width / 2
        target = max(-9.0, min(9.0, (point.x - center_x) / 42.0))
        if self._whale:
            visible_y=self.body.y+self.body.height-75
            if self._whale.press or math.hypot(point.x-center_x,point.y-visible_y)>195:target=0.
        self._look_now = motion.approach(self._look_now, target, dt, half_life=.061 if self._whale else .16)

    def _settle_shape(self, dt: float) -> None:
        """倾斜和压扁慢慢回正——弹性，不是瞬间复位。"""
        if self.body is None:
            return
        target = 0.0
        if self.body.mode in ("fall", "lift"):
            target = max(-16.0, min(16.0, -self.body.vx / 45.0))
        elif self.body.mode == "walk":
            # 左右摇摆：一步偏一边。腿被裙子挡住了，摇摆才是"在走"的信号。
            import math

            target = math.sin(self.body.phase) * 5.0
        self._tilt = motion.approach(self._tilt, target, dt, half_life=0.12)

        if self.body.landed:
            self._squash = 0.80        # 落地压扁
            self.body.landed = False
        self._squash = motion.approach(self._squash, 1.0, dt, half_life=0.09)

    def _tick(self) -> None:
        """心跳。40 毫秒一次，25fps。

        注意这里推进的是**时间**不是帧号：`self.t` 是浮点数，
        所以姿势可以是"第 3 帧和第 4 帧之间的 0.37"。
        一格一格跳的动画，就是在这里变成连续动作的。
        """
        if self._whale and self._hidden:return
        dt = TICK_MS / 1000.0
        # 用真实经过的时间，不用标称值——掉帧时动画不会变慢，也不会突然跳。
        now = time.monotonic()
        elapsed = now - self._last_tick
        self._last_tick = now
        if self._whale:
            dt=max(0.,min(.056,elapsed));self._whale.check_display()
        elif 0.0 < elapsed < 0.5:
            dt = elapsed
        if self.life is not None and not self._whale:
            self.life.advance(dt)
        # 到时间就把气泡收起来。不收的话她会一直挂着一句旧话。
        if self._line and self._line_until and now >= self._line_until:
            self._line = ""
            self._line_until = 0.0
        if self.clip is not None and self.clip.frames > 0:
            rate = 1000.0 / max(1, self.clip.frame_ms)
            self.t += dt * rate
            if self.clip.loop:
                self.t %= self.clip.frames
            elif self.t >= self.clip.frames:
                self.clip = self.book.get("idle") if self.book else None
                self.t = 0.0
            if self.clip is not None:
                self.step = int(self.t) % max(1, self.clip.frames)
        self._update_look(dt)
        self._move(dt)
        self._settle_shape(dt)
        if not (self._whale and self._whale.resting):self._maybe_speak(now)
        self._paint()

    def _sleeping(self) -> bool:
        """她这个点该不该在睡。"""
        from . import being as being_mod
        from . import clock

        return clock.part_of_day(clock.now()) in being_mod.SLEEP_BEATS

    def _maybe_speak(self, now: float) -> None:
        """她自己开口。

        之前她永远不说话——因为桌宠只负责"显示日志里已有的句子"，
        没人写新句子，她就一直是哑的。她过日子是有 tick 的，
        但 tick 在别的进程里每 15 分钟才跑一次，桌面上根本等不到。

        所以这里给她一个**桌面自己的小节奏**：
        隔 20~50 秒掷一次骰子，掷中了就说一句日常。

        分寸：独处时不说；一小时最多 6 次——多了就是骚扰，
        而且会被你关掉，那就连该说的话也听不到了。
        """
        if self.person.quiet:
            return
        # 该睡的时候不说话。
        #
        # 实测：凌晨两点她还在往外冒"有点困，但还不想睡"，
        # 二十分钟说了十几句。深夜不是"话多的时候"——
        # 她自己都困着，硬要说就是弹幕。
        if self._sleeping():
            return
        if now < self._next_speak:
            return

        self._next_speak = now + self._rng.uniform(20, 50)

        # 每小时限额。
        #
        # **顺序不能错：先滚窗口，再查计数。**
        # 之前写成 "10 分钟内且超限才算超限"，于是 10 分钟到 1 小时
        # 那 50 分钟是真空区——她每小时能说二十次，一夜说了 120 次。
        if now - self._spoken_since >= 3600:
            self._spoken_since = now
            self._spoken_count = 0
        if self._spoken_count >= MAX_SPEAK_PER_HOUR:
            return

        # 三成概率开口。不高——她要是个话痨就不像她了。
        if self._rng.random() > 0.32:
            return

        try:
            from . import clock, daily

            line = daily.pick(
                self.person,
                self.nest.home,
                today_acts=[],
                mates=[],
                seed=self._rng.randint(0, 99999),
                said_recently=daily.recent_small_talk(self.nest.log),
            )
        except Exception:
            line = ""
        if not line:
            return

        try:
            self.nest.log.append(
                self.person.name, "talk", line,
                at=clock.stamp(), speaker="assistant",
                initiator="her", small=True,
            )
        except Exception:
            pass
        self._say(line)
        self._spoken_count += 1

    def _move(self, dt: float) -> None:
        """心跳里走一步。

        这里必须用**真实经过的时间**。之前写死 `step(0.06)`，
        而心跳是 40 毫秒——每帧多算了一半时间，所以她走起来发飘，
        掉一帧就变成突然蹦一下。
        """
        if self.body is None:
            return
        now = time.monotonic()

        if (
            self.body.mode == "idle"
            and now >= self._next_walk
            and not self.person.quiet
            and not (self._whale and (self._whale.press or self._whale.cue or self._hover or self._sleeping() or self._whale.resting))
        ):
            # 房间归核心决定；桌宠自由活动只在房间代表的位置附近。
            span=max(1.0,float(self.body.right-self.body.left-self.body.width))
            reach=min(span / len(ZONES) * .40,span * motion.WALK_SPAN)
            low=self.body.clamp_x(self._base_x-reach)
            high=self.body.clamp_x(self._base_x+reach)
            self.body.walk_to(self._rng.uniform(low,high))
            if self._whale:self._whale.manual_walk=False
            self._next_walk = now + self._rng.uniform(motion.PAUSE_MIN, motion.PAUSE_MAX)

        if self.body.mode in ("walk", "fall"):
            self.body.step(dt)
            if not self._whale:
                self._move_existing_window()
            # The whale commits root motion and the new pose together in _paint.
            if self.body.mode == "idle":
                self._next_walk = now + self._rng.uniform(motion.PAUSE_MIN, motion.PAUSE_MAX)
            if not (self._whale and self._whale.manual_walk):self._sync_room()
        elif self._whale:
            self.body.step(dt)  # decay the last step into the rest pose

    def _move_existing_window(self):
        if self.body and self._hwnd:
            # No repaint is needed to move the already-submitted transparent bitmap.
            user32.SetWindowPos(self._hwnd, HWND_TOPMOST,round(self.body.x),round(self.body.y),0,0,SWP_NOSIZE|SWP_NOACTIVATE)

    def run(self) -> None:
        self._create_window()
        self.refresh()
        self._place()
        clock_active=bool(self._whale and self._whale.attach())
        self._paint()
        self._add_tray()
        if not clock_active:user32.SetTimer(self._hwnd,1,16 if self._whale else TICK_MS,None)
        user32.SetTimer(self._hwnd, 2, 60_000, None)  # 换一句
        user32.SetTimer(self._hwnd, 3, 5_000, None)   # 重新置顶
        try:self._loop()
        finally:
            if self._whale:self._whale.close()

    def _create_window(self) -> None:
        hinstance = kernel32.GetModuleHandleW(None)
        class_name = f"ConestPet_{os.getpid()}"
        self._wndproc = WNDPROC(self._handle)

        wc = WNDCLASSW()
        wc.style = CS_DBLCLKS
        wc.lpfnWndProc = self._wndproc
        wc.hInstance = hinstance
        wc.lpszClassName = class_name
        user32.RegisterClassW(ctypes.byref(wc))

        self._hwnd = user32.CreateWindowExW(
            WS_EX_LAYERED | WS_EX_TOPMOST | WS_EX_TOOLWINDOW | WS_EX_NOACTIVATE,
            class_name, "共栖", WS_POPUP | WS_VISIBLE,
            0, 0, 200, 200, None, None, hinstance, None,
        )

    def _handle_whale_message(self, hwnd, message, wparam):
        from .pet_whale_native import CANCEL_MODE, CAPTURE_CHANGED, FRAME

        live = self._whale
        if message == FRAME:
            if live.pump and live.pump.consume(wparam) and not self._hidden:
                self._tick()
            return 0
        if message == WM_LBUTTONDOWN:
            live.down(self._cursor(), time.monotonic())
            user32.SetCapture(hwnd)
            self._whale_capture = True
            return 0
        if message == WM_MOUSEMOVE and live.press:
            live.motion(self._cursor(), time.monotonic(), self._move_existing_window)
            return 0
        if message == WM_LBUTTONUP:
            live.up(self._cursor(), time.monotonic(), self._move_existing_window)
            if self._whale_capture:
                self._whale_capture = False
                user32.ReleaseCapture()
            return 0
        if message in (CAPTURE_CHANGED, CANCEL_MODE) and self._whale_capture:
            self._whale_capture = False
            live.up(self._cursor(), time.monotonic(), self._move_existing_window, cancel=True)
            if message == CANCEL_MODE:
                user32.ReleaseCapture()
            return 0
        if message == WM_LBUTTONDBLCLK:
            if live.resting:
                live.tap(time.monotonic())
                return 0
            self._speak()
            live.play("speak")
            self._paint()
            return 0
        return None

    def _handle_timer(self, hwnd, wparam):
        if wparam == 1:
            self._tick()
        elif wparam == 2:
            self.refresh()
        elif wparam == 3:
            user32.SetWindowPos(
                hwnd, HWND_TOPMOST, 0, 0, 0, 0,
                SWP_NOSIZE | SWP_NOMOVE | SWP_NOACTIVATE,
            )
        return 0

    def _handle_drag_start(self, hwnd):
        self._drag_origin = self._cursor()
        rect = wintypes.RECT()
        user32.GetWindowRect(hwnd, ctypes.byref(rect))
        self._window_origin = (rect.left, rect.top)
        if self.body is not None:
            self.body.lift()  # 被拎起来了，重力先停
        self._drag_sample = (time.monotonic(), self._drag_origin)
        self._drag_velocity = (0.0, 0.0)
        user32.SetCapture(hwnd)
        return 0

    def _handle_mouse_move(self, hwnd):
        if not self._tracking:
            # 只发一次：之后鼠标离开会收到 WM_MOUSELEAVE。
            track = TRACKMOUSEEVENT()
            track.cbSize = ctypes.sizeof(TRACKMOUSEEVENT)
            track.dwFlags = TME_LEAVE
            track.hwndTrack = hwnd
            if user32.TrackMouseEvent(ctypes.byref(track)):
                self._tracking = True
        if not self._hover:
            self._hover = True
            self._paint()  # 悬停时冒出状态栏
        if not self._drag_origin:
            return 0
        point = self._cursor()
        dx = point[0] - self._drag_origin[0]
        dy = point[1] - self._drag_origin[1]
        user32.SetWindowPos(
            hwnd, HWND_TOPMOST,
            self._window_origin[0] + dx, self._window_origin[1] + dy,
            0, 0, SWP_NOSIZE | SWP_NOACTIVATE,
        )
        if self.body is not None:
            self.body.x = float(self._window_origin[0] + dx)
            self.body.y = float(self._window_origin[1] + dy)
        # 记下松手那一刻的速度：甩出去多快，就飞多远。
        if self._drag_sample:
            last_time, last_point = self._drag_sample
            elapsed = max(0.008, time.monotonic() - last_time)
            self._drag_velocity = (
                (point[0] - last_point[0]) / elapsed,
                (point[1] - last_point[1]) / elapsed,
            )
            self._drag_sample = (time.monotonic(), point)
        return 0

    def _handle_drag_end(self):
        self._drag_origin = None
        user32.ReleaseCapture()
        if self.body is not None:
            vx, vy = self._drag_velocity
            # 甩得不够快就只是放下，不至于把好好站着的人扔出去。
            if abs(vx) > 120 or abs(vy) > 120:
                self.body.release(vx, vy)
                self.play("expression")
            else:
                self.body.mode = "idle"
                self.body.vy = 0.0
                self.body.y = self.body.floor()
        return 0

    def _handle_tray_event(self, lparam):
        event = lparam & 0xFFFF
        if event == WM_RBUTTONUP:
            self._tray_menu()
        elif event in (WM_LBUTTONDBLCLK, WM_LBUTTONUP):
            self._toggle_visible()
        return 0

    def _handle(self, hwnd, message, wparam, lparam):
        if self._whale:
            handled = self._handle_whale_message(hwnd, message, wparam)
            if handled is not None:
                return handled
        if message == WM_TIMER:
            return self._handle_timer(hwnd, wparam)
        if message == WM_LBUTTONDOWN:
            return self._handle_drag_start(hwnd)
        if message == WM_MOUSEMOVE:
            return self._handle_mouse_move(hwnd)
        if message == WM_MOUSELEAVE:
            self._hover = False
            self._tracking = False
            self._paint()
            return 0
        if message == WM_LBUTTONUP:
            return self._handle_drag_end()
        if message == WM_LBUTTONDBLCLK:
            self._speak()  # 双击 = 说句话（之前只是刷新，等于没反应）
            return 0
        if message == WM_RBUTTONUP:
            self._menu()
            return 0
        if message == WM_NCHITTEST:
            hit = self._on_hit_test(lparam)
            if hit is not None:
                return hit
        if message == WM_DISPLAYCHANGE:
            self._place()
            return 0
        if message == WM_APP + 1:
            return self._handle_tray_event(lparam)
        if message == WM_DESTROY:
            if self._whale:
                self._whale.close()
            self._remove_tray()
            user32.PostQuitMessage(0)
            return 0
        return user32.DefWindowProcW(hwnd, message, wparam, lparam)

    def _cursor(self):
        point = POINT()
        user32.GetCursorPos(ctypes.byref(point))
        return point.x, point.y

    def _loop(self) -> None:
        message = wintypes.MSG()
        while user32.GetMessageW(ctypes.byref(message), None, 0, 0) > 0:
            user32.TranslateMessage(ctypes.byref(message))
            user32.DispatchMessageW(ctypes.byref(message))


def pet_block_colour():
    """没有立绘时的色块颜色（把 '#7f9ec4' 变成 RGBA）。"""
    from . import pet as pet_mod

    value = pet_mod.BLOCK.lstrip("#")
    return (int(value[0:2], 16), int(value[2:4], 16), int(value[4:6], 16), 255)
