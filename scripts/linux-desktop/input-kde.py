# As input.py, for KDE: keys and the pointer through KWin's own interface for remote input.
import os, sys, time
sys.path.insert(0, os.environ['KDE_PROTOCOL'])
from pywayland.client import Display
from fake_input.org_kde_kwin_fake_input import OrgKdeKwinFakeInput
display = Display(); display.connect()
registry = display.get_registry(); found = {}
def on_global(reg, name, iface, version):
    if iface == 'org_kde_kwin_fake_input': found['fake'] = reg.bind(name, OrgKdeKwinFakeInput, min(version, 4))
registry.dispatcher['global'] = on_global
display.roundtrip()
fake = found['fake']; fake.authenticate('check', 'check of the installed app'); display.roundtrip()
row = lambda chars, start: {c: start + i for i, c in enumerate(chars)}
CODES = {**row('1234567890-=', 2), **row('qwertyuiop[]', 16), **row("asdfghjkl;'", 30), **row('zxcvbnm,./', 44), ' ': 57,
         'ctrl': 29, 'shift': 42, 'alt': 56, 'super': 125, 'enter': 28, 'space': 57, 'esc': 1, 'up': 103, 'down': 108, 'left': 105, 'right': 106, 'pgup': 104, 'pgdn': 109, 'tab': 15, 'back': 14, 'f4': 62}
def key(code, down): fake.keyboard_key(code, 1 if down else 0); display.roundtrip()
def press(names):
    codes = [CODES[n] for n in names]
    for c in codes: key(c, True); time.sleep(0.03)
    for c in reversed(codes): key(c, False); time.sleep(0.03)
for line in sys.stdin:
    what, _, rest = line.rstrip('\n').partition(' ')
    try:
        if what == 'key': press(rest.split('+'))
        elif what == 'type':
            for c in rest: press([c]); time.sleep(0.04)
        elif what == 'move': fake.pointer_motion_absolute(*map(float, rest.split())); display.roundtrip()
        elif what == 'click':
            for down in (1, 0): fake.button(0x110, down); display.roundtrip(); time.sleep(0.05)
        print('done', flush=True)
    except Exception as e: print('error', repr(e), flush=True)
