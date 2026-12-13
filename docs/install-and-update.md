# Install and update

## Windows

Run `Oyakata-Setup-<version>.exe`. It installs for your user only (no administrator rights) and adds Start menu and desktop shortcuts. The installer is not code-signed yet, so Windows SmartScreen asks the first time; choose **More info**, then **Run anyway**.

The installed app checks for a new version at launch and every few hours, and downloads it in the background. When it is ready, **Update x.y.z ready · Restart** appears in the top bar. Nothing restarts on its own: the update is installed when you quit Oyakata completely (closing the window leaves it running by its icon), or right away if you press the button. Your sessions run on through the restart and are taken up by the new version (their terminals run in a process of their own, apart from the app's files); after quitting completely, they resume when Oyakata starts again.

Settings → General → **Updates** shows your version and has **Check for updates**. **Update channel** chooses which versions you get: **Stable** (the default) a new version once it has been used for a day without problems, **Latest** each one as soon as it is out. Each version is published first as a pre-release, which only Latest takes, and becomes the stable release a day later with the same files. Switching back to Stable keeps the version you have until a stable one is newer. **Update from** can point at a folder instead of GitHub Releases, for installers you build yourself with `pnpm dist` (the folder needs `latest.yml` next to the installer). Your installed copy then offers each new build the same way, and you choose when to restart into it. The folder is watched, so a new build put there is offered within seconds. A build can also carry its folder from the start (in `apps/desktop`, run `pnpm build`, then `pnpm exec electron-builder --win "-c.extraMetadata.updateFolder=<folder>"`), so the copy installed from it needs no setting. To install updates only from that button, turn off **When you quit: Install a downloaded update**.

## Linux (experimental)

The Linux build is tested much less than the Windows one. It is an AppImage for x86_64, so there is nothing to install: download `Oyakata-<version>-x86_64.AppImage` from [Releases](https://github.com/harady/oyakata/releases/latest), then run `chmod +x` on it and start it. If it says that AppImages require FUSE, [install FUSE 2](https://docs.appimage.org/user-guide/troubleshooting/fuse.html) (on Ubuntu 24.04 the package is `libfuse2t64`).

It updates itself from GitHub Releases: **Update x.y.z ready · Restart** appears in the top bar, as on Windows. Installing the update replaces the AppImage file; when its name carries a version, the new file is named after the new one, so a shortcut to the old name has to be pointed at it.

### The sandbox

The app's windows, and the pages you open in its browser, are meant to run inside Chromium's sandbox. Where the system restricts unprivileged user namespaces, as Ubuntu 24.04 does by default, the AppImage starts Oyakata with `--no-sandbox` instead, without saying so (adding an AppArmor profile for Oyakata does not change this for the AppImage).

Then neither is sandboxed. If that matters to you, open only pages you trust in the app's browser, or do not use the Linux build yet.

### What differs from Windows

- Closing the window quits Oyakata; there is no icon that keeps it running.
- Agents stop when Oyakata quits, and their conversations resume when it starts again. Restarting to update leaves them running, as on Windows.
- **Update from** a folder of your own builds works on Windows only.
