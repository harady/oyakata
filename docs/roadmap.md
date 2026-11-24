# Roadmap

What is done and what comes next. See [requirements.md](requirements.md) for the numbered requirements referenced below.

## Done (v0.0.1 foundation)

- Monorepo: `apps/desktop` (Electron) and `packages/core` (pure model, unit tested).
- Sessions run their vendor CLI in a chosen folder through the user's shell (node-pty).
- Grid presets (1×1 to 4×2), focus a pane, show any session in it (req 1, 3).
- Workbenches: add, rename (double-click), remove, switch. Switching moves terminals between panes without stopping them (req 5).
- State is saved to the user data folder and restored on launch (sessions restart fresh; resume is not wired yet).

## Next, in order

1. **Status from Claude Code hooks** (req 6). Register `Notification` and `Stop` hooks for sessions started by the app and report "needs approval" and "done, waiting for you" to the UI. Show the state on the tab header, the message area and per workbench.
2. **Resume after restart.** Store the vendor session ID and start with `claude --resume <id>` / `codex resume <id>` instead of a fresh session.
3. **Free layout** (req 3, 8). Replace grid presets with resizable splits; drag a session from the sidebar onto a pane edge. Follow the behavior of existing vendor desktop apps.
4. **Vendor launch options** (req 11). Model and effort per session, signed-out detection, a configurable command per vendor (the Antigravity command name needs to be confirmed).
5. **Settings screen** (req 10). Short, grouped, no JSON editing.
6. **Chat view** (req 4), starting with Claude via `--output-format stream-json`, then Codex via `codex app-server`.
7. **Usage panel** (req 9). Claude through the status line `rate_limits`, Codex through `account/rateLimits/read`.
8. **Handoff between vendors** (req 7).
9. Packaging and auto-update.

## Known issues

- On Windows, quitting the app prints `AttachConsole failed` from node-pty's console-list helper. The UI is not affected; check that child processes are cleaned up before packaging.
- The Electron binary may not download on the first `pnpm install`. See the README for the one-line fix.
