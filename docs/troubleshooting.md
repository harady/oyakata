# Troubleshooting

What to do when Oyakata or an agent in it does not start, sign in, connect or update. What follows holds on every system unless a heading or a line names Windows, macOS or Linux. Linux has a section of its own, [below](#on-linux-the-app-does-not-start-or-shows-boxes-for-japanese); how to install and update it, and where it runs [without the sandbox](install-and-update.md#the-sandbox), is in [Install and update](install-and-update.md#linux).

## Windows stops the installer

The installer is not code-signed yet, so Windows SmartScreen may say **Windows protected your PC**. Check that you downloaded the file from the project's [Releases](https://github.com/harady/oyakata/releases/latest) page, then choose **More info** and **Run anyway**. On a computer your organization manages, **Run anyway** may be missing: ask its administrator.

## The window opens empty and stays that way

Now and then the app's window opens with nothing in it. Oyakata opens it again by itself within seconds, and the agents keep running. If it stays empty, closing it and opening it again at once does not help. On Windows and macOS, do one of these:

- **If it can wait:** close the window with **×**, wait at least ten minutes, and open it again from the Oyakata icon in the notification area (on macOS, the menu bar). The agents keep running.
- **If you need it now:** right-click the icon, choose **Quit completely** and start Oyakata again. This stops the sessions that are running; their conversations remain.

**On Linux:** close every Oyakata window and start Oyakata again. The sessions keep running.

## The app feels slow

1. Open **Settings → General → Memory usage** and select **Measure memory usage**. Compare the computer's free memory with its total memory. The other number sums the working sets of the app's Electron processes. Shared pages may be counted more than once, and the session host and agents have their own processes.
2. Open the system's own monitor: on Windows, Task Manager with **Ctrl+Shift+Esc**; on macOS, Activity Monitor (in Applications → Utilities); on Linux, your desktop's system monitor, or `top` in a terminal. Sort the processes by CPU or Memory. Check what stays busy while you wait and whether an agent, build, or browser tab is responsible.
3. Close built-in browser tabs you have finished with. Closing a session tab leaves its agent running. When an agent is no longer needed, save any work and archive the session (right-click it in the sidebar, then **Archive**), which stops its process.

## A line says the computer is running out of memory

On Windows and Linux, the line shows once less than 10% of the memory is free, or less than 8 GB on a computer with more than 80 GB, for about two seconds. It goes when half as much again has been free for 30 seconds. It shows only while a session is running on this computer. After **Dismiss**, it stays away for an hour.

1. Select **Resource manager**. It lists the sessions by the memory each takes with everything it started.
2. **Stop** one you do not need now. Its conversation can be resumed later.
3. If the sessions take little, look for another program in the system's own monitor, and close it.

The line cannot always come in time: when a program takes all the memory within seconds, the computer may stop responding first. On macOS there is no such line, because macOS moves what does not fit to its disk, and the free memory does not show that it is running out.

## On Windows, free memory keeps shrinking but no program uses it

This is not Oyakata's own memory, and **Measure memory usage** shows nothing large. Some graphics drivers for AMD processors with built-in graphics were reported by users to keep a reference to every program that has exited, so the memory is never given back. Oyakata and its agents start many short-lived programs, such as `git`, so such a driver may fill up sooner. This is the reports of other users, not a statement of AMD or of Oyakata, and you cannot fix it from inside the app.

1. Open Task Manager, then **Details**, and add the **PID** column. A PID is reused once its program is gone, so it normally stays in the tens of thousands. PIDs in the hundreds of thousands, with an ordinary number of programs, suggest that exited programs are piling up.
2. Optionally, open Microsoft's [RAMMap](https://learn.microsoft.com/en-us/sysinternals/downloads/rammap) and look at **Page Table** on the **Use Counts** tab. It is normally a few hundred MB.
3. If both are large, update the graphics driver to the newest one from AMD's own site, not the computer maker's older package. A package from the computer's maker can be newer by date and still hold the old driver, so compare the version in Device Manager with AMD's.
4. Restart, and do not only shut down. With **Fast startup** on, shutting down keeps the leaked memory.

If it keeps happening after the update, quitting Oyakata completely does not return the memory, so please [prepare a problem report](#prepare-a-problem-report) with the driver version.

## An agent is not signed in

On the **New session** page, an agent that is not signed in is marked **Not signed in**. When you pick it, a line under the list says what to do, for example **Run `codex login` in a terminal to sign in.** Settings → Agents shows the same state for each agent.

1. Open any terminal, including a Shell session in Oyakata, and run the command the line gives. [Agents](agents.md) lists the sign-in command of each agent.
2. Finish the sign-in the program asks for.
3. Come back to the **New session** page: Oyakata checks again by itself when the window gets the focus. If it still shows **Not signed in**, select **Check again** in **Settings → Agents**.

Oyakata never signs in for you and never handles the agent's credentials. It runs the program you installed, so the sign-in is the one the program keeps itself. For the agents whose sign-in cannot be checked from outside, the app says **Could not check**: the agent may still start, and it will ask you to sign in when it does. Select **Check again** to read it once more.

## An agent is not found

An agent that cannot be found is marked **Not installed**. The line under the list shows **Setup guide** and **Install** when available. In **Settings → Agents**, check the agent's row for its command.

1. If **Install** is available, it opens a terminal with the command filled in. Review it and press **Enter** to run it. Otherwise, follow the vendor's installation instructions. See [Agents](agents.md) for setup links.
2. Open a terminal and run the command by name, such as `claude --version`. If the terminal does not find it either, the program is not on your `PATH`: fix that first. A terminal that was already open before the install may need to be reopened.
3. If Oyakata was open during the install, select **Check again** in **Settings → Agents**. If the program is still not found, choose **Quit completely** (closing the window is not enough) and start Oyakata again.
4. If the program lives somewhere else, or has a different name on your computer, set its command in **Settings → Agents**. Use the full path or the name your terminal finds. Once you pressed **Install** or **Check again** and it is still not found, **Open settings** in the line under the list takes you there.

On macOS and Linux, an app opened from the Finder, the Dock, Spotlight or a desktop's menu may be given a shorter `PATH` than a terminal has. Oyakata asks your login shell for its `PATH` when it starts (it waits up to 10 seconds), and looks in `~/.local/bin` too, where most agents' own installers put the program, and in the folders Kilo Code's and MiMo Code's use. So a program added only where that shell does not look, or that the shell takes longer than that to find, can be missed: set the program's full path in **Settings → Agents**.

On Windows, Oyakata uses the `PATH` Windows keeps, and looks in those same folders in your user folder too: Claude Code's installer puts the program in `.local\bin` and leaves the `PATH` as it was.

Some agents' install command starts with `npm`, which comes with [Node.js](https://nodejs.org/en/download):

- **`npm` is not found.** Install Node.js, then select **Install** again. If you use nvm on a Mac that has no `~/.zshrc`, run `touch ~/.zshrc` before you install nvm; without that file, new terminals and Oyakata do not find it.
- **It ends with `EACCES` and a line about permissions.** Node.js from its own macOS installer keeps these programs in a folder only an administrator can write to. npm's guide shows [how to change that](https://docs.npmjs.com/resolving-eacces-permissions-errors-when-installing-packages-globally).

If the command runs in your terminal but the app still says it was not found, check that the command in Settings → Agents is the one you ran, and that it does not need a shell alias, which the app does not read.

## A running session says the agent is not signed in

A sign-in can run out while you work. For Claude and Codex, the pane then shows a bar saying the agent is not signed in.

1. Select **Sign in** on the bar. The agent's own sign-in starts in a terminal.
2. Finish it. If the bar then offers **Continue**, select it to ask the agent to go on.

For another agent, run its sign-in command in a terminal ([Agents](agents.md) lists them), then start the session again.

## A session ends as soon as it starts

1. Read the last lines in the session's terminal: the program usually says why it stopped.
2. Open a normal terminal in the same folder and run the same command. If it fails there too, the cause is in the agent or the folder, not in Oyakata.
3. If it works there, compare what **Settings → Agents** has for that agent: the command and any environment variables.
4. Select **Restart** at the top of the pane. If it ends again, [prepare a problem report](#prepare-a-problem-report): the logs say why a session did not start or ended.

## An agent behaves differently from what you expect

The vendors change their programs often, and an old version may lack something Oyakata relies on, such as a model, a permission mode or the chat.

1. Run the program with `--version` in a terminal, for example `claude --version`.
2. Update it the way its vendor describes ([Agents](agents.md) links each one).
3. A session that is already running keeps the old program. Choose **Quit completely** and start Oyakata again. [Agents](agents.md) says which conversations a restart continues.

If a new version of an agent is what broke it, please report it with both version numbers.

## An agent cannot connect, for example behind a proxy

Agents connect to their vendors themselves. Oyakata has no proxy setting of its own.

1. Run the agent in the terminal where you normally use it. If it cannot connect there either, ask the vendor's guide or your network's administrator.
2. If it works there but not in Oyakata, that terminal probably sets variables Oyakata does not have. Put the ones your agent's vendor documents (often `HTTPS_PROXY`) under **Environment variables** for the agent in **Settings → Agents**, one `NAME=value` a line, and start a new session. They are saved as plain text, so keep passwords and keys out.

## On a company network

On a network that reaches the internet only through a proxy, or opens secure connections again with its own certificate, three things matter.

**Proxy.** Oyakata follows the computer's proxy settings, automatic detection included. On Windows, `HTTPS_PROXY`, `HTTP_PROXY` or `ALL_PROXY` in the computer's environment overrides them, and `NO_PROXY` lists the hosts to reach directly. A proxy that asks for a user name and password takes them in that address, such as `http://name:password@proxy.example:8080`: set it in the computer's environment, not under **Environment variables** in Oyakata, which keeps them as plain text. The phone's relay, notifications to the phone and **Install** go the same way, through an HTTP proxy only, never a SOCKS one. Each agent connects by itself, as its vendor documents: Claude Code reads `HTTPS_PROXY` ([its guide](https://code.claude.com/docs/en/network-config)).

**Certificate.** The network's root certificate needs to be installed on the computer, usually by whoever runs the network. Oyakata trusts the computer's certificates, for the relay too, and never turns the check off. Claude Code trusts them by default as well. Codex reads a certificate file named in `CODEX_CA_CERTIFICATE` or `SSL_CERT_FILE`.

**Hosts to allow.** Only what you use needs to be open.

| For | Host | When |
| --- | --- | --- |
| Updates of Oyakata | `github.com`, `api.github.com`, `release-assets.githubusercontent.com` | The installed app, at launch and every few hours |
| [Usage data](telemetry.md) | `us.i.posthog.com` | While it is on |
| Claude Code and Codex update checks | `registry.npmjs.org` | When Oyakata shows their version |
| Antigravity update checks | `antigravity-cli-auto-updater-974169037036.us-central1.run.app` | When you choose Antigravity |
| Grok Build's usage | `cli-chat-proxy.grok.com` | When the usage bar shows Grok Build |
| [A spelling dictionary](privacy.md#what-oyakata-sends), on Linux | `*.gvt1.com` (`redirector.gvt1.com` and the server it names) | Once, at the first start, while **Settings → General → Spell check** is on |
| Node.js for another machine | `nodejs.org` | When Oyakata's parts go on a machine over SSH or in WSL |
| **Install** | The vendor's own, as its install command names | When you press **Install** |
| The phone | The relay you set up, and the push service of the phone's browser (for Chrome, `fcm.googleapis.com`) | While the relay or notifications are on |
| Each agent | Its vendor's hosts, in the vendor's guide | While it runs |

## Claude sessions stopped at once, or a bar says the Claude sign-in ends

Claude's sign-in lasts a limited time (a few weeks). In the last 3 days Oyakata shows a bar above a Claude session once a day with the date it ends. Choose **Sign in** and finish the sign-in in the terminal before then; when it ends, every Claude session stops until you sign in again. The bar needs a Claude Code that names the date; with an older one, nothing is shown.

## A preview does not start because its port is not free

A preview from `.claude/launch.json` starts at its `port`. When something else holds that port, Oyakata gives the server another in `PORT`, and changes a `--port` or `-p` in `runtimeArgs` or `args` to match. It does not start the server, and says why, when:

- `autoPort` is `false`. Close the program that uses the port, or change `port`.
- `autoPort` is not set, and the package.json script it runs has the port written in. Close that program, or change the port in both the script and `.claude/launch.json`.
- `autoPort` is not set, and Oyakata cannot tell which script runs, as with `pnpm --filter web dev`. Close that program or, if the server reads `PORT`, set `autoPort` to `true`.

Then press **Restart** in the preview's tab. If you changed `.claude/launch.json`, choose the preview again in **Quick commands**.

On Windows, a port can be taken with no program using it: `netsh int ipv4 show excludedportrange protocol=tcp` lists those Windows keeps for itself. Choose a port outside them.

## A new worktree has empty submodules

Oyakata stops fetching submodules a minute after it began making the worktree, checkout included, so in a very large repository some may be left empty. To fetch them yourself:

1. On somebody else's branch, look at `.gitmodules` first. The next command also fetches submodules the branch adds, from the addresses it names: do not run it if you do not know them.
2. Run `git submodule update --init --recursive` in the worktree's folder.

## Git says a worktree is "not a valid repository"

Up to version 0.3.3, deleting one worktree in Oyakata also made git forget worktrees whose folder was not there at that moment: on a drive or a network folder that was not connected, or in a repository that had been moved. Git then says `gitfile does not point to a valid repository` in them, and `git worktree repair` does not help. The files, those not committed too, and the branch are still there. To have git know the folder again, with the files left as they are, you make a folder for a moment and delete it again. It is called `oyakata-repair-tmp` here: if there is one of that name beside the repository, use another name.

1. In the repository, run `git worktree add --no-checkout ../oyakata-repair-tmp <branch>`, with the branch the worktree was on. If it fails, stop here.
2. Replace the file `.git` in the worktree's folder with the file `.git` in `../oyakata-repair-tmp` (on Windows, both are hidden files). Then delete the folder `oyakata-repair-tmp` you made in step 1, and nothing else.
3. In the repository, run `git worktree repair <path of the worktree>`.
4. In the worktree, run `git reset`. `git status` then shows what you had changed.

Two things do not come back this way:

- What was staged is not staged any more. If a file was changed again after you staged it, only the later text is in the folder.
- Commits made on no branch (a detached HEAD). `git fsck --lost-found` in the repository lists them as dangling commits, and `git branch <new name> <commit>` keeps one. Do this soon: git deletes such commits when it cleans up, usually after two weeks.

## On Windows, a folder on the network does not work fully

A session can start in a folder whose path starts with `\\`, such as one on a network share, but this is not tested, and Oyakata does not read such paths itself: it shows neither the folder's changes nor its worktrees. For those, connect the share to a drive letter (**Map network drive** in File Explorer) and choose the folder there, such as `Y:\project`; it is slower than a local disk, and a drive that is disconnected shows as a missing folder until it is back. A folder inside WSL is another matter: see [Using Oyakata with WSL](wsl.md).

## On a Mac, a window offers to install the command line developer tools

macOS opens it when a program runs `git` and Git is not installed. Oyakata does not run `git` on such a Mac. Codex runs `git` itself, with or without Oyakata, so the window can still open when you use Codex in a Git repository.

Install Git, with the button in that window or any other installer, and the window no longer opens. If **Changes** still says that Git was not found, quit Oyakata completely and open it again.

## On Linux, the app does not start or shows boxes for Japanese

- **The AppImage says that AppImages require FUSE** or prints `dlopen(): error loading libfuse.so.2`. On Ubuntu 24.04 and 26.04, run `sudo apt install libfuse2t64` and launch the AppImage again. For other systems, see [Install and update](install-and-update.md#linux).
- **Starting from a terminal prints `error while loading shared libraries: lib…`.** A library the system lacks is named: install it with your package manager. The .deb and .rpm name what they need, so a package installed with `apt` or `dnf` brings them in; a bare system or container may lack more than a desktop does.
- **The terminal stays empty on a bare system.** On a system with no fonts at all (a bare container, for one), a test of the terminal never saw its text. Install any font, such as `fonts-dejavu-core`, `dejavu-sans-fonts` or `ttf-dejavu`, and restart Oyakata.
- **Japanese text appears as empty boxes.** Install a font with Japanese characters, then restart Oyakata. On Debian and Ubuntu, run `sudo apt install fonts-noto-cjk`. On Fedora, install `google-noto-sans-cjk-fonts`.

## Oyakata uses a lot of disk space

Over a long use, the data folder holds mostly what the app keeps down by itself: the pictures of chats (up to 512 MB, and nothing older than a month), the logs (a few MB) and the files of sessions you removed. What can still be large:

- **The built-in browser.** Sites it showed keep a cache and offline data (service workers) in its own profile, often a few hundred MB. Use **Settings → Browser → Browsing data → Clear browsing data…** and select cached images and files, and site data (this may sign you out of sites).
- **The installer of an update.** The updater keeps the installer it downloaded (about 120 MB). Oyakata removes it a minute after it starts on that version. A second copy, `installer.exe`, stays: the next update is downloaded against it, and without it each would be downloaded whole.
- **The session host.** A copy of the program the sessions run on, about 250 MB, is kept in the local data folder; copies no session uses are removed.

Your conversations and drafts are never removed to make room.

## Notifications do not arrive

On Windows and macOS, a line at the top of the window tells you the first time the computer refuses to show that an agent needs you. It is shown only once, so later on, try it yourself.

Open **Settings → General → Notifications** and select **Send a test notification**. If a line says that the computer did not show it, or nothing appears:

- **Windows:** open **Settings → System → Notifications**. Turn on **Notifications**, and **Oyakata** in the list of apps. While **Do not disturb** is on, notifications wait in the notification center, and Oyakata is not told of it.
- **macOS:** open **System Settings → Notifications → Oyakata** and turn on **Allow notifications**. A **Focus** holds them back without telling Oyakata; you can allow Oyakata in the settings of that Focus.
- **Linux:** notifications need libnotify and a notification service, which most desktops have. Look at the notification settings of your desktop too: Oyakata is not told when it holds one back.
- In Oyakata, check that **when an agent needs you** is set to **System notification**, and that the project is not muted (right-click its heading).

Whether or not they arrive, a session that needs you turns bold, shows in **Your turn** and is counted on the taskbar button or the Dock. [Your phone](phone.md) can be told too.

## An update does not arrive

1. Open **Settings → General → Updates** and select **Check for updates**. The line beside the version says what happened.
2. **Could not reach the update server.** means the computer could not connect to GitHub: check the network, then try again.
3. If it keeps failing, download the latest installer from [Releases](https://github.com/harady/oyakata/releases/latest) and run it over the installed app. Your sessions and settings are kept, but what is running stops: let your agents finish first.

## On a Mac, Restart opens the version from before, or nothing

In 0.3.2 and earlier, this can happen when **Restart** is pressed within a few seconds of another check for updates. The update is not lost.

- **The version from before opens:** wait until **Update … ready · Restart** is there again and press it once more.
- **Nothing opens:** open Oyakata yourself. The update is in.

Your sessions keep running either way.

If the update still does not go in, let your agents finish what they are doing, quit Oyakata and open it again. Quitting ends the sessions that run.

## Prepare a problem report

The **Help** menu is in the ☰ menu at the left of the top bar.

**Help → Report a problem…** opens the form for a new issue in your browser, with the version, the build and the versions of your agents filled in. To write it elsewhere, use **Help → Copy problem report template**, which copies the same details along with places to describe what happened. Add the steps to reproduce the problem and what you expected. If the problem came up just after an update, include the previous version if you know it.

**Help → Save diagnostic bundle…** puts one zip file together to attach. It holds:

- `about.txt`: the version and build, the versions of the agents in use, and for each session its agent, status, view and model.
- `main.log` and `main.old.log`: the app's own record of what went wrong. It does not record conversations or the contents of files, but it keeps the error messages of agents and programs, which may name files.

In the bundle, session and workbench names, your user name, mail addresses, repository names on GitHub, the folder names in paths, and anything that looks like a key are hidden. It shows what goes in, and lets you read the files, before you choose where to save it. Hiding is done by pattern, so read the files before you attach them.

**Help → Open logs folder** opens the logs themselves. In them your home folder is written as `~` and keys are masked, but other folder and project names are not: remove what you do not want to share.

Nothing is sent until you submit the form: report the problem in an [issue](https://github.com/harady/oyakata/issues), with what you chose to attach.
