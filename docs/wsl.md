# Using Oyakata with WSL

The Windows app can run a session in a folder inside a WSL distribution. There are two other ways too. This page says what each one does, so you can pick the way that fits.

## What works today

### A session in a folder inside WSL (beta)

On the **New session** page, choose **Folder over SSH or in WSL…** in the folder list, then your distribution and a folder in it. Or choose the folder with **Choose a folder…**, under **Linux** in File Explorer's list (`\\wsl.localhost\...`): Oyakata opens it in the distribution. The agent installed in the distribution runs there, with its own sign-in. The agents that run as a chat on Windows run there as a chat too, or in a terminal; the others run in a terminal. Its sessions can go on while Oyakata restarts to update.

This is in beta: in WSL it was checked with programs that stand in for the agents and once with a real OpenCode, not yet with a real Claude Code or Codex signed in there.

It needs a WSL 2 distribution whose first setup is done. [Working on another machine](another-machine.md) says how to choose the folder, what Oyakata puts there and what does not work yet.

### A WSL shell in a terminal session

If a WSL distribution is installed, choose **WSL** under **Settings → Agents → Shell preset**, then start a session with **Shell** as its agent. The session opens a terminal in the distribution, and you can start an agent such as `claude` or `codex` in it by hand.

This is a plain terminal. Oyakata does not see inside the distribution, so:

- The session's status (working, waiting, needs approval) is not read from the agent. Hooks cannot reach Oyakata from inside a WSL 2 distribution that uses the default NAT networking, because the app listens on `127.0.0.1` on Windows only.
- The `oyakata` command is not available inside the distribution, so that agent cannot list, message or read the other sessions.
- The chat view, conversation history, usage and sign-in checks read files under your Windows home folder. An agent in WSL keeps its own sign-in, settings and conversations inside the distribution, so none of these show up.
- The session's own folder is one on a Windows drive. Inside WSL it is available as `/mnt/c/...`, which is slower than the distribution's own disk for large repositories.

### The Linux build, inside WSL

The Linux build of Oyakata can be run from source inside WSL 2 with WSLg (the Linux window support that comes with WSL on current Windows 11). The app, its agents and your repository all live inside the distribution, so hooks, the `oyakata` command, chat and history work as they do on Linux. Keep the repository on the distribution's own disk (for example `~/code/project`), not under `/mnt/c`.

Building it needs the usual tools (`make`, `g++`, `python3`) for the native parts, and the libraries Electron needs on Linux (for example GTK 3, NSS and ALSA; on Ubuntu, install what `pnpm dev` reports missing).

```bash
# inside the WSL distribution (Node.js 22.15 or later and pnpm 10)
git clone https://github.com/harady/oyakata.git
cd oyakata
pnpm install
pnpm dev
```

[What differs from Windows](install-and-update.md#what-differs-from-windows) lists what the Linux build does otherwise. Its settings and sessions are separate from the Windows app's.

## Choosing

| You want | Use |
| --- | --- |
| Agents on Windows, with status and the `oyakata` command | The Windows app with Windows (or Git Bash) shells |
| An agent that works in a folder inside WSL, next to your other sessions | A session in a folder inside WSL |
| A Linux shell next to your sessions, for commands you run by hand | A WSL terminal session |
| Everything, agents included, to run in Linux | The Linux build under WSLg, with the repository inside the distribution |

## Not supported yet

For a session in a folder inside WSL, [What does not work there yet](another-machine.md#what-does-not-work-there-yet) lists what is missing, such as schedules. If you need one, open an issue and say which distribution and agent you use.
