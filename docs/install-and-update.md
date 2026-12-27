# Install and update

How to install Oyakata on Windows, macOS and Linux, how its updates arrive, and how to remove it.

## Windows

Run `Oyakata-Setup-<version>.exe`, or on Windows on Arm `Oyakata-Setup-<version>-arm64.exe` (the x64 one runs there too, emulated and slower, and keeps updating as x64). It installs for your user only (no administrator rights) and adds Start menu and desktop shortcuts. The installer is not code-signed yet, so Windows SmartScreen asks the first time; choose **More info**, then **Run anyway**.

To remove it, uninstall **Oyakata** in Windows's list of installed apps. That ends the sessions that are running too. Your sessions, settings and logs stay in `%APPDATA%\Oyakata`; delete that folder to remove them too. [What it changes on your computer](#what-it-changes-on-your-computer) lists what else stays. The settings and conversations of your agents are theirs and stay as they are: see [Going on without Oyakata](history.md#going-on-without-oyakata). Running a newer installer over the app keeps your data, but closes the app with its sessions first; an update from the app itself, below, leaves them running.

In **Settings → General → Updates → Automatic updates**, choose **Download automatically** (the default), **Notify only** to see a **Download** button in the top bar, or **Off** to stop automatic checks, including checks of a local update folder. **Check for updates** works in all three modes. In **Notify only** and **Off**, select **Download update** to start the download. Changing this setting leaves downloads already in progress and the **Install a downloaded update when you quit** setting alone.

By default the installed app checks for a new version at launch, after the computer wakes, and every four hours (every hour on the Latest channel), and downloads it in the background. A check that fails is tried again after ten minutes. When it is ready, **Update x.y.z ready · Restart** appears in the top bar. With a window open, nothing restarts on its own: the update is installed when you quit Oyakata completely (closing the window leaves it running by its icon), or right away if you press the button. On Windows and Linux, Oyakata first looks at the downloaded file, and on Windows at the free disk space: when the update cannot be installed, it does not restart, and the top bar says why.

On Windows and macOS, with every window closed, Oyakata also takes the update by itself and comes back by its icon, with no window. It does so once all of this has held for ten minutes:

