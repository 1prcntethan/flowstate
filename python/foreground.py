"""Frontmost application name for this check. The name is not logged or stored.

Windows reads the foreground process image and keeps the executable basename.
macOS reads the frontmost application's localized name, then a short
AppleScript fallback. Linux, a missing permission, or any error returns None
so classification continues without the name.
"""

from __future__ import annotations

import ctypes
import subprocess
import sys

PROCESS_QUERY_LIMITED_INFORMATION = 0x1000
_NAME_MAX = 60
_OSASCRIPT_TIMEOUT_SEC = 0.4
_OSASCRIPT = (
    'tell application "System Events" to get name of first application process whose frontmost is true'
)


def clean_app_name(value: object) -> str | None:
    """Basename only. Paths, blanks, and oversized strings are dropped."""
    if not isinstance(value, str):
        return None
    text = value.strip().strip('"').replace("\\", "/")
    if not text:
        return None
    text = text.rsplit("/", 1)[-1].strip()
    if text.lower().endswith(".exe"):
        text = text[:-4].strip()
    text = " ".join(text.split())
    if not text or len(text) > _NAME_MAX:
        return None
    if any(ord(char) < 32 for char in text):
        return None
    return text


def foreground_app_name() -> str | None:
    """Focused app name, or None. Never raises and never logs the name."""
    try:
        if sys.platform == "win32":
            return clean_app_name(_windows_foreground())
        if sys.platform == "darwin":
            return clean_app_name(_darwin_foreground())
        return None
    except Exception:
        return None


def _windows_foreground(user32=None, kernel32=None) -> str | None:
    from ctypes import wintypes

    user32 = user32 or ctypes.WinDLL("user32", use_last_error=True)
    kernel32 = kernel32 or ctypes.WinDLL("kernel32", use_last_error=True)
    hwnd = user32.GetForegroundWindow()
    if not hwnd:
        return None
    pid = wintypes.DWORD(0)
    user32.GetWindowThreadProcessId(hwnd, ctypes.byref(pid))
    if not pid.value:
        return None
    handle = kernel32.OpenProcess(PROCESS_QUERY_LIMITED_INFORMATION, False, pid.value)
    if not handle:
        return None
    try:
        size = wintypes.DWORD(32768)
        buf = ctypes.create_unicode_buffer(size.value)
        if not kernel32.QueryFullProcessImageNameW(handle, 0, buf, ctypes.byref(size)):
            return None
        return buf.value or None
    finally:
        kernel32.CloseHandle(handle)


def _darwin_foreground() -> str | None:
    name = _mac_objc_name()
    if name:
        return name
    return _mac_osascript_name()


def _mac_objc_name() -> str | None:
    try:
        return _objc_frontmost_name()
    except Exception:
        return None


def _objc_frontmost_name() -> str | None:
    objc = ctypes.cdll.LoadLibrary("/usr/lib/libobjc.A.dylib")
    ctypes.cdll.LoadLibrary("/System/Library/Frameworks/AppKit.framework/AppKit")
    objc.objc_getClass.restype = ctypes.c_void_p
    objc.objc_getClass.argtypes = [ctypes.c_char_p]
    objc.sel_registerName.restype = ctypes.c_void_p
    objc.sel_registerName.argtypes = [ctypes.c_char_p]

    def send(receiver, selector: bytes):
        if not receiver:
            return None
        objc.objc_msgSend.restype = ctypes.c_void_p
        objc.objc_msgSend.argtypes = [ctypes.c_void_p, ctypes.c_void_p]
        return objc.objc_msgSend(receiver, objc.sel_registerName(selector))

    workspace_class = objc.objc_getClass(b"NSWorkspace")
    workspace = send(workspace_class, b"sharedWorkspace")
    app = send(workspace, b"frontmostApplication")
    localized = send(app, b"localizedName")
    if not localized:
        return None
    utf8 = send(localized, b"UTF8String")
    if not utf8:
        return None
    raw = ctypes.cast(utf8, ctypes.c_char_p).value
    if not raw:
        return None
    return raw.decode("utf-8", errors="replace")


def _mac_osascript_name() -> str | None:
    try:
        completed = subprocess.run(
            ["osascript", "-e", _OSASCRIPT],
            capture_output=True,
            text=True,
            timeout=_OSASCRIPT_TIMEOUT_SEC,
            check=False,
        )
    except Exception:
        return None
    if completed.returncode != 0:
        return None
    return completed.stdout.strip() or None
