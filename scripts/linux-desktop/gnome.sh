#!/usr/bin/env bash
# Inside dbus-run-session: a GNOME (Wayland) desktop with no screen of its own, then the check in it.
set -u
out="$1"
export XDG_SESSION_TYPE=wayland XDG_CURRENT_DESKTOP=GNOME XDG_SESSION_DESKTOP=gnome GNOME_SHELL_SESSION_MODE=
unset DISPLAY GNOME_SHELL_SESSION_MODE
gsettings set org.gnome.desktop.input-sources sources "[('xkb','us'),('ibus','mozc-jp')]"
gsettings set org.gnome.desktop.interface enable-animations false
gsettings set org.gnome.desktop.interface enable-hot-corners false
mkdir -p ~/.config/mozc ~/.local/share/applications
printf 'engines {\n  name : "mozc-jp"\n  longname : "Mozc"\n  layout : "default"\n  layout_variant : ""\n  layout_option : ""\n  rank : 80\n  symbol : "あ"\n}\nactive_on_launch: True\n' > ~/.config/mozc/ibus_config.textproto
bash scripts/linux-desktop/browser.sh "$out"
gnome-shell --version; ibus version
gnome-shell --headless --wayland --no-x11 --unsafe-mode --virtual-monitor 1920x1080 >"$out/shell.log" 2>&1 &
for i in $(seq 1 60); do [ -S "$XDG_RUNTIME_DIR/wayland-0" ] && break; sleep 0.5; done
ls "$XDG_RUNTIME_DIR"; export WAYLAND_DISPLAY=wayland-0
sleep 6
pgrep -a ibus || (ibus-daemon -drx --panel disable; sleep 3; echo "ibus was started by hand")
dbus-monitor "interface='org.freedesktop.Notifications'" "interface='org.gtk.Notifications'" >"$out/notifications.txt" 2>&1 &
gdbus call --session -d org.gnome.Shell -o /org/gnome/Shell -m org.freedesktop.DBus.Properties.Set org.gnome.Shell OverviewActive "<false>"
sleep 1; notify-send "From the trial" "A notification of another program"; sleep 1
cd apps/desktop && timeout 500 node --experimental-strip-types ../../scripts/linux-desktop/check.mjs
code=$?
tail -5 "$out/shell.log"
exit $code
