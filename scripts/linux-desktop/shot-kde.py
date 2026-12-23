# A picture of the whole screen, from KWin itself.
import os, sys, threading
import gi
gi.require_version('Gio', '2.0')
from gi.repository import Gio, GLib
from PIL import Image
bus = Gio.bus_get_sync(Gio.BusType.SESSION)
r, w = os.pipe(); data = bytearray()
def read():
    while chunk := os.read(r, 1 << 20): data.extend(chunk)
t = threading.Thread(target=read, daemon=True); t.start()
fds = Gio.UnixFDList.new(); at = fds.append(w); os.close(w)
got = bus.call_with_unix_fd_list_sync('org.kde.KWin', '/org/kde/KWin/ScreenShot2', 'org.kde.KWin.ScreenShot2', 'CaptureWorkspace', GLib.Variant('(a{sv}h)', ({'include-cursor': GLib.Variant('b', True)}, at)), None, 0, 6000, fds, None)
about = got[0].unpack()[0]; del fds; t.join(5)
Image.frombuffer('RGBA', (about['width'], about['height']), bytes(data), 'raw', 'BGRA', about['stride'], 1).convert('RGB').save(sys.argv[1])
