#!/usr/bin/env bash
# Starts the three Linux files (two on Arm) a release built, each on the oldest system the install page names for it, as
# a person would install them, and fails unless each shows its first screen. Run by .github/workflows/release.yml
# before the files go to the draft; docker is needed.
#
#   scripts/linux-start-check.sh apps/desktop/dist [folder for the pictures]
#
# The program saves a picture of its first screen and quits (OYAKATA_SCREENSHOT), on a temporary data folder,
# under a virtual screen, as a user that is not root (Chromium refuses its sandbox for root). The container is
# privileged so that the sandbox can make the namespaces it needs, as on a person's computer. The AppImage
# is started with its own unpacking in place of FUSE, which a container has no use for.
#
# The .deb and the .rpm are installed alone first, without what they only recommend: a library the program
# needs and the package does not name is missing there, and fails the check. An AppImage names nothing, so it
# is given the libraries a person's desktop has.
set -u
dist="$(cd "${1:?the folder the build wrote to}" && pwd)"
pictures="${2:-$dist/../start-check}"
mkdir -p "$pictures"
pictures="$(cd "$pictures" && pwd)"
chmod a+rwx "$pictures"
failed=0

try() { # form image install-commands start-command
  local form="$1" image="$2" install="$3" start="$4"
  echo "::group::$form on $image"
  rm -f "$pictures/first-screen-$form.png"
  docker run --rm --privileged -v "$dist:/dist:ro" -v "$pictures:/out" -e FORM="$form" "$image" bash -ec "
    $install
    useradd -m tester
    su tester -c 'export OYAKATA_USER_DATA=/tmp/data OYAKATA_LANGUAGE=en DO_NOT_TRACK=1 OYAKATA_SCREENSHOT=/out/first-screen-$form.png; mkdir -p /tmp/data; timeout 120 xvfb-run -a -s \"-screen 0 1280x800x24\" $start' > /out/log-$form.txt 2>&1 || true
  " || echo "(the container ended with an error)"
  if [ -s "$pictures/first-screen-$form.png" ]; then
    echo "PASS $form shows its first screen on $image"
  else
    echo "FAIL $form did not show its first screen on $image"; tail -20 "$pictures/log-$form.txt" 2>/dev/null
    failed=1
  fi
  echo "::endgroup::"
}

export DEBIAN_FRONTEND=noninteractive
complete='if ldd /opt/Oyakata/oyakata | grep "not found"; then echo "The package does not name these among what it needs"; exit 1; fi'
try deb ubuntu:22.04 \
  "apt-get update -qq; apt-get install -y -qq --no-install-recommends /dist/*.deb >/dev/null; $complete; apt-get install -y -qq xvfb >/dev/null" \
  '/opt/Oyakata/oyakata'
# None is built on Arm: electron-builder's Arm AppImage runtime asks for libz.so, which only the development
# package of zlib has, so it does not start on a bare system (electron-userland/electron-builder#7835).
if [ "$(uname -m)" = aarch64 ]; then
  echo "No AppImage is built for Arm."
else
  try appimage ubuntu:22.04 \
    'apt-get update -qq; apt-get install -y -qq xvfb libgtk-3-0 libnss3 libasound2 libgbm1 >/dev/null; cp /dist/*.AppImage /home/app.AppImage; chmod a+rx /home/app.AppImage' \
    'env APPIMAGE_EXTRACT_AND_RUN=1 /home/app.AppImage'
fi
try rpm fedora:42 \
  "dnf install -y -q --setopt=install_weak_deps=False /dist/*.rpm >/dev/null; $complete; dnf install -y -q xorg-x11-server-Xvfb >/dev/null" \
  '/opt/Oyakata/oyakata'
exit "$failed"
