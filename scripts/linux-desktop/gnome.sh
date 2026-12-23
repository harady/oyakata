#!/usr/bin/env bash
# Inside dbus-run-session: a GNOME (Wayland) desktop with no screen of its own, then the check in it.
set -u
out="$1"
export XDG_SESSION_TYPE=wayland XDG_CURRENT_DESKTOP=GNOME XDG_SESSION_DESKTOP=gnome GNOME_SHELL_SESSION_MODE=
unset DISPLAY GNOME_SHELL_SESSION_MODE
gsettings set org.gnome.desktop.input-sources sources "[('xkb','us'),('ibus','mozc-jp')]"
gsettings set org.gnome.desktop.interface enable-animations false
mkdir -p ~/.config/mozc ~/.local/share/applications
printf 'engines {\n  name : "mozc-jp"\n  longname : "Mozc"\n  layout : "default"\n  layout_variant : ""\n  layout_option : ""\n  rank : 80\n  symbol : "あ"\n}\nactive_on_launch: True\n' > ~/.config/mozc/ibus_config.textproto
# What stands for the person's browser: it writes down the address it is given.
printf '#!/bin/sh\necho "$@" >> %s/opened.txt\n' "$out" > "$HOME/stand-in-browser"; chmod +x "$HOME/stand-in-browser"
printf '[Desktop Entry]\nType=Application\nName=Stand-in browser\nExec=%s/stand-in-browser %%u\nMimeType=x-scheme-handler/http;x-scheme-handler/https;text/html;\n' "$HOME" > ~/.local/share/applications/stand-in.desktop
xdg-mime default stand-in.desktop x-scheme-handler/https x-scheme-handler/http text/html
gnome-shell --version; ibus version
gnome-shell --headless --wayland --no-x11 --unsafe-mode --virtual-monitor 1280x800 >"$out/shell.log" 2>&1 &
for i in $(seq 1 60); do [ -S "$XDG_RUNTIME_DIR/wayland-0" ] && break; sleep 0.5; done
ls "$XDG_RUNTIME_DIR"; export WAYLAND_DISPLAY=wayland-0
sleep 6
pgrep -a ibus || (ibus-daemon -drx --panel disable; sleep 3; echo "ibus was started by hand")
dbus-monitor "interface='org.freedesktop.Notifications'" "interface='org.gtk.Notifications'" >"$out/notifications.txt" 2>&1 &
cd apps/desktop && timeout 500 node --experimental-strip-types ../../scripts/linux-desktop/check.mjs
code=$?
tail -30 "$out/shell.log"
exit $code
