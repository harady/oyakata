# Requirements

Guiding principle: **don't invent new interaction patterns.** Start from interactions people already know well, and add only what is missing.

| # | Requirement | Details | Planned for |
|---|---|---|---|
| 1 | The session is the unit | Each session has its own working folder. A worktree is one property of a session. Tabs can be arranged regardless of project or worktree. | v0.1 |
| 2 | One vendor per tab | Claude Code, Codex, Grok Build and Antigravity run as their official CLIs, one per tab. | v0.1 |
| 3 | Free layout | Split anywhere, resize freely, for example a 4×2 grid of eight sessions. | v0.1 |
| 4 | Chat view | Tables and images render properly. Switchable with the terminal view. | v0.2 |
| 5 | Workbenches | Save a named set of tabs and its layout per kind of work, and switch in one click. Switching never stops a session. A session may belong to several workbenches. | v0.1 |
| 6 | Status at a glance | Distinguish "working", "needs approval" and "done, waiting for you". Show it in the sidebar, on the tab header, in the message box, and as a count per workbench. Never rely on color alone. | v0.1 |
| 7 | Every vendor equal | No vendor gets fewer features. Later: hand a conversation, with its context, to another vendor's agent in one step. | Equal: v0.1. Handoff: v0.3 |
| 8 | Familiar tab behavior | Tabs behave the way people already expect. No novel behavior. | v0.1 |
| 9 | Usage on one screen | Subscription usage and remaining quota for every vendor in one place, where the vendor offers a way to read it. | v0.2 |
| 10 | Simple menus and settings | A short, grouped settings screen. No long lists of options and no hand-edited JSON. | v0.1 |
| 11 | Vendor support at least on par with the best open-source ADEs | Whatever the best-known open-source ADEs support per vendor is the floor: chat view, model and effort selection, resume, signed-out detection, approval prompts. The bar rises as they improve. Deep support for the four vendors above first; other CLIs (Gemini, Cursor, OpenCode, ...) run in the terminal view and should be easy to add. | Launch: v0.1. Depth: v0.2 |
| 12 | Always able to go back to the vendor's app | Oyakata never moves, copies or rewrites a vendor's conversations or settings, and keeps only its layout and session IDs. Any conversation can be continued in the vendor's own app at any time. Closing or removing Oyakata leaves the vendor apps working as before. | v0.1 (already holds) |

## Design notes

- **Separate ownership from view.** A session owns its process, folder, vendor session ID and status. A workbench only owns a name, a list of session IDs and a layout tree. Switching workbenches re-arranges views. It never restarts processes.
- **Resume.** After an app restart, sessions resume from the vendor's session ID, for example `claude --resume <id>` or `codex resume <id>`.
- **Status detection.** Claude Code exposes official hooks: `Notification` fires when it needs permission or input, and `Stop` fires when it finishes a response. Equivalent mechanisms for other vendors are still to be investigated, with output heuristics as a fallback.
- **Usage.**
  - Claude Code passes `rate_limits` (5-hour and 7-day usage percentage plus reset time) to the status line script, for Pro, Max and Ultra subscribers.
  - Codex exposes `account/rateLimits/read` and `account/rateLimits/updated` through `codex app-server`.
  - Grok Build: its own billing endpoint (`https://cli-chat-proxy.grok.com/v1/billing`), which Grok Build itself asks for what it shows of its use. It is asked with the token Grok Build saved when the user signed in (`~/.grok/auth.json`, or under `GROK_HOME`). The token is sent only there, read again for each reading, and never stored, logged or shown, errors included.
  - Antigravity: its CLI's print-mode `/usage`, for signed-in users on CLI 1.1.11 or newer. Only a foreground workbench can request the read. The CLI uses its own sign-in.
- **Claude and the Agent SDK.** Claude Code runs in one of two ways, both using the unmodified `claude` the user installed, signed in with the user's own account. Oyakata never handles the sign-in, never reads or passes its tokens, and never asks for an API key.
  - In a terminal: the interactive `claude`. The chat view reads the conversation file it writes and sends messages to its terminal.
  - Chat only: `claude -p` in its stream-json mode, the way the Agent SDK drives it. Claude Code still writes the same conversation file and runs the same hooks, so the chat view and the status work as for a terminal session. The stream adds the reply as it is written, the questions the user has to answer, and the end of each turn.
  - The terminal way stays, as a fallback should the vendor's terms for the stream mode change. Re-check the terms (and the Agent SDK's branding guidelines: the product keeps its own name and look, and does not present itself as Claude Code) before changing how Claude Code is run.

## Planned structure

A single repository, split by responsibility, with one package per vendor.

```
apps/
  desktop/            Electron app (main, preload, renderer)
packages/
  core/               sessions, workbenches, layout, status model
  provider-claude/    Claude Code: launch, hooks, resume, usage
  provider-codex/     Codex: launch, app-server, resume, usage
  provider-grok/      Grok Build
  provider-antigravity/
```

## Stack

- Electron, React and TypeScript.
- xterm.js and node-pty for terminals.
- An existing docking or split-layout component for panes.
- pnpm workspaces.
