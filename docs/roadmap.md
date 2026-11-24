# Roadmap

What is done and what comes next. See [requirements.md](requirements.md) for the numbered requirements referenced below.

## Done (v0.0.1 foundation)

- Monorepo: `apps/desktop` (Electron) and `packages/core` (pure model, unit tested).
- Sessions run their vendor CLI in a chosen folder through the user's shell (node-pty).
- Grid presets (1×1 to 4×2), focus a pane, show any session in it (req 1, 3).
- Workbenches: add, rename (double-click), remove, switch. Switching moves terminals between panes without stopping them (req 5).
- State is saved to the user data folder and restored on launch (sessions restart fresh; resume is not wired yet).

## Done (status from Claude Code hooks, req 6)

- Claude Code sessions started by the app get a per-session settings file, passed with `claude --settings <file>`. It only adds HTTP hooks (`UserPromptSubmit`, `PreToolUse`, `PostToolUse`, `PermissionRequest`, `Notification`, `Stop`, `StopFailure`, `SessionEnd`) that post to a local endpoint on 127.0.0.1 with a random port and a secret path. The user's own settings files are never modified. The files are deleted when the session or the app ends, and on the next launch.
- Status model in `packages/core` (`nextStatus`): Not started, Running, Working, Needs approval, Done / waiting for you, Exited. Pressing Escape or Ctrl+C in the terminal moves Working or Needs approval back to waiting, because Claude Code sends no hook when a prompt is declined or a turn is interrupted.
- The status is shown in words, color and a symbol on the pane header and the sidebar, and each workbench chip shows how many of its sessions need approval (`! n`) or are waiting (`✓ n`).

## Next, in order

1. **Resume after restart.** Store the vendor session ID and start with `claude --resume <id>` / `codex resume <id>` instead of a fresh session. Hook events already carry Claude's `session_id` to the renderer; it is not stored yet.
2. **Status for other vendors** (req 6, 7). Find the equivalent of hooks for Codex, Grok Build and Antigravity, with output heuristics as a fallback. Until then they show only Running and Exited.
3. **Free layout** (req 3, 8). Replace grid presets with resizable splits; drag a session from the sidebar onto a pane edge. Follow the behavior of existing vendor desktop apps.
4. **Vendor launch options** (req 11). Model and effort per session, signed-out detection, a configurable command per vendor (the Antigravity command name needs to be confirmed).
5. **Settings screen** (req 10). Short, grouped, no JSON editing.
6. **Chat view** (req 4), starting with Claude via `--output-format stream-json`, then Codex via `codex app-server`.
7. **Usage panel** (req 9). Claude through the status line `rate_limits`, Codex through `account/rateLimits/read`.
8. **Handoff between vendors** (req 7).
9. Packaging and auto-update.

## Known issues

- Status only covers Claude Code sessions started by the app. Running `claude` by hand inside a Shell session reports nothing.
- "Waiting" is not cleared when you look at the session; it stays until the next prompt. There is no message box yet, so the status is not shown there.
- If Claude Code is quit with `/exit`, the status becomes Exited while the shell in that pane stays open. Restart starts a fresh session.
- If the app is started from a terminal that is itself inside a Claude Code session, child sessions inherit its environment (for example `CLAUDE_CODE_CHILD_SESSION`) and Claude Code turns transcript saving off. Starting the app normally is not affected.
- On Windows, quitting the app prints `AttachConsole failed` from node-pty's console-list helper. The UI is not affected; check that child processes are cleaned up before packaging.
- The Electron binary may not download on the first `pnpm install`. See the README for the one-line fix.
