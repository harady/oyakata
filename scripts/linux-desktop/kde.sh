#!/usr/bin/env bash
# Inside dbus-run-session: a KDE Plasma (Wayland) desktop with no screen of its own, then the check in it.
set -u
out="$1"
unset DISPLAY
export XDG_SESSION_TYPE=wayland XDG_CURRENT_DESKTOP=KDE XDG_SESSION_DESKTOP=KDE KDE_FULL_SESSION=true KDE_SESSION_VERSION=6 QT_QPA_PLATFORM=wayland
export KWIN_WAYLAND_NO_PERMISSION_CHECKS=1 KWIN_SCREENSHOT_NO_PERMISSION_CHECKS=1
export XDG_MENU_PREFIX=plasma-
bash scripts/linux-desktop/browser.sh "$out"
ls -l /etc/xdg/menus; ls -l /dev/dri
ls /usr/share/applications | grep -i fcitx
printf '[Wayland]\nInputMethod=/usr/share/applications/fcitx5-wayland-launcher.desktop\n' > ~/.config/kwinrc
mkdir -p ~/.config/fcitx5
printf '[Groups/0]\nName=Default\nDefault Layout=us\nDefaultIM=mozc\n\n[Groups/0/Items/0]\nName=keyboard-us\nLayout=\n\n[Groups/0/Items/1]\nName=mozc\nLayout=\n\n[GroupOrder]\n0=Default\n' > ~/.config/fcitx5/profile
kwin_wayland --version
kwin_wayland --virtual --width 1920 --height 1080 --no-lockscreen >"$out/kwin.log" 2>&1 &
for i in $(seq 1 60); do [ -S "$XDG_RUNTIME_DIR/wayland-0" ] && break; sleep 0.5; done
export WAYLAND_DISPLAY=wayland-0
dbus-update-activation-environment --all
plasmashell >"$out/plasmashell.log" 2>&1 &
sleep 12
pgrep -a fcitx5 || echo '(no fcitx5 runs)'
dbus-monitor "interface='org.freedesktop.Notifications'" >"$out/notifications.txt" 2>&1 &
kbuildsycoca6 --noincremental 2>&1 | tail -3; xdg-settings get default-web-browser
sleep 1; notify-send "From the trial" "A notification of another program"; sleep 1
printf '[General]\nBrowserApplication=stand-in.desktop\n' >> ~/.config/kdeglobals
cd apps/desktop && DESKTOP=kde timeout 500 node --experimental-strip-types ../../scripts/linux-desktop/check.mjs
code=$?
tail -15 "$out/kwin.log"
exit $code
