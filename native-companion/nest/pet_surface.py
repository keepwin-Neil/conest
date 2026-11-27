"""用可复用的顶向下 DIB 为 Win32 分层窗口提交逐像素透明图像。"""

from __future__ import annotations

import ctypes
from ctypes import wintypes
from functools import lru_cache
from operator import index
import sys

from PIL import Image

__all__ = ["MAX_SURFACE_DIMENSION", "LayeredSurface", "bgra_premultiplied"]

MAX_SURFACE_DIMENSION = 4096  # 每边的像素上限；32 bpp 下最多 64 MiB 的 DIB。
_LONG_MIN, _LONG_MAX = -(1 << 31), (1 << 31) - 1
_POINTER_MAX = ctypes.c_void_p(-1).value
_ULW_ALPHA = 0x00000002


def bgra_premultiplied(image: Image.Image) -> bytes:
    """返回从上到下紧密排列的预乘 BGRA；色值按最近整数舍入。"""
    if image.mode == "La":
        gray, alpha = image.split()
        image = Image.merge("RGBa", (gray, gray, gray, alpha))
    elif image.mode not in ("RGBA", "RGBa"):
        image = image.convert("RGBA")
    # Pillow 的 C 打包器在同一遍完成 RGBA 的预乘和通道重排。
    # RGBa 已预乘，对该模式的 BGRa 打包仅重排，不重复预乘。
    return image.tobytes("raw", "BGRa")


class _Point(ctypes.Structure):
    _fields_ = [("x", wintypes.LONG), ("y", wintypes.LONG)]


class _Size(ctypes.Structure):
    _fields_ = [("cx", wintypes.LONG), ("cy", wintypes.LONG)]


class _BlendFunction(ctypes.Structure):
    _fields_ = [
        ("BlendOp", ctypes.c_ubyte),
        ("BlendFlags", ctypes.c_ubyte),
        ("SourceConstantAlpha", ctypes.c_ubyte),
        ("AlphaFormat", ctypes.c_ubyte),
    ]


class _BitmapInfoHeader(ctypes.Structure):
    _fields_ = [
        ("biSize", wintypes.DWORD),
        ("biWidth", wintypes.LONG),
        ("biHeight", wintypes.LONG),
        ("biPlanes", wintypes.WORD),
        ("biBitCount", wintypes.WORD),
        ("biCompression", wintypes.DWORD),
        ("biSizeImage", wintypes.DWORD),
        ("biXPelsPerMeter", wintypes.LONG),
        ("biYPelsPerMeter", wintypes.LONG),
        ("biClrUsed", wintypes.DWORD),
        ("biClrImportant", wintypes.DWORD),
    ]


class _BitmapInfo(ctypes.Structure):
    _fields_ = [("bmiHeader", _BitmapInfoHeader), ("bmiColors", ctypes.c_ubyte * 4)]


_SOURCE = _Point(0, 0)
_BLEND = _BlendFunction(0, 0, 255, 1)  # AC_SRC_OVER + AC_SRC_ALPHA


def _bind(dll, name, restype, *argtypes):
    func = getattr(dll, name)
    func.argtypes = argtypes
    func.restype = restype
    return func


class _Win32:
    def __init__(self) -> None:
        user32 = ctypes.WinDLL("user32", use_last_error=True)
        gdi32 = ctypes.WinDLL("gdi32", use_last_error=True)
        hdc, hobj = wintypes.HDC, wintypes.HGDIOBJ
        dword, boolean = wintypes.DWORD, wintypes.BOOL
        point = ctypes.POINTER(_Point)
        self.UpdateLayeredWindow = _bind(
            user32, "UpdateLayeredWindow", boolean,
            wintypes.HWND, hdc, point, ctypes.POINTER(_Size), hdc, point,
            dword, ctypes.POINTER(_BlendFunction), dword,
        )
        self.CreateCompatibleDC = _bind(gdi32, "CreateCompatibleDC", hdc, hdc)
        self.CreateDIBSection = _bind(
            gdi32, "CreateDIBSection", wintypes.HBITMAP,
            hdc, ctypes.POINTER(_BitmapInfo), wintypes.UINT,
            ctypes.POINTER(ctypes.c_void_p), wintypes.HANDLE, dword,
        )
        self.SelectObject = _bind(gdi32, "SelectObject", hobj, hdc, hobj)
        self.DeleteObject = _bind(gdi32, "DeleteObject", boolean, hobj)
        self.DeleteDC = _bind(gdi32, "DeleteDC", boolean, hdc)


