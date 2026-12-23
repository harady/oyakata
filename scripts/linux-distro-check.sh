#!/usr/bin/env bash
# Installs one file of a published release on one Linux system, in a container, and has the installed app start
# and answer in a terminal. Run by .github/workflows/linux-distros.yml; docker and Node are needed.
#
#   scripts/linux-distro-check.sh <deb|rpm|appimage> <image> <folder with the release's files> <folder for pictures>
#
# The container is privileged so that Chromium's sandbox can make the namespaces it needs, as on a person's
# computer. The repository is mounted in with its dependencies, and the Node of this machine, to drive the app.
set -u
form="${1:?deb, rpm or appimage}"; image="${2:?image}"; pkg="$(cd "${3:?folder}" && pwd)"; out="${4:?folder}"
mkdir -p "$out"; out="$(cd "$out" && pwd)"
here="$(cd "$(dirname "$0")/.." && pwd)"
node_home="$(dirname "$(dirname "$(command -v node)")")"
docker run --rm --privileged -v "$pkg:/pkg:ro" -v "$here:/work:ro" -v "$node_home:/hostnode:ro" -v "$out:/out" "$image" bash /work/scripts/linux-distro-inside.sh "$form" 2>&1 | tee "$out/log-$form.txt"
exit "${PIPESTATUS[0]}"
