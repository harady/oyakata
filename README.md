# Oyakata

**Arrange your coding agents by job.**

Put the sessions a job needs on one workbench, from any project and any vendor. Switch workbenches, and every session keeps running.

Run Claude Code, Codex, Grok Build, Antigravity and other agent CLIs in one window, and see at a glance which agents are working, which need your approval and which are waiting for you.

*Oyakata* (親方) is Japanese for the master of a workshop: the person who leads a crew of skilled craftsmen and keeps the work moving. In this app, the agents are the craftsmen. You are the oyakata.

> **Status:** v0.2.7. Windows and macOS. Linux is in beta.

[Download for Windows or Linux](https://github.com/harady/oyakata/releases/latest) · [macOS](#macos) · [Features](docs/features.md) · [Troubleshooting](docs/troubleshooting.md)

[![Oyakata in use: four agents work side by side, and the one waiting for approval shows up in Your turn. Answered, the next one opens, and that one is answered from a phone.](docs/images/your-turn.gif)](https://oyakata.pages.dev/)

## Why

A single job can span agents, projects and worktrees. In Oyakata, put the sessions it needs side by side and save that layout as a named workbench. Switch workbenches in one click while your agents keep running.

## Start from where you are

- **Your conversations.** Open the ones you already have in the Claude Code and Codex CLIs, and carry on.
- **Your setup.** `CLAUDE.md`, `AGENTS.md`, MCP servers, skills, hooks and permissions work as they are.
- **If you stop using Oyakata,** your conversations and settings stay where they were.

## What you get

- **Your agents, your subscriptions.** Oyakata runs the official CLIs you've installed and signed in to. It never asks for an API key.
- **Workbenches.** Save the tabs and pane layout for each job. Switch jobs while your agents keep working.

  ![The Oyakata window: a workbench for one job, with sessions from three projects and three vendors side by side; one is working, one waits for approval and one is done.](docs/images/workbench.png)

- **Chat or terminal.** Start a conversation with Claude Code or Codex in either view and continue in the other.
- **Your turn.** Review approval requests, answer questions and catch up on replies in one place.
- **Bots.** Give a Claude Code or Codex bot a role and choose the folders it works in. It carries what it learns into the next conversation.
- **Hand off.** Continue a Claude Code or Codex conversation with another vendor's agent, in the same folder. That agent is sent your first request and the recent conversation as text, with long messages shortened.
- **On your phone.** Read chats, reply and answer approval requests in your phone's browser, over your own Tailscale network.
- **Git and GitHub.** Start a session in a Git worktree, review its changes and check the status of its pull request.
- **Usage.** See how much of each subscription's limit you've used and when it resets.

The full list is in [docs/features.md](docs/features.md).

## Supported agents

| Agent | In a terminal | As a chat | Status shown |
|---|:-:|:-:|---|
| Claude Code | ✓ | ✓ | reported by the agent |
| Codex | ✓ | ✓ | reported by the agent |
| Grok Build | ✓ | ✓ | reported by the agent |
| Antigravity | ✓ | ✓ | reported in a chat, estimated in a terminal |
| OpenCode | ✓ | ✓ | reported in a chat, estimated in a terminal |
| GitHub Copilot CLI (chat in beta) | ✓ | ✓ | reported in a chat, estimated in a terminal |
| Kimi Code (chat in beta) | ✓ | ✓ | reported in a chat, estimated in a terminal |
| Goose (chat in beta) | ✓ | ✓ | reported in a chat, estimated in a terminal |
| Cline (chat in beta) | ✓ | ✓ | reported in a chat, estimated in a terminal |
| Kilo Code (chat in beta) | ✓ | ✓ | reported in a chat, estimated in a terminal |
| Muse Code (chat in beta) | ✓ | ✓ | reported in a chat, estimated in a terminal |
| Kiro (chat in beta) | ✓ | ✓ | reported in a chat, estimated in a terminal |
| Auggie (chat in beta) | ✓ | ✓ | reported in a chat, estimated in a terminal |
| Droid (chat in beta) | ✓ | ✓ | reported in a chat, estimated in a terminal |
| Qwen Code (chat in beta) | ✓ | ✓ | reported in a chat, estimated in a terminal |
| Other agent CLIs found on your computer (Gemini CLI, Cursor, Aider and more) | ✓ | | estimated from its output |
| A shell of your choice | ✓ | | |

The agent CLIs are not bundled. Install and sign in to the ones you want: for Claude Code, Codex, Grok Build and Antigravity, the New session page has an **Install** or **Sign in** button that opens a terminal with the vendor's own command typed, for you to run. [Supported agents](docs/agents.md) lists each one, how to install and sign in to it, and what Oyakata shows for it.

## Install

A release built to send [usage counts](docs/telemetry.md) reports its first launch before you can turn them off in Settings. To send none at all, set the environment variable `DO_NOT_TRACK=1` before you first open Oyakata.

### Windows

1. Download `Oyakata-Setup-<version>.exe` (on Windows on Arm, `Oyakata-Setup-<version>-arm64.exe`) from [Releases](https://github.com/harady/oyakata/releases/latest) and run it. It installs for your user only, with no administrator rights. The installer is not code-signed yet, so Windows SmartScreen asks the first time: choose **More info**, then **Run anyway**.
2. Install and sign in to at least one agent CLI: for example [Claude Code](https://code.claude.com/docs/en/setup) or [Codex](https://learn.chatgpt.com/docs/codex/cli).
3. Open Oyakata and select your agent. If it says **Not installed** or **Not signed in**, follow the instructions below the agent list before starting a session.

Oyakata updates itself. When a new version is ready, **Update x.y.z ready · Restart** appears in the top bar, and nothing restarts until you choose. See [Install and update](docs/install-and-update.md).

### macOS

1. Open [Releases](https://github.com/harady/oyakata/releases) and choose v0.1.16 or later. The app is signed and notarized.
2. Download `Oyakata-<version>-arm64.dmg` for Apple silicon or `Oyakata-<version>-x64.dmg` for Intel.
3. Open the disk image and drag **Oyakata** to **Applications**. Install and sign in to an [agent CLI](docs/agents.md), then open Oyakata.

### Linux (beta)

In containers, version 0.1.28 was installed and started on Ubuntu, Debian, Fedora, openSUSE and Arch Linux: see [what was checked](docs/install-and-update.md#linux-beta). Other systems may work and have not been checked.

> **On some setups the AppImage runs without the Chromium sandbox,** without saying so, Ubuntu 24.04 with its default settings among them; the .deb and .rpm keep it on. [Read what that means](docs/install-and-update.md#the-sandbox) before you use it.

[Releases](https://github.com/harady/oyakata/releases/latest) has it for x86_64 as a .deb, an .rpm and an AppImage, and for Arm (aarch64) as a .deb and an .rpm. On x86_64:

```bash
sudo apt install ./Oyakata-*-amd64.deb        # Debian, Ubuntu
sudo dnf install ./Oyakata-*-x86_64.rpm       # Fedora
chmod +x Oyakata-*-x86_64.AppImage && ./Oyakata-*-x86_64.AppImage   # requires FUSE 2
```

If the AppImage asks for FUSE, [install FUSE 2](https://docs.appimage.org/user-guide/troubleshooting/fuse.html) (`sudo apt install libfuse2t64` on Ubuntu 24.04 and 26.04). If Japanese text appears as boxes, [install a Japanese font](docs/troubleshooting.md#on-linux-the-app-does-not-start-or-shows-boxes-for-japanese).

Install and sign in to an agent CLI as above. On Linux, **closing the last window ends Oyakata and leaves its sessions running**; **Quit completely** in the **☰** menu, under **File**, stops them. See [what differs on Linux](docs/install-and-update.md#what-differs-from-windows).

## Getting started

1. In **New session** on the left, pick an agent and click **Choose a folder…** or **No project**. A check mark beside **No project** confirms the session has its own folder.
2. With Claude Code or Codex, type a request and check the permission button at the bottom right: it shows the current mode, or **Default permissions**. Click **Start chat**, and read any approval request before you answer.
3. Click **＋ New session here** in the empty pane on the right to start a second session alongside the first.
4. Right-click **Main** under **Workbenches**, choose **Rename…**, type a name and press **Enter**. Your tabs return to the same places when you reopen Oyakata.

**Ctrl+J** jumps to any session, those waiting for you first, and **Ctrl+/** lists every shortcut. On a Mac, use **Command** instead of **Ctrl** for both.

## How it runs your agents

Oyakata starts each agent's official CLI in the session's folder, unmodified. Your sign-in stays with each CLI. Oyakata never asks for an API key, never resells tokens and never proxies a vendor's API.

To know what an agent is doing, Oyakata gives each Claude Code and Codex session hooks of its own on the command line, so your settings files are not changed. For Grok Build, it reads the record Grok keeps of each conversation, and puts nothing in Grok's settings. [How agents are run](docs/how-agents-run.md) has the details, and how to resume conversations from your shell.

A release built to send usage counts shares a few daily counts by default, such as how many agents of each kind started and how many times something failed. Each record also carries the app's version, the OS family and a random ID made for this installation. A new installation also says once, at its first start, that it was installed, and an app in use says so at most once an hour. What the first start sends leaves before you can reach the switch in Settings; to send nothing at all, set `DO_NOT_TRACK=1` before the first start. When it sends, PostHog receives the connection's IP address and works out an approximate location from it (country, region, city and the like). They never include your prompts, replies, files, paths or names. Turn them off in **Settings → General → Privacy**; [Usage counts](docs/telemetry.md) lists exactly what is sent.

## Documentation

- [All documentation](docs/README.md): getting started, workbenches, the chat, settings and the `oyakata` command
- [Features](docs/features.md): everything Oyakata does today
- [Using Oyakata from your phone](docs/phone.md): connect a phone and answer agents from its browser
- [How agents are run](docs/how-agents-run.md): status hooks and resuming conversations
- [Install and update](docs/install-and-update.md): updates, and installing builds of your own
- [Troubleshooting](docs/troubleshooting.md): memory, logs and problem reports
- [Working on another machine](docs/another-machine.md) (beta): run a session in a folder over SSH or in WSL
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