- no session is working, waiting for your answer or holding a message to send, and no terminal is running a program;
- no phone is connected, no scheduled task is about to start, and no download or clone is under way;
- no session is [connecting to its machine again](another-machine.md#when-the-connection-is-lost);
- your sessions run on through that version, those on other machines too;
- **Automatic updates** is on **Download automatically**, and **Install a downloaded update when you quit** is on.

It does this at most once a day, and does not try a version again by itself when it could not be installed. When an update has waited three days with every window closed, the computer tells you once, as it does when a session needs you; click it to open the window.

What becomes of your sessions when you press the button:

- **Most run on** through the restart and are taken up by the new version (their terminals run in a process of their own, apart from the app's files).
- **A chat that runs over ACP** (see [agents](agents.md)) has its agent started again, which loads the conversation. What it was asking for approval is dropped, and a turn it was in the middle of is asked to go on.
- **Now and then a version cannot go on with them,** which its release notes say. Each session then starts again and continues its conversation, but what it had running in the background stops, and a plain terminal ends.

After quitting completely, they resume when Oyakata starts again.

**Settings → General → Updates** shows your version and has **Check for updates**. **Update channel** chooses which versions you get:

- **Stable** (the default, recommended): each version a day after it is out, if no serious problem was found.
- **Latest**: each new version as soon as it is out, when it may still have problems.

Each version is published first as a pre-release, which only Latest takes. A day later, if no serious problem was found, it becomes the stable release with the same files. Switching back to Stable keeps the version you have until a stable one is newer. To install updates only from the button in the top bar, turn off **Install a downloaded update when you quit**.

**Update from**, folded at the end of **Updates**, can point at a folder instead of GitHub Releases, for installers you build yourself with `pnpm dist` (the folder needs `latest.yml` next to the installer). Your installed copy then offers each new build the same way, and you choose when to restart into it. With automatic checks enabled the folder is watched, so a new build put there is offered within seconds. A build can also carry its folder from the start (in `apps/desktop`, run `pnpm build`, then `pnpm exec electron-builder --win "-c.extraMetadata.updateFolder=<folder>"`), so the copy installed from it needs no setting.

### What it changes on your computer

On Windows, Oyakata puts its files in these places, all of them your user's own:

| Where | What | After you uninstall it |
| --- | --- | --- |
| `%LOCALAPPDATA%\Programs\oyakata`, with shortcuts in the Start menu and on the desktop | The app | Removed |
| `%LOCALAPPDATA%\oyakata-updater` | Downloaded updates | Removed |
| `%LOCALAPPDATA%\Oyakata\host` | The program that keeps your sessions running | Removed |
| `%LOCALAPPDATA%\Oyakata\files-before` | Copies that let you undo discarded or restored files, made only when you do that | Stays, if it holds any. Delete it when you no longer need to undo |
| `%APPDATA%\Oyakata` | Your sessions, settings and logs | Stays |
| `Oyakata\scratch` in your home folder | Folders of sessions with **No project** | Stays: your work is in it |
| The worktrees you had made | Your work | Stay |
| `~/.oyakata` inside WSL, and on each machine you reach over SSH, if you ran sessions there | The program that runs those sessions, about 130 MB | Stays: see [What Oyakata puts there](another-machine.md#what-oyakata-puts-there) for how to remove it |

- In the registry it adds its entry in the list of installed apps and the `oyakata:` links, removed when you uninstall it, and an entry for its notifications, which stays and does nothing then. Windows also keeps a few records of its own about any app that was there.
- It adds no service or scheduled task to Windows and does not change `PATH`. It starts with Windows only if you turn on **Open at login**.
- The settings of your agents, those you do not use too, stay as they are unless you change one from Oyakata's own screens. The agents write their conversations and logs in their own folders, as in any terminal.
- It listens for connections on this computer only (`127.0.0.1`), never on your network.

## macOS

Oyakata needs macOS 13 or later. [Releases](https://github.com/harady/oyakata/releases/latest) has a disk image for each kind of Mac (**About This Mac** in the Apple menu names yours: a **Chip** is Apple silicon, a **Processor** is Intel):

- **Apple silicon**: `Oyakata-<version>-arm64.dmg`
- **Intel**: `Oyakata-<version>-x64.dmg`

Open the disk image, drag **Oyakata** to **Applications**, and open it from there. The app is signed with a Developer ID certificate and notarized by Apple. The first time, macOS asks whether you want to open it, and says that Apple checked it for malicious software and found none: choose **Open**.

When 0.1.23 was published, its disk image for Apple silicon was installed and opened on one of GitHub's Macs. The app built from the source of that day passed the checks of its start, a terminal, a chat with a stand-in for Claude Code, and sessions that run on through a restart there. When 0.2.1 was published, its disk images for Apple silicon and for Intel were each installed and opened on one of GitHub's Macs, and chats with Codex, with a stand-in for its model, were held there.

It updates itself from GitHub Releases as on Windows: **Update x.y.z ready · Restart** appears in the top bar, and the update is installed when you press the button or when you quit Oyakata completely. Your sessions run on through the restart here too.

Closing the window leaves Oyakata running by its icon in the menu bar. To stop it, with its sessions, choose **Quit completely** from that icon.

To remove Oyakata, quit it completely and move it from **Applications** to the Trash. Your sessions, settings and logs stay in `~/Library/Application Support/Oyakata`; delete that folder to remove them too.

<a id="linux-experimental"></a>
<a id="linux-beta"></a>

## Linux

[Releases](https://github.com/harady/oyakata/releases/latest) has the Linux build for x86_64 in three forms. [What differs from Windows](#what-differs-from-windows) is below.

- **.deb**, for Debian, Ubuntu and the systems built on them: `sudo apt install ./Oyakata-<version>-amd64.deb`
- **.rpm**, for Fedora, openSUSE and their kin: `sudo dnf install ./Oyakata-<version>-x86_64.rpm` (on openSUSE, `sudo zypper install --allow-unsigned-rpm ./Oyakata-<version>-x86_64.rpm`: the file is not signed, and zypper refuses it otherwise)
- **AppImage**: run `chmod +x` on `Oyakata-<version>-x86_64.AppImage` and start it. If it asks for FUSE, [install FUSE 2](https://docs.appimage.org/user-guide/troubleshooting/fuse.html) and try again. On Ubuntu 24.04 and 26.04, run `sudo apt install libfuse2t64`.

On an Arm computer (aarch64), the .deb and .rpm are `Oyakata-<version>-arm64.deb` and `Oyakata-<version>-aarch64.rpm`, and update from their own file. There is no AppImage for Arm yet.

The packages install Oyakata to `/opt/Oyakata`, with a menu entry and the `oyakata` command. Where you can, choose a package over the AppImage: it keeps [the sandbox](#the-sandbox) on.

Each updates itself from GitHub Releases: **Update x.y.z ready · Restart** appears in the top bar, as on Windows, and each takes the new version in its own form. A package is updated by the system's package manager (dpkg or apt; zypper, dnf, yum or rpm), so installing the update asks for an administrator's password, when you press **Restart** or when you quit. The AppImage replaces its file instead; when its name carries a version, the new file is named after the new one, so a shortcut to the old name has to be pointed at it.

### What was checked

- **Installing:** version 0.1.28 was installed, started and given a command in its terminal on a fresh Ubuntu 22.04 and 24.04 and Debian 12 (the .deb), Fedora, openSUSE Leap 15.6 and Tumbleweed (the .rpm), and Ubuntu 24.04 and Arch Linux (the AppImage), each in a container under a virtual screen.
- **Updating:** 0.2.2 updated itself to 0.2.3 as a .deb and an AppImage on Ubuntu, and as an .rpm on Fedora and openSUSE Tumbleweed.
- **On a desktop:** a build of 0.3.0 was used under GNOME Shell 50, and version 0.2.4 under KDE Plasma 6.6, both on Wayland and on a test machine with no screen of its own: resizing the window, typing Japanese with an input method, copying and pasting, opening links, and the notification when the last window closes. On X11, Japanese was typed into 0.3.2 with IBus and with Fcitx 5 (both with Mozc) on Ubuntu 22.04 and 24.04, in a terminal, in a chat and in the box of a new session.
- **An ordinary day:** 0.3.1 was used from its first start on a fresh Ubuntu 24.04, once on X11 and once on Wayland (the Sway desktop), on a test machine with no screen of its own: two projects, chats and terminals on two workbenches, Claude Code and Codex with a stand-in for their models, commits, a worktree and its merge, the built-in browser, and the update to 0.3.2, after which the same workbenches and chats went on.

Not checked: a computer with a real screen and graphics card, display scaling, how notifications look, where the list of suggested words of an input method appears under KDE Plasma, the window that asks for the password when a package updates, and using it on an Arm computer. If something is wrong there, please [open an issue](https://github.com/harady/oyakata/issues). Other systems may work and have not been checked.

### The sandbox

The app's windows, and the pages you open in its browser, are meant to run inside Chromium's sandbox. Some systems restrict what the sandbox needs (unprivileged user namespaces), as Ubuntu 24.04 does by default. Installing the .deb or .rpm lets it run there all the same: the package adds an AppArmor profile for Oyakata where the system uses AppArmor, or lets the sandbox's helper start with the rights it needs where it cannot use namespaces. The AppImage cannot do either: there it starts Oyakata with `--no-sandbox` instead, without saying so (adding an AppArmor profile by hand does not change this for the AppImage).

Then neither is sandboxed. If that matters to you, install the .deb or .rpm instead, or open only pages you trust in the app's browser.

### What differs from Windows

- There is no icon in the notification area. Closing the last window ends Oyakata, and its sessions keep running: start Oyakata again to find them as they are. The first time, a notification says so. While Oyakata is closed, scheduled tasks, bots, notifications and the phone wait for it to start again.
- **☰ → File → Quit completely** stops the sessions on this computer. It asks first when an agent is working or a shell runs a command, a job started with `&` included; a shell waiting at its prompt and an agent waiting for you are not asked about. Some cases are counted wrongly. A shell whose startup leaves a helper running (some prompt themes do) is always asked about. A command started with `setsid`, and an agent in a terminal that works without printing anything, are not. Their conversations resume when Oyakata starts again.
- **Update from** a folder of your own builds works on Windows only.

## Going back to an earlier version

Install the earlier version over the newer one; your data folder stays. Through 1.x, going back one minor release (from 1.3.x to any 1.2.x) keeps your sessions, workbenches and settings, along with what the newer version added to them, so updating again finds them as they were. A version that does not keep what it does not know yet drops those additions as it saves. It also drops the bots, scheduled tasks and items it cannot read. A paired phone that a version cannot read is never kept, so a phone removed there stays removed. If the newer version saved its state in a form the earlier one cannot read, the earlier one leaves that state as it is and says so under the top bar. It then saves nothing to it.

## Moving to a new computer

Oyakata keeps what you set up on the computer it runs on, and does not sync it. There are two ways to take it along:

- **[The settings file](#with-the-settings-file)** has your settings and workbenches. Use it when you start afresh, or when you go on using both computers.
- **[The data folder](#with-the-data-folder)** has the rest too: sessions, bots and scheduled tasks. Use it when the new computer takes the place of the old one.

### With the settings file

1. On the old computer, open **Settings → General → Settings file** and choose **Export…**.
2. Copy the file to the new computer.
3. There, choose **Import…** in the same place. You see what will change before anything does.

[Settings file](settings.md#settings-file) lists what the file has and leaves out. The rest you set up again:

| What | On the new computer |
| --- | --- |
| Settings, and the names, colors, groups and order of workbenches | In the file. |
| Commands, environment variables, added agents, accounts, trusted folders, permission modes and other settings that hold a secret or a folder, or loosen a guard | Not in the file. Set them up again. |
| The list of sessions | Not there. |
| Bots, with their roles and memory | Not there. Make them again; each bot's notes are in its folder (`bots/<name>` in Oyakata's data folder) on the old computer. |
| Scheduled tasks | Not there. Add them again. |
| Paired devices | Pair each phone again: see [Use another computer](phone.md#remove-a-phone-or-use-another-computer). |
| Agents and their sign-ins | Install each agent and sign in with it again: see [Getting started](getting-started.md#2-install-an-agent-and-sign-in). |
| Conversations | Agents such as Claude Code and Codex keep them in their own folders on the old computer. Oyakata does not move them. |
| Your projects | Clone or copy them yourself. Before you let the old computer go, push the commits you want to keep, those in worktrees too. |

### With the data folder

1. On both computers, choose **Quit completely**, and leave it closed on the old one. Install Oyakata on the new one first, if it is not there.
2. Copy Oyakata's data folder to the same place on the new computer. If there is one already, rename it first, to keep what is in it. The folder is `%APPDATA%\Oyakata` on Windows, `~/Library/Application Support/Oyakata` on macOS, `~/.config/Oyakata` on Linux. It can hold secrets, such as the environment variables you set for agents, so copy it as you would a password.
3. Copy your projects, with their worktrees, to the same paths as before. Copy the conversations too, from the folder your agent keeps them in (for Claude Code, `.claude/projects` in your home folder).
4. Install each agent and sign in with it, then start Oyakata.

Do not go on using Oyakata on the old computer with the same data. Scheduled tasks and bots would run on both. A session on another machine would be shown by the computer that connected last; the other says its connection was lost.

| What | On the new computer |
| --- | --- |
| Settings, workbenches, the list of sessions, bots with their roles and memory, scheduled tasks | As they were. |
| Conversations | They go on, where the agent finds them and the project is at the same path. |
| A bot's folder | Its chat asks once whether you trust it. |
| Sessions on [another machine](another-machine.md) | They go on once `ssh` reaches that machine by the same name: set up `~/.ssh/config` and your key first. |
| Sign-ins in the app's browser, paired devices | Sign in and pair again. |

If a project is at another path, for example because your user name is another:

- Its sessions say that their folder is not there. Press **Choose the folder…** in each and choose where the project is now.
- A scheduled task fails with the folder it did not find. Choose the folder in the task.
- Git does not know the worktrees any more. Run `git worktree repair <path of the worktree>` in the project for each, before anything else: until then `git worktree prune` forgets them. A session in one offers only to make it again, so start a new session in the worktree.

Between Windows, macOS and Linux, use the settings file.

Reinstalling Oyakata on the same computer is different: its data folder stays, so all of this is still there.
