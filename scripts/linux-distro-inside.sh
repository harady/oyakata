#!/usr/bin/env bash
# Runs inside the container started by scripts/linux-distro-check.sh, as root: installs the release's file in the
# form given ("deb", "rpm" or "appimage") as the page for installing says, looks at what it brought, drives the
# installed app as a user that is not root, removes it and reports what stayed. The folders it is given:
# /pkg (the files of the release), /work (this repository, with its dependencies), /hostnode (a Node to
# drive with), /out (for pictures and the log).
set -u
form="${1:?deb, rpm or appimage}"
. /etc/os-release
family=other
case " $ID ${ID_LIKE:-} " in
  *" debian "*|*" ubuntu "*) family=apt ;;
  *" fedora "*|*" rhel "*) family=dnf ;;
  *" suse "*|*" opensuse "*) family=zypper ;;
  *" arch "*) family=pacman ;;
esac
echo "System: ${PRETTY_NAME:-$ID} ($family), form: $form, $(uname -m)"
export DEBIAN_FRONTEND=noninteractive
problems=()
fail() { echo "FAIL: $*"; problems+=("$*"); }

case $family in
  apt) apt-get update -qq >/dev/null ;;
  zypper) zypper -n refresh >/dev/null 2>&1 ;;
  pacman) pacman -Sy --noconfirm >/dev/null 2>&1 ;;
esac

snapshot() {
  find / -xdev \( -path /proc -o -path /sys -o -path /dev -o -path /tmp -o -path /pkg -o -path /work -o -path /hostnode -o -path /out \
    -o -path /var/cache -o -path /var/lib -o -path /var/log -o -path /run -o -path /home \) -prune -o -print 2>/dev/null | sort
}
snapshot > /tmp/before.txt

# What a person's desktop has and an AppImage does not name.
desktop_libs() {
  case $family in
    apt) apt-get install -y -qq libgtk-3-0t64 libnss3 libasound2t64 libgbm1 >/dev/null 2>&1 || apt-get install -y -qq libgtk-3-0 libnss3 libasound2 libgbm1 >/dev/null ;;
    pacman) pacman -S --noconfirm --needed gtk3 nss alsa-lib mesa libxss libxtst >/dev/null 2>&1 ;;
    dnf) dnf install -y -q gtk3 nss alsa-lib mesa-libgbm >/dev/null ;;
    zypper) zypper -n install -y gtk3 mozilla-nss alsa libgbm1 >/dev/null 2>&1 ;;
  esac
}

package=""
case $form in
  deb)
    file=$(ls /pkg/*.deb)
    package=$(dpkg-deb -f "$file" Package)
    apt-get install -y --no-install-recommends "$file" >/tmp/install.log 2>&1 || { tail -20 /tmp/install.log; fail "the .deb did not install"; }
    ;;
  rpm)
    file=$(ls /pkg/*.rpm)
    package=$(rpm -qp --qf '%{NAME}' "$file")
    if [ $family = zypper ]; then
      # An unsigned file is refused by a plain install, which asks a person to choose; try what the page may say instead.
      zypper -n install --no-recommends "$file" >/tmp/install.log 2>&1 && echo "zypper install: works" || {
        echo "zypper install alone: refused ($(grep -m1 -i -E 'unsigned|signature' /tmp/install.log))"
        for flag in --allow-unsigned-rpm --no-gpg-checks; do
          if zypper -n $flag install --no-recommends "$file" >/tmp/install.log 2>&1 || zypper -n install $flag --no-recommends "$file" >/tmp/install.log 2>&1; then echo "zypper with $flag: works"; break; else echo "zypper with $flag: refused"; fi
        done
        rpm -q "$package" >/dev/null || fail "the .rpm did not install with zypper"
      }
    else
      dnf install -y --setopt=install_weak_deps=False "$file" >/tmp/install.log 2>&1 || { tail -20 /tmp/install.log; fail "the .rpm did not install"; }
    fi
    ;;
  appimage)
    desktop_libs
    cp /pkg/*.AppImage /home/app.AppImage
    chmod a+rx /home/app.AppImage
    ;;
esac
tail -3 /tmp/install.log 2>/dev/null

exe=/opt/Oyakata/oyakata
[ $form = appimage ] && exe=/home/app.AppImage
if [ $form != appimage ]; then
  [ -x $exe ] || fail "no program at $exe"
  if ldd $exe | grep "not found"; then fail "the package does not name these among what it needs"; fi
  ls -l /opt/Oyakata/chrome-sandbox /usr/bin/oyakata /usr/share/applications/*yakata* 2>&1 | head
  grep -E " / | /opt " /proc/mounts | head -3
  sysctl kernel.unprivileged_userns_clone kernel.apparmor_restrict_unprivileged_userns user.max_user_namespaces 2>&1 | head -3
  ls /etc/apparmor.d 2>/dev/null | grep -i oyakata || echo "(no AppArmor profile here)"
fi

# What the test needs, after the package, so that it cannot hide what the package lacks.
case $family in
  apt) apt-get install -y -qq xvfb fonts-dejavu-core >/dev/null ;;
  dnf) dnf install -y -q xorg-x11-server-Xvfb dejavu-sans-fonts >/dev/null ;;
  zypper) zypper -n install -y xorg-x11-server-Xvfb dejavu-fonts >/dev/null 2>&1 ;;
  pacman) pacman -S --noconfirm --needed xorg-server-xvfb ttf-dejavu >/dev/null 2>&1 ;;
esac
command -v Xvfb >/dev/null || { fail "no virtual screen to test with"; exit 1; }
useradd -m tester
chmod a+rwx /out
Xvfb :99 -screen 0 1280x800x24 >/tmp/xvfb.log 2>&1 &
sleep 2
if timeout 400 su tester -c "export PATH=/hostnode/bin:\$PATH DISPLAY=:99 APP_EXE=$exe PICTURES=/out; cd /work/apps/desktop && node --experimental-strip-types e2e/linux-installed.mjs"; then
  echo "PASS the installed app starts and its terminal answers"
else
  fail "the installed app did not start, or its terminal did not answer"
fi

# Removal.
case $form in
  deb) apt-get remove -y -qq "$package" >/dev/null 2>&1 || fail "the .deb did not remove" ;;
  rpm)
    case $family in
      zypper) zypper -n remove "$package" >/dev/null 2>&1 || fail "the .rpm did not remove" ;;
      *) dnf remove -y -q "$package" >/dev/null 2>&1 || fail "the .rpm did not remove" ;;
    esac ;;
  appimage) rm -f /home/app.AppImage ;;
esac
snapshot > /tmp/after.txt
left=$(comm -13 /tmp/before.txt /tmp/after.txt | grep -i -E "oyakata|chrome-sandbox" || true)
kept_files=$(echo "$left" | while read -r path; do [ -n "$path" ] && [ ! -d "$path" ] && echo "$path"; done)
if [ -n "$kept_files" ]; then echo "$kept_files" | head -20; fail "files stayed after removal"
elif [ -n "$left" ]; then echo "Only empty folders stay after removal: $(echo "$left" | wc -l), under $(echo "$left" | head -1)"
else echo "Nothing of Oyakata stays after removal (outside the home folder)"; fi

if [ ${#problems[@]} -gt 0 ]; then printf 'Problems:\n'; printf ' - %s\n' "${problems[@]}"; exit 1; fi
echo "All good on ${PRETTY_NAME:-$ID}"
