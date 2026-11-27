"""Probe only the owned test companion HWND and capture it over its dedicated backdrop."""
from __future__ import annotations

import argparse
import ctypes as C
from ctypes import wintypes as W
import json
from pathlib import Path
import time

U = C.WinDLL('user32', use_last_error=True)
for name, result, args in (
    ('IsWindow', W.BOOL, [W.HWND]),
    ('IsWindowVisible', W.BOOL, [W.HWND]),
    ('GetWindowRect', W.BOOL, [W.HWND, C.POINTER(W.RECT)]),
    ('GetWindowThreadProcessId', W.DWORD, [W.HWND, C.POINTER(W.DWORD)]),
    ('GetClassNameW', C.c_int, [W.HWND, W.LPWSTR, C.c_int]),
    ('GetWindowLongW', W.LONG, [W.HWND, C.c_int]),
    ('WindowFromPoint', W.HWND, [W.POINT]),
    ('GetAncestor', W.HWND, [W.HWND, W.UINT]),
    ('SendMessageTimeoutW', C.c_ssize_t, [W.HWND, W.UINT, W.WPARAM, W.LPARAM, W.UINT, W.UINT, C.POINTER(C.c_size_t)]),
):
    api = getattr(U, name)
    api.argtypes, api.restype = args, result


def coordinates(hwnd):
    rect = W.RECT()
    if not U.GetWindowRect(hwnd, C.byref(rect)):
        raise OSError('读取目标窗口坐标失败。')
    return rect.left, rect.top, rect.right, rect.bottom


def send(hwnd, msg, x=0, y=0, flags=0):
    result = C.c_size_t()
    lparam = ((y & 0xFFFF) << 16) | (x & 0xFFFF)
    if not U.SendMessageTimeoutW(hwnd, msg, flags, lparam, 2, 1800, C.byref(result)):
        raise OSError(f'窗口消息 {msg:#x} 未完成。')
    return C.c_ssize_t(result.value).value


def ownership(hwnd, pid):
    handle_pid = W.DWORD()
    assert U.GetWindowThreadProcessId(hwnd, C.byref(handle_pid)) and handle_pid.value == pid
    name = C.create_unicode_buffer(128)
    assert U.GetClassNameW(hwnd, name, len(name)) and name.value == f'ConestNativeCompanion_{pid}'


def screenshot(hwnd, backdrop, path):
    from PIL import Image, ImageGrab

    x, y, right, bottom = coordinates(hwnd)
    a, b, c, d = coordinates(backdrop)
    assert a <= x and b <= y and c >= right and d >= bottom
    points = [(x+5,y+5), (right-5,y+5), (x+5,bottom-5), (right-5,bottom-5)]
    assert all(U.GetAncestor(U.WindowFromPoint(W.POINT(*point)), 2) == backdrop for point in points)
    image = ImageGrab.grab(bbox=(x,y,right,bottom), include_layered_windows=True, all_screens=True).convert('RGB')
    cream = tuple(image.getpixel((4,4)))
    assert len(set(image.getdata())) > 300 and all(v > 190 for v in cream), '未取得叠加后的动画像素。'
    # Only the verified native window's bounds and this synthetic backdrop are captured.
    image.save(path)
    return list(image.size)


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument('mode', choices=['inspect','drag','private','capture','closed'])
    parser.add_argument('hwnd',type=int)
    parser.add_argument('pid',type=int)
    parser.add_argument('--backdrop',type=int)
    parser.add_argument('--image',type=Path)
    a = parser.parse_args()
    try:
        U.SetProcessDpiAwarenessContext(C.c_void_p(-4))
    except AttributeError:
        U.SetProcessDPIAware()
    report = {'mode':a.mode}
    if a.mode == 'closed':
        assert not U.IsWindow(a.hwnd)
        print(json.dumps(report))
        return
    ownership(a.hwnd,a.pid)
    assert U.IsWindowVisible(a.hwnd)
    rect = coordinates(a.hwnd)
    x,y,right,bottom = rect
    cx, cy = (right-x)//2, (bottom-y)-82
    if a.mode == 'inspect':
        style = U.GetWindowLongW(a.hwnd,-20)
        required = 0x80000 | 0x8 | 0x80 | 0x8000000
        assert style & required == required
        assert send(a.hwnd,0x0084,x+2,y+2) == -1
        assert send(a.hwnd,0x0084,x+cx,y+cy) != -1
        report.update(rect=rect, alphaHitTesting=True, flags=style)
    elif a.mode == 'drag':
        send(a.hwnd,0x0201,cx,cy,1)
        try:
            send(a.hwnd,0x0200,cx+48,cy-70,1)
            held = coordinates(a.hwnd)
            assert abs(held[0]-x)>=24 and held[1]<=y-35, (rect,held)
            time.sleep(.14)
        finally:
            send(a.hwnd,0x0202,cx,cy)
        for _ in range(60):
            landed = coordinates(a.hwnd)
            if landed[1]>=y-6:
                break
            time.sleep(.03)
        assert landed[1]>=y-6, (rect,held,landed)
        report.update(before=rect, held=held, landed=landed)
    elif a.mode == 'private':
        send(a.hwnd,0x0203,cx,cy,1)
    elif a.mode == 'capture':
        report['size'] = screenshot(a.hwnd,a.backdrop,a.image)
    print(json.dumps(report))


if __name__ == '__main__':
    main()
