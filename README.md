# Oyakata

**Arrange your coding agents by job.**

Put the sessions a job needs on one workbench, from any project and any vendor. Switch workbenches, and every session keeps running.

Run Claude Code, Codex, Grok Build, Antigravity and other agent CLIs in one window, and see at a glance which agents are working, which need your approval and which are waiting for you.

*Oyakata* (親方) is Japanese for the master of a workshop: the person who leads a crew of skilled craftsmen and keeps the work moving. In this app, the agents are the craftsmen. You are the oyakata.

> **Status:** early preview (v0.1.13). Windows, with an experimental Linux build. macOS is coming in a later version.

[Download for Windows or Linux](https://github.com/harady/oyakata/releases/latest) · [Features](docs/features.md) · [Troubleshooting](docs/troubleshooting.md)

![The Oyakata window: a workbench for one job, with sessions from three projects and three vendors side by side; one is working, one waits for approval and one is done.](docs/images/workbench.png)

## Why

A single job can span agents, projects and worktrees. In Oyakata, put the sessions it needs side by side and save that layout as a named workbench. Switch workbenches in one click while your agents keep running.

## What you get

- **Your agents, your subscriptions.** Oyakata runs the official CLIs you installed and signed in to, as they are. It never asks for an API key.
- **The session is the unit.** Each session runs in its own folder; a git worktree is just one property of it. Split the window freely and put any session in any pane.
- **Workbenches.** Keep a named set of tabs and their layout for each kind of work, and switch between them in one click. Sessions keep running in the background, and one session can be in several workbenches.
- **Status at a glance.** Working, needs your approval, and done and waiting for you are shown on each tab, in words as well as color. When an agent finishes while you look elsewhere, you get a notification and an unread count.
- **Terminal or chat.** Claude Code and Codex run in a terminal or as a chat, and either can continue in the other. Grok Build, Antigravity and OpenCode can be started as a chat too. In the chat, answer permission prompts, attach images and files, and read each turn's diffs.
- **Git and GitHub.** Start a session in a new git worktree, see what it changed in a panel beside it, and see whether its pull request is open, merged or closed.
- **Hand off.** Continue a Claude Code or Codex conversation with another vendor's agent, in the same folder.
- **Usage in one place.** How much of each subscription's limits is used, and when each resets.
- **Sessions outlive the window.** On Windows, agents keep running while the app updates. Conversations resume after a restart.

The full list is in [docs/features.md](docs/features.md).

## Supported agents

| Agent | In a terminal | As a chat | Status shown |
|---|:-:|:-:|---|
| Claude Code | ✓ | ✓ | reported by the agent |
| Codex | ✓ | ✓ | reported by the agent |
| Grok Build | ✓ | ✓ | reported by the agent |
| Antigravity | ✓ | ✓ | reported in a chat, estimated in a terminal |
| OpenCode | ✓ | ✓ | reported in a chat, estimated in a terminal |
| Other agent CLIs found on your computer (GitHub Copilot, Gemini CLI, Cursor, Goose, Aider and more) | ✓ | | estimated from its output |
| A shell of your choice | ✓ | | |

The agent CLIs are not bundled. Install and sign in to the ones you want: for Claude Code, Codex, Grok Build and Antigravity, the New session page has an **Install** or **Sign in** button that opens a terminal with the vendor's own command typed, for you to run. [Supported agents](docs/agents.md) lists each one, how to install and sign in to it, and what Oyakata shows for it.

## Install

### Windows

1. Download `Oyakata-Setup-<version>.exe` (on Windows on Arm, `Oyakata-Setup-<version>-arm64.exe`) from [Releases](https://github.com/harady/oyakata/releases/latest) and run it. It installs for your user only, with no administrator rights. The installer is not code-signed yet, so Windows SmartScreen asks the first time: choose **More info**, then **Run anyway**.
2. Install and sign in to at least one agent CLI: for example [Claude Code](https://code.claude.com/docs/en/setup) or [Codex](https://learn.chatgpt.com/docs/codex/cli).
3. Open Oyakata and select your agent. If it says **Not installed** or **Not signed in**, follow the instructions below the agent list before starting a session.

Oyakata updates itself. When a new version is ready, **Update x.y.z ready · Restart** appears in the top bar, and nothing restarts until you choose. See [Install and update](docs/install-and-update.md).

### Linux (experimental)

The Linux build is tested much less than the Windows one, so expect rough edges.

> **On some setups the AppImage runs without the Chromium sandbox,** without saying so, Ubuntu 24.04 with its default settings among them; the .deb and .rpm keep it on. [Read what that means](docs/install-and-update.md#the-sandbox) before you use it.

[Releases](https://github.com/harady/oyakata/releases/latest) has it for x86_64 as a .deb, an .rpm and an AppImage:

```bash
sudo apt install ./Oyakata-*-amd64.deb        # Debian, Ubuntu
sudo dnf install ./Oyakata-*-x86_64.rpm       # Fedora
chmod +x Oyakata-*-x86_64.AppImage && ./Oyakata-*-x86_64.AppImage   # anywhere, nothing installed
```

If the AppImage says that AppImages require FUSE, [install FUSE 2](https://docs.appimage.org/user-guide/troubleshooting/fuse.html) (on Ubuntu 24.04 the package is `libfuse2t64`). Install and sign in to an agent CLI as above. On Linux, closing the window quits Oyakata and stops its agents; see [what differs](docs/install-and-update.md#linux-experimental).

## Getting started

1. On first launch, **New session** is already open on the left. Pick an agent. Use **Choose a folder…** for a project or **No project** for a chat with a folder of its own. In a Git repository, you can also create a worktree.
2. For a first chat with Claude Code or Codex, type a short request, review **Default permissions** and click **Start chat**. If the agent asks for approval, read the proposed action before answering. For a terminal session, choose **Start in the terminal**.
3. Click **＋ New session here** in the empty pane on the right to start a second session side by side. Use **＋ New session** to add a tab to the active pane, or drag a tab to the edge of a pane to split it.
4. To name this layout, right-click **Main** under **Workbenches**, choose **Rename…**, type a name and press **Enter**. When you reopen Oyakata, the tabs return to their places.

**Ctrl+J** jumps to any session, those waiting for you first, and **Ctrl+/** lists every shortcut.

## How it runs your agents

Oyakata starts each agent's official CLI in the session's folder, unmodified. Your sign-in stays with each CLI. Oyakata never asks for an API key, never resells tokens and never proxies a vendor's API.

To know what an agent is doing, Oyakata gives each Claude Code and Codex session hooks of its own on the command line, so your settings files are not changed. For Grok Build, it reads the record Grok keeps of each conversation, and puts nothing in Grok's settings. [How agents are run](docs/how-agents-run.md) has the details, and how to resume conversations from your shell.

A release built to send usage counts shares a few daily counts by default, such as how many agents of each kind started and how many times something failed. Each record also carries the app's version, the OS family and a random ID made for this installation. A new installation also says once, at its first start, that it was installed, and an app in use says so at most once an hour. What the first start sends leaves before you can reach the switch in Settings; to send nothing at all, set `DO_NOT_TRACK=1` before the first start. When it sends, PostHog receives the connection's IP address and works out an approximate location from it (country, region, city and the like). They never include your prompts, replies, files, paths or names. Turn them off in **Settings → General → Privacy**; [Usage counts](docs/telemetry.md) lists exactly what is sent.

## Documentation

- [All documentation](docs/README.md): getting started, workbenches, the chat, settings and the `oyakata` command
- [Features](docs/features.md): everything Oyakata does today
- [How agents are run](docs/how-agents-run.md): status hooks and resuming conversations
- [Install and update](docs/install-and-update.md): updates, and installing builds of your own
- [Troubleshooting on Windows](docs/troubleshooting.md): memory, logs and problem reports
- [Using Oyakata with WSL](docs/wsl.md): what works with agents inside a WSL distribution
- [Privacy](docs/privacy.md): everything the app sends over the network, and what stays on your computer
- [Usage counts](docs/telemetry.md): what the app counts, and how to turn it off
- [Requirements](docs/requirements.md) and [Roadmap](docs/roadmap.md): what Oyakata aims to be
- [Development](docs/development.md): building, testing and releasing
- [Code signing policy](docs/code-signing-policy.md): what is signed, and who approves each signing

## Development

Requirements: Git, Node.js 22.15 or later and pnpm 10.

```bash
pnpm install
pnpm dev          # run the app with hot reload, beside an installed Oyakata
pnpm test         # unit tests
```

[docs/development.md](docs/development.md) has the rest: the end-to-end checks, building the installer, and the environment variables for testing.

## Contributing

Read [CONTRIBUTING.md](CONTRIBUTING.md) before you open an issue or a pull request. To report a security problem, follow [SECURITY.md](SECURITY.md) instead of opening an issue.

## License

[MIT](LICENSE). The agent icons are their vendors' trademarks and are not covered by it; see [THIRD-PARTY-NOTICES.md](THIRD-PARTY-NOTICES.md).

## Name and logo

The Oyakata name and logo belong to harady and are not covered by the MIT license. You are welcome to fork the code and release your own version, under a different name and logo.