@lru_cache(maxsize=1)
def _load_win32() -> _Win32:
    if sys.platform != "win32":
        raise OSError("LayeredSurface requires Windows")
    return _Win32()


def _win_error(operation: str) -> OSError:
    code = ctypes.get_last_error()
    if code:
        return ctypes.WinError(code, f"{operation}: {ctypes.FormatError(code).strip()}")
    return OSError(f"{operation} failed (no Win32 last-error code)")


def _selected(result: int | None) -> bool:
    # SelectObject 对位图失败时返回 NULL，也防御指针宽度的 HGDI_ERROR。
    return bool(result) and result != _POINTER_MAX


class LayeredSurface:
    """绑定调用方的 HWND；不创建、显示、销毁窗口或设置窗口样式。

    HWND 需已有 WS_EX_LAYERED；同一 layered 样式周期内不要混用
    SetLayeredWindowAttributes。请在窗口线程串行提交和释放，退出时调用 close()。
    """

    def __init__(self, hwnd: int | ctypes.c_void_p) -> None:
        if isinstance(hwnd, ctypes.c_void_p):
            hwnd = hwnd.value or 0
        self._hwnd = index(hwnd)
        if not 0 < self._hwnd <= _POINTER_MAX:
            raise ValueError("hwnd must be a non-null HWND")
        self._win: _Win32 | None = None
        self._dc: int | None = None
        self._original_bitmap: int | None = None
        self._bitmap: int | None = None
        self._bits: int | None = None
        self._size: tuple[int, int] | None = None
        self._owned_bitmaps: set[int] = set()
        self._closed = False
        self._reallocations = 0
        self.last_error: str | None = None

    @property
    def reallocations(self) -> int:
        """成功创建并选入的 DIB 数，包含初次创建，不随关闭清零。"""
        return self._reallocations

    def _delete_bitmap(self, bitmap: int) -> None:
        ctypes.set_last_error(0)
        if not self._win.DeleteObject(bitmap):
            raise _win_error("DeleteObject(DIB)")
        self._owned_bitmaps.remove(bitmap)

    def _ensure_bitmap(self, width: int, height: int) -> None:
        if self._size == (width, height):
            return
        if self._dc is None:
            # NULL 创建与当前屏幕兼容的内存 DC；不占用屏幕 DC。
            ctypes.set_last_error(0)
            dc = self._win.CreateCompatibleDC(None)
            if not dc:
                raise _win_error("CreateCompatibleDC")
            self._dc = dc

        # 回收先前罕见的删除失败；正常情况下这里只持有正在使用的 DIB。
        for retired in self._owned_bitmaps - {self._bitmap}:
            self._delete_bitmap(retired)

        info = _BitmapInfo()
        info.bmiHeader = _BitmapInfoHeader(
            ctypes.sizeof(_BitmapInfoHeader), width, -height, 1, 32, 0, width * height * 4,
        )  # BI_RGB；顶向下，无需翻转，32 bpp 自然按 DWORD 对齐。
        bits = ctypes.c_void_p()
        ctypes.set_last_error(0)
        bitmap = self._win.CreateDIBSection(self._dc, ctypes.byref(info), 0, ctypes.byref(bits), None, 0)
        if not bitmap:
            raise _win_error("CreateDIBSection")
        self._owned_bitmaps.add(bitmap)
        try:
            if not bits.value:
                raise OSError("CreateDIBSection returned a null pixel pointer")
            ctypes.set_last_error(0)
            previous = self._win.SelectObject(self._dc, bitmap)
            if not _selected(previous):
                raise _win_error("SelectObject(DIB)")
        except OSError as error:
            # 新 DIB 未选入，旧尺寸及其像素指针仍有效。
            try:
                self._delete_bitmap(bitmap)
            except OSError as cleanup:
                raise OSError(f"{error}; {cleanup}") from error
            raise

        old_bitmap = self._bitmap
        if old_bitmap is None:
            self._original_bitmap = previous
        self._bitmap, self._bits, self._size = bitmap, bits.value, (width, height)
        self._reallocations += 1
        if old_bitmap is not None:
            self._delete_bitmap(old_bitmap)

    def present(self, image: Image.Image, x: int, y: int) -> bool:
        """在屏幕坐标 (x, y) 更新窗口。失败返回 False，并记录 last_error。"""
        size = image.size if isinstance(image, Image.Image) else None
        try:
            if self._closed:
                raise ValueError("surface is closed")
            if size is None:
                raise TypeError("image must be a Pillow Image")
            width, height = size
            if not (1 <= width <= MAX_SURFACE_DIMENSION and 1 <= height <= MAX_SURFACE_DIMENSION):
                raise ValueError(f"width and height must each be in 1..{MAX_SURFACE_DIMENSION}")
            x, y = index(x), index(y)
            if not (_LONG_MIN <= x <= _LONG_MAX and _LONG_MIN <= y <= _LONG_MAX):
                raise ValueError("coordinates must fit signed 32-bit Win32 LONG")

            if self._win is None:
                self._win = _load_win32()
            pixels = bgra_premultiplied(image)
            if len(pixels) != width * height * 4:
                raise ValueError("unexpected pixel data length")
            self._ensure_bitmap(width, height)
            ctypes.memmove(self._bits, pixels, len(pixels))

            dest, extent = _Point(x, y), _Size(width, height)
            ctypes.set_last_error(0)
            # 32 bpp 使用默认调色板，hdcDst 可为 NULL。
            if not self._win.UpdateLayeredWindow(
                self._hwnd, None, ctypes.byref(dest), ctypes.byref(extent),
                self._dc, ctypes.byref(_SOURCE), 0, ctypes.byref(_BLEND), _ULW_ALPHA,
            ):
                raise _win_error("UpdateLayeredWindow")
        except (OSError, ValueError, TypeError, OverflowError, MemoryError) as exc:
            self.last_error = f"present HWND=0x{self._hwnd:X} x={x!r} y={y!r} size={size}: {exc}"
            return False
        self.last_error = None
        return True

    def close(self) -> None:
        """停止提交并释放 GDI 资源；重复调用只会重试尚未释放的句柄。"""
        self._closed = True
        self._bits = self._size = None
        errors = []
        if self._dc is not None:
            if self._bitmap is not None:
                ctypes.set_last_error(0)
                if _selected(self._win.SelectObject(self._dc, self._original_bitmap)):
                    self._bitmap = self._original_bitmap = None
                else:
                    errors.append(str(_win_error("SelectObject(original bitmap)")))
            # 先销毁 DC：即使恢复默认位图失败，只要 DC 已删除，DIB 就已解除选入。
            ctypes.set_last_error(0)
            if self._win.DeleteDC(self._dc):
                self._dc = self._bitmap = self._original_bitmap = None
            else:
                errors.append(str(_win_error("DeleteDC")))
        for bitmap in self._owned_bitmaps - {self._bitmap}:
            try:
                self._delete_bitmap(bitmap)
            except OSError as exc:
                errors.append(str(exc))
        if errors:
            self.last_error = f"close HWND=0x{self._hwnd:X}: {'; '.join(errors)}"
