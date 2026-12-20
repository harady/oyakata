# Roadmap

What comes next, and what does not work well yet. Everything Oyakata does today is in [Features](features.md); every change, version by version, is in the [changelog](../CHANGELOG.md). The numbered requirements are in [requirements.md](requirements.md).

## Next

1. **Code signing for the Windows installer.** It is not signed yet, so Windows SmartScreen asks the first time you run it (see [Install and update](install-and-update.md)). When we start signing it, the [code signing policy](code-signing-policy.md) will apply. The macOS app is already signed and notarized.
2. **Agents inside WSL.** Starting an agent in a chosen WSL distribution, with its status, chat and `oyakata` command working, is not built. [Using Oyakata with WSL](wsl.md) says what works today.

## Known issues

By system first, then by agent. If you hit one that is not here, see [Troubleshooting](troubleshooting.md) and [Contributing](../CONTRIBUTING.md) for how to report it.

### Windows

- A launch command that is a path with spaces needs PowerShell's call operator, for example `& 'C:\Tools\my agent\claude.exe'`.
- The sign-in check starts your shell with its profile, as sessions do, so a slow profile makes it slow. It gives up after 20 seconds.
- Claude Code's model, effort, fast mode and context chips come from its status line, which needs a POSIX shell (Git Bash, which Claude Code needs too). Without one, the chips show what the session started with.

### Windows with WSL

- An agent started inside a WSL distribution shows no status, and cannot use the `oyakata` command. Its chat, history, usage and sign-in are not read. See [Using Oyakata with WSL](wsl.md).

### Linux

- The Linux build is experimental.
- The AppImage starts Oyakata without Chromium's sandbox on systems that restrict it. The .deb and .rpm do not have this limit. See [Install and update](install-and-update.md).

### Claude Code

- In the chat view of a session running in a terminal, an answer appears block by block as Claude Code saves it, not word by word.
- A new session gets its conversation ID with its first message, so its chat fills in from then on.
- A menu that a command opens in the agent's own terminal is answered in the terminal.
- A prompt declined in the terminal with the arrow keys and Enter (not Escape) sends no hook, so the question can stay in the chat until the agent moves on.
- If Claude Code is quit with `/exit`, the status becomes Exited while the shell in that pane stays open. Restart resumes the conversation.

### Codex

- Codex prints a startup note that its `-c` options make it run without its shared background server. The session works as usual.
- Without hooks, a new conversation started inside Codex (for example `/new`) is not followed, and two sessions started in the same folder within a few seconds could have their IDs swapped. With hooks, the ID comes from the hooks.
- The activity estimate (used where there are no hooks) cannot tell "done" from "asking for approval": both show Done.
- Codex may show its own update prompt when it starts. Oyakata does not answer it.

### Any agent

- Status only covers sessions the app started. Running `claude` or `codex` by hand inside a Shell session reports nothing.
- "Done" is not cleared when you look at the session, only its unread mark. It stays until the next prompt.
- If a stored conversation was deleted on the vendor side, resuming it fails in the terminal. Use **New conversation**.
