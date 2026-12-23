# Keys and the pointer, given to the desktop itself (GNOME's remote desktop interface), so that they reach the
# app as a person's do. Reads one command a line: key <names+joined>, type <text>, move <x> <y>, click.
import sys, time
import gi
gi.require_version('Gio', '2.0')
from gi.repository import Gio, GLib
bus = Gio.bus_get_sync(Gio.BusType.SESSION)
def call(name, path, iface, method, args=None):
    return bus.call_sync(name, path, iface, method, args, None, 0, 10000, None)
RD = 'org.gnome.Mutter.RemoteDesktop'
session = call(RD, '/org/gnome/Mutter/RemoteDesktop', RD, 'CreateSession').unpack()[0]
S = RD + '.Session'
call(RD, session, S, 'Start')
KEYS = {'ctrl': 0xffe3, 'shift': 0xffe1, 'alt': 0xffe9, 'super': 0xffeb, 'enter': 0xff0d, 'space': 0x20, 'esc': 0xff1b, 'up': 0xff52, 'down': 0xff54, 'left': 0xff51, 'right': 0xff53, 'tab': 0xff09, 'back': 0xff08, 'zenkaku': 0xff2a, 'f4': 0xffc1, 'f10': 0xffc7}
def sym(sym, down): call(RD, session, S, 'NotifyKeyboardKeysym', GLib.Variant('(ub)', (sym, down)))
def press(names):
    codes = [KEYS.get(n, ord(n) if len(n) == 1 else 0) for n in names]
    for c in codes: sym(c, True); time.sleep(0.03)
    for c in reversed(codes): sym(c, False); time.sleep(0.03)
def motion(dx, dy): call(RD, session, S, 'NotifyPointerMotionRelative', GLib.Variant('(dd)', (dx, dy)))
for line in sys.stdin:
    what, _, rest = line.rstrip('\n').partition(' ')
    try:
        if what == 'key': press(rest.split('+'))
        elif what == 'type':
            for c in rest: press([c]); time.sleep(0.04)
        elif what == 'move':
            x, y = map(float, rest.split())
            motion(-5000, 5000); time.sleep(0.05); motion(x, y - 1079)
        elif what == 'click':
            for down in (True, False): call(RD, session, S, 'NotifyPointerButton', GLib.Variant('(ib)', (0x110, down))); time.sleep(0.05)
        print('done', flush=True)
    except Exception as e: print('error', e, flush=True)
