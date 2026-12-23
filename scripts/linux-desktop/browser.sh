#!/usr/bin/env bash
set -u
out="$1"
mkdir -p ~/.local/share/applications
# What stands for the person's browser: it writes down the address it is given.
printf '#!/bin/sh\necho "$@" >> %s/opened.txt\n' "$out" > "$HOME/stand-in-browser"; chmod +x "$HOME/stand-in-browser"
printf '[Desktop Entry]\nType=Application\nName=Stand-in browser\nExec=%s/stand-in-browser %%u\nMimeType=x-scheme-handler/http;x-scheme-handler/https;text/html;\n' "$HOME" > ~/.local/share/applications/stand-in.desktop
xdg-mime default stand-in.desktop x-scheme-handler/https x-scheme-handler/http text/html
