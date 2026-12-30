# Roadmap

What comes next, and what does not work well yet. Everything Oyakata does today is in [Features](features.md); every change, version by version, is in the [changelog](../CHANGELOG.md). The numbered requirements are in [requirements.md](requirements.md).

## Next

- **Code signing for the Windows installer.** It is not signed yet, so Windows SmartScreen asks the first time you run it (see [Install and update](install-and-update.md)). When we start signing it, the [code signing policy](code-signing-policy.md) will apply. The macOS app is already signed and notarized.

## Known issues

By system first, then by agent. If you hit one that is not here, see [Troubleshooting](troubleshooting.md) and [Contributing](../CONTRIBUTING.md) for how to report it.

### Windows

- Now and then the app's window opens empty. From 0.5.3 it opens again by itself within seconds. In an earlier version, or if it stays empty, close it with **×**, wait at least ten minutes, and open it from the Oyakata icon in the notification area (bottom right). If that does not help, or you cannot wait, right-click the icon, choose **Quit completely** and start Oyakata again; this stops the agents that are running.
- In a terminal session that starts PowerShell, a launch command that is a path with spaces needs PowerShell's call operator, for example `& 'C:\Tools\my agent\claude.exe'`. A chat starts the program directly: keep the path in double quotes and leave out the call operator.
- The sign-in check runs through `cmd.exe` and gives up after 20 seconds.
- In a terminal session, Claude Code's model, effort, fast mode and context chips come from its status line, which needs a POSIX shell (Git Bash, which Claude Code needs too). Without one, the chips show what the session started with. A chat gets the model and the context from the agent's own events; effort and fast mode are what it started with.

### WSL and other machines

- A session can run in a folder inside a WSL distribution, or on a computer over SSH (beta). Most of the `oyakata` command and status from hooks in a terminal for agents other than Claude Code and Codex are not there yet. See [Working on another machine](another-machine.md#what-does-not-work-there-yet); if you need one of these, open an issue.

### Linux

- Closing the last window leaves the agents running, but not the app: scheduled tasks, bots, notifications and the phone wait until it starts again (on Windows and macOS it stays in the tray).
- The AppImage starts Oyakata without Chromium's sandbox on systems that restrict it. The .deb and .rpm do not have this limit. See [Install and update](install-and-update.md).

### Claude Code

- In the chat view of a session running in a terminal, an answer appears block by block as Claude Code saves it, not word by word.
- A new terminal session gets its conversation ID with its first message, so its chat fills in from then on.
- A menu that a command opens in the agent's own terminal is answered in the terminal.
- A prompt declined in the terminal with the arrow keys and Enter (not Escape) sends no hook, so the question can stay in the chat until the agent moves on.
- If Claude Code is quit with `/exit` in a terminal session, the status becomes Exited while the shell in that pane stays open. Restart resumes the conversation.

### Codex

- In a terminal session, Codex prints a startup note that its `-c` options make it run without its shared background server. The session works as usual.
- A terminal session falls back to the activity estimate if the app's data folder path has a quote (a space is fine).
- The hooks deliver their events with `curl` (Windows 10 and later, macOS and most Linux systems have it). Without it the events are not delivered, and the status is not estimated either.
- The activity estimate cannot tell "done" from "asking for approval": both show Done.
- In a terminal session, its chips catch up at the end of each turn, when the conversation file has the turn's settings.
- Without hooks, a new conversation started inside Codex (for example `/new`) is not followed, and two terminal sessions started in the same folder within a few seconds could have their IDs swapped.
- Codex may show its own update prompt when it starts. Oyakata does not answer it.

### Any agent

- Status only covers sessions the app started. Running `claude` or `codex` by hand inside a Shell session reports nothing.
- "Done" is not cleared when you look at the session, only its unread mark. It stays until the next prompt.
- If an agent other than Claude Code or Codex has deleted a stored conversation, resuming it fails in the terminal. Use **New conversation in this session**.
