# Requirements

Guiding principle: **don't invent new interaction patterns.** Start from interactions people already know well, and add only what is missing.

| # | Requirement | Details |
|---|---|---|
| 1 | The session is the unit | Each session has its own working folder. A worktree is one property of a session. Tabs can be arranged regardless of project or worktree. |
| 2 | One vendor per tab | Claude Code, Codex, Grok Build and Antigravity run as their official CLIs, one per tab. |
| 3 | Free layout | Split anywhere, resize freely, for example a 4×2 grid of eight sessions. |
| 4 | Chat view | Tables and images render properly. Switchable with the terminal view. |
| 5 | Workbenches | Save a named set of tabs and its layout per kind of work, and switch in one click. Switching never stops a session. A session may belong to several workbenches. |
| 6 | Status at a glance | Distinguish "working", "needs approval" and "done, waiting for you". Show it in the sidebar, on the tab header, in the message box, and as a count per workbench. Never rely on color alone. |
| 7 | Every vendor equal | No vendor gets fewer features. Hand a conversation, with its context, to another vendor's agent in one step. |
| 8 | Familiar tab behavior | Tabs behave the way people already expect. No novel behavior. |
| 9 | Usage on one screen | Subscription usage and remaining quota for every vendor in one place, where the vendor offers a way to read it. |
| 10 | Simple menus and settings | A short, grouped settings screen. No long lists of options and no hand-edited JSON. |
| 11 | Deep support for each of the four vendors | Claude Code, Codex, Grok Build and Antigravity each get a chat view, model and effort selection, resume, signed-out detection and approval prompts. OpenCode and GitHub Copilot CLI support chat over ACP. Other CLIs (Gemini, Cursor, ...) run in the terminal view and should be easy to add. |
| 12 | Always able to go back to the vendor's app | Oyakata never moves, copies or rewrites a vendor's conversations or settings, and keeps only its layout and session IDs. Any conversation can be continued in the vendor's own app at any time. Closing or removing Oyakata leaves the vendor apps working as before. |

## Design notes

- **Separate ownership from view.** A session owns its process, folder, vendor session ID and status. A workbench only owns a name, a list of session IDs and a layout tree. Switching workbenches re-arranges views. It never restarts processes.
- **Resume.** After an app restart, sessions resume from the vendor's session ID, for example `claude --resume <id>` or `codex resume <id>`.
- **Status detection.** Claude Code and Codex report through their own hooks, given to each session on its command line. Grok Build's status is read from the record it keeps of a conversation. Where an agent reports nothing, the status is estimated from its terminal output. See [How agents are run](how-agents-run.md).
- **Usage.**
  - Claude Code passes `rate_limits` (5-hour and 7-day usage percentage plus reset time) to the status line script, for Pro, Max and Ultra subscribers.
  - Codex exposes `account/rateLimits/read` and `account/rateLimits/updated` through `codex app-server`.
  - Grok Build: its own billing endpoint (`https://cli-chat-proxy.grok.com/v1/billing`), which Grok Build itself asks for what it shows of its use. It is asked with the token Grok Build saved when the user signed in (`~/.grok/auth.json`, or under `GROK_HOME`). The token is sent only there, read again for each reading, and never stored, logged or shown, errors included.
  - Antigravity: `/usage`, asked of a chat of it that is open and at rest when its CLI offers the command there (1.5.31 does), with nothing of it shown in the chat; otherwise its CLI's print-mode `/usage`, for signed-in users on CLI 1.1.11 or newer. Neither calls a model. Only a foreground workbench can request the read. The CLI uses its own sign-in.
  - GitHub Copilot: `copilot --headless --stdio`, started for a moment and asked `account.getQuota`, for the month's allowance. No conversation is made and no model is called. The CLI uses its own sign-in, whose token Oyakata does not read. Only a foreground workbench can request the read, and only once a session of it was used on this computer in the last 31 days, or an active bot needs it for its wake limit.
- **Oldest versions.** Claude Code 2.1.81 and Codex 0.156.1. Older Claude Code does not take the hooks each session is given (HTTP hooks, `StopFailure`, `PostCompact`), and Codex before 0.126.0 has no `update` command. Checked on Windows by naming versions to the workflow `agent-versions.yml`.
- **Claude and the Agent SDK.** Claude Code runs in one of two ways, both using the unmodified `claude` the user installed, signed in with the user's own account. Oyakata never handles the sign-in, never reads or passes its tokens, and never asks for an API key.
  - In a terminal: the interactive `claude`. The chat view reads the conversation file it writes and sends messages to its terminal.
  - Chat only: `claude -p` in its stream-json mode, the way the Agent SDK drives it. Claude Code still writes the same conversation file and runs the same hooks, so the chat view and the status work as for a terminal session. The stream adds the reply as it is written, the questions the user has to answer, and the end of each turn.
  - The terminal way stays, as a fallback should the vendor's terms for the stream mode change. Re-check the terms (and the Agent SDK's branding guidelines: the product keeps its own name and look, and does not present itself as Claude Code) before changing how Claude Code is run.

## Structure

A single repository, split by responsibility.

```
apps/
  desktop/            Electron app (main, preload, renderer)
packages/
  core/               sessions, workbenches, layout, status model
```

## Stack

- Electron, React and TypeScript.
- xterm.js and node-pty for terminals.
- pnpm workspaces.

## Platforms

- Windows.
- Linux: a .deb, an .rpm and an AppImage for x86_64; a .deb and an .rpm for Arm (aarch64).
- macOS 13 or later: a disk image each for Apple silicon and Intel.
