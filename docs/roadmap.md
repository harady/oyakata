# Roadmap

What is done and what comes next. See [requirements.md](requirements.md) for the numbered requirements referenced below.

## Done (v0.0.1 foundation)

- Monorepo: `apps/desktop` (Electron) and `packages/core` (pure model, unit tested).
- Sessions run their vendor CLI in a chosen folder through the user's shell (node-pty).
- Grid presets (1×1 to 4×2), focus a pane, show any session in it (req 1, 3).
- Workbenches: add, rename (double-click), remove, switch. Switching moves terminals between panes without stopping them (req 5).
- State is saved to the user data folder and restored on launch.

## Done (status from Claude Code hooks, req 6)

- Claude Code sessions started by the app get a per-session settings file, passed with `claude --settings <file>`. It only adds HTTP hooks (`UserPromptSubmit`, `PreToolUse`, `PostToolUse`, `PermissionRequest`, `Notification`, `Stop`, `StopFailure`, `SessionEnd`) that post to a local endpoint on 127.0.0.1 with a random port and a secret path. The user's own settings files are never modified. The files are deleted when the session or the app ends, and on the next launch.
- Status model in `packages/core` (`nextStatus`): Not started, Running, Working, Needs approval, Done / waiting for you, Exited. Pressing Escape or Ctrl+C in the terminal moves Working or Needs approval back to waiting, because Claude Code sends no hook when a prompt is declined or a turn is interrupted.
- The status is shown in words, color and a symbol on the pane header and the sidebar, and each workbench chip shows how many of its sessions need approval (`! n`) or are waiting (`✓ n`).

## Done (resume after restart)

- Each session stores its vendor's conversation ID and resumes it on the next launch:
  - Claude Code: the ID comes from the status hooks, once a prompt has been sent (Claude Code writes nothing to resume before that). After `/clear` the new ID replaces the old one. Next launch: `claude --resume <id>`.
  - Codex: Codex cannot be given an ID up front, so the app looks in `$CODEX_HOME/sessions` (default `~/.codex/sessions`) for the session file that the launch created in the same folder. Next launch: `codex resume <id>`.
  - Grok Build: the app assigns the ID with `grok --session-id <uuid>` and resumes with `grok --resume <uuid>`. Not yet checked against a signed-in Grok Build.
- IDs must look like a UUID before they are put on a command line; anything else is dropped when the state is loaded.
- The pane header has **New conversation**, which forgets the stored ID and starts the vendor CLI fresh in the same folder. Use it if a resume fails.

## Done (status for other vendors, req 6)

- Codex: status from Codex's own hooks (`UserPromptSubmit`, `PreToolUse`, `PermissionRequest`, `PostToolUse`, `Stop`, `Interrupt`). Codex runs only command hooks, in the shell it uses for its own commands, so each session gets a relay script without arguments (`codex-hook.cmd` with `curl.exe` on Windows, `codex-hook.sh` with `curl` elsewhere) that posts the hook's JSON to the app's local endpoint. The hooks are passed as `-c hooks.<Event>=...`. Codex skips hooks it has not been told to trust, and it reads trust (`hooks.state.<key>.trusted_hash`) from `-c` too, so the app passes the hash of its own hooks for that launch. The hash is SHA-256 over the hook's normalized definition as sorted JSON, checked against hashes Codex 0.172 recorded. No file under `~/.codex` is written.
- Codex hooks also carry the conversation ID, so the stored ID should now follow a new conversation started inside Codex from its next prompt on (not yet checked with `/new` in a real run). The session-file search remains as a fallback and stops once a hook names the conversation.
- Grok Build and Antigravity: status estimated from terminal activity. Pressing Enter in the terminal means **Working**; no output for 4 seconds afterwards means **Quiet, may be waiting for you**. Codex falls back to the same estimate when its hooks cannot be set up.
- Workbench chips count Quiet sessions with the waiting ones.
- `OYAKATA_STATUS_SOURCE=activity` skips hooks and uses the estimate for every agent vendor, for testing.

## Next, in order

1. **Free layout** (req 3, 8). Replace grid presets with resizable splits; drag a session from the sidebar onto a pane edge. Follow the behavior of existing vendor desktop apps.
2. **Vendor launch options** (req 11). Model and effort per session, signed-out detection, a configurable command per vendor (the Antigravity command name needs to be confirmed).
3. **Settings screen** (req 10). Short, grouped, no JSON editing.
4. **Chat view** (req 4), starting with Claude via `--output-format stream-json`, then Codex via `codex app-server`.
5. **Usage panel** (req 9). Claude through the status line `rate_limits`, Codex through `account/rateLimits/read`.
6. **Handoff between vendors** (req 7).
7. Packaging and auto-update.
8. **Grok Build hooks** (req 6). Grok Build supports HTTP hooks, but only from files: `~/.grok/hooks/*.json`, `~/.grok/config.toml` or the project. Its `GROK_CONFIG` overlay drops hooks. Real status for Grok needs a user-approved, one-time hook file that does nothing outside Oyakata.

## Known issues

- Status only covers sessions started by the app. Running `claude` or `codex` by hand inside a Shell session reports nothing.
- Codex: `-c` options make Codex run without its shared background server, and it shows a startup warning saying so (`f2` in Codex lists it). The session works as usual.
- Codex: the Needs approval status comes from the `PermissionRequest` hook, which has not been seen in a real run yet, because the test setup's Codex permissions never asked for approval. Working, Done and Interrupt were checked.
- Codex hooks need `curl` (built into Windows 10 and later, macOS and most Linux distributions) and the `hooks` feature, which is on by default. If the app's data folder path contains a space or a quote, Codex falls back to the activity estimate.
- The activity estimate cannot tell "done" from "asking for approval": both are Quiet. A TUI that keeps redrawing while idle would stay Working.
- "Waiting" is not cleared when you look at the session; it stays until the next prompt. There is no message box yet, so the status is not shown there.
- If Claude Code is quit with `/exit`, the status becomes Exited while the shell in that pane stays open. Restart resumes the conversation.
- If the app is started from a terminal that is itself inside a Claude Code session, child sessions inherit its environment (for example `CLAUDE_CODE_CHILD_SESSION`) and Claude Code turns transcript saving off. Starting the app normally is not affected.
- Codex without hooks: the conversation ID is found only for the first conversation of a launch, so a new conversation started inside Codex (for example `/new`) is not followed, and two Codex sessions started in the same folder within a few seconds could have their IDs swapped. With hooks, the ID comes from the hooks instead.
- Codex may show its own update prompt when it starts. Oyakata does not answer it; whatever you choose there is up to Codex.
- If a stored conversation was deleted on the vendor side, the resume fails in the terminal. Use New conversation.
- On Windows, quitting the app prints `AttachConsole failed` from node-pty's console-list helper. The UI is not affected; check that child processes are cleaned up before packaging.
- The Electron binary may not download on the first `pnpm install`. See the README for the one-line fix.
