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
- Grok Build: a hook file installed once in `$GROK_HOME/hooks` (default `~/.grok/hooks`), because Grok reads hooks only from files and its `GROK_CONFIG` overlay drops them. The hooks start a relay script directly (`args: []`, no shell) for `UserPromptSubmit`, `PreToolUse`, `PostToolUse`, `PostToolUseFailure`, `Stop`, `StopFailure`, `StopCancelled` and the `permission_prompt` and `idle_prompt` notifications. The relay reads the endpoint from `oyakata-endpoint.txt`, which the app writes while it runs and deletes on quit, so outside Oyakata it does nothing. Grok can run hooks in one shared background process for all sessions, so the endpoint names no session and events are matched by Grok's `sessionId`, which the app assigns with `--session-id`. Events for Grok sessions the app does not know are dropped. Checked with `grok inspect` (all nine hooks load, no load errors) and with the relay fed sample events; not yet with a signed-in Grok.
- Antigravity: status estimated from terminal activity. Pressing Enter in the terminal means **Working**; no output for 4 seconds afterwards means **Quiet, may be waiting for you**. Codex falls back to the same estimate when its hooks cannot be set up, and Grok Build uses it until its first hook arrives.
- Workbench chips count Quiet sessions with the waiting ones.
- `OYAKATA_STATUS_SOURCE=activity` skips hooks and uses the estimate for every agent vendor, for testing.

## Done (install, updates and a separate development build)

- `pnpm dist` builds a Windows installer (`apps/desktop/dist/Oyakata-Setup-<version>.exe`, electron-builder, NSIS). It installs for the current user only, so neither the install nor later updates ask for administrator rights.
- Installed copies check GitHub Releases at launch and every four hours (electron-updater), download a newer version in the background and show **Update x.y.z ready · Restart** in the top bar. The app never restarts on its own: the update is installed when you quit, or when you press the button. Sessions resume after the restart.
- The installer is not code-signed yet. Windows SmartScreen asks once when you open the installer you downloaded with a browser. Updates are downloaded by the app itself, so they carry no "downloaded from the internet" mark and are not stopped by SmartScreen (checked: the downloaded update has no `Zone.Identifier`).
- `.github/workflows/release.yml` builds and publishes a release when a `v*` tag matching the app version is pushed.
- A development build (`pnpm dev`) runs as **Oyakata Dev**, with its own data folder (`%APPDATA%\Oyakata Dev`), its own window title and a **Dev** mark in the top bar, so it can run beside an installed Oyakata without touching its state. Only one Oyakata runs per data folder; a second launch focuses the first.
- Grok Build: each running Oyakata writes its own endpoint file (`oyakata-endpoint-<tag>.txt`, the tag differs per data folder), and the relay posts each event to all of them. Each app drops events for Grok sessions it did not start, so an installed copy and a development build no longer take the relay away from each other.
- Checked on Windows 11: installed 0.0.2, found 0.0.3 on a local update server (`OYAKATA_UPDATE_URL`), showed the update button, and was 0.0.3 after quitting. A development build ran beside the installed copy with separate data. A second launch of the installed copy exited and left one window. The relay posted one event to two endpoints.

## Done (free layout, req 3 and 8)

- A workbench's view is a tree of splits with panes at the leaves (`packages/core/src/layout.ts`, unit tested). Splits run side by side or stacked and keep one size per child.
- Drag the border between two panes to resize them. Each pane keeps at least 8% of its split.
- Each pane header has **Split right**, **Split down** and **Close pane**. Closing a pane never stops its session; the session stays in the sidebar. Closing gives the pane's share to the rest and removes splits left with one child.
- Drag a session from the sidebar, or a pane by its header, onto a pane. The middle shows it there (two panes swap sessions); an edge (the outer quarter) opens a new pane on that side, and a pane dragged out of its place is closed. While dragging, the target half is highlighted.
- A new session fills the first empty pane, or opens beside the largest pane.
- Versions up to 0.0.16 had grid buttons in the top bar (**Arrange** 1×1 … 4×2) that re-arranged the sessions shown as an even grid. They were removed in 0.0.17: splitting and dragging cover the same need, and the apps Oyakata follows have no such buttons.
- State saved by earlier versions (fixed grids) is converted on load. A layout that cannot be read is replaced by an empty two-pane layout; the sessions are kept.
- `pnpm e2e` drives a build with Playwright, off screen (`OYAKATA_HIDDEN=1`), and checks: an old 2×2 grid was converted, a border drag moves it by the dragged distance, Split down, a sidebar drop on the right edge, a header drop in the middle (swap) and closing two empty panes give the expected trees, every pane keeps its terminal, the window never takes focus, and the layout comes back after a restart.

## Done (vendor launch options, req 11)

- The new session form has **Model** and **Effort** for each agent vendor (`packages/core/src/launch.ts`, unit tested). Both start on **Default**, which passes nothing, so the vendor's own configuration decides, as when the CLI is started by hand. The choice is stored with the session, shown on its pane header (for example `opus · high`) and passed again on every start, resumes included. Change the model inside a running agent with its own `/model`.
  - Claude Code: `--model`, `--effort` (low, medium, high, xhigh, max). Models offered: the aliases `fable`, `opus`, `sonnet`, `haiku`, which always mean the latest of each. (Later named by the model each points to; see "defaults and aliases by name".)
  - Codex: `-m`, `-c model_reasoning_effort=<level>`. Models and each model's effort levels come from the list Codex keeps for its own picker (`$CODEX_HOME/models_cache.json`).
  - Grok Build: `-m`, `--reasoning-effort`. Models and levels from `$GROK_HOME/models_cache.json`.
  - Antigravity: `--model`, `--effort`, taken from its documentation; not yet run against a real `agy`.
  - Any other model ID can be typed. Values must be plain IDs (letters, digits and `. _ - : / @ [ ]`) and are quoted for the shell; anything else is dropped, also when state is loaded.
  - Claude Code 2.1, Codex 0.172 and Grok 1.0 were checked to accept these flags.
- Signed-out detection: the form shows, for the chosen agent, whether its CLI was found and is signed in, from read-only commands run in the same shell as the sessions: `claude auth status`, `codex login status` and `grok models` (which starts with "You are logged in with ..."). Antigravity has no such command, so only whether `agy` is found is checked. Anything unexpected is shown as "could not be checked", never as signed out. Results are kept until **Check again**.
- **Settings** (top bar) has a first group, **Agents**: the command each vendor starts with, as typed in a terminal (empty means the default: `claude`, `codex`, `grok`, `agy`), with the same signed-in line. The Antigravity CLI is `agy` per its documentation; another program can also be called `agy` (the Antigravity editor's launcher), which is one reason the command can be changed.
- `pnpm e2e` also runs `e2e/launch.e2e.mjs`: the four agents are listed in Settings with their sign-in lines, a missing command is reported as not found and saved, Escape closes Settings, Claude Code offers its aliases, and a session started with `opus` and `high` shows `opus · high` and starts with `--model opus --effort high` (read back from a command that only prints its arguments, so no agent runs).

## Done (session options at the bottom right of each pane)

- Each agent pane has a chip at its bottom right, naming the session's model, effort and permission mode (for example `opus · high · Accept edits`, or `Default` when all are left to the vendor). The model and effort moved there from the pane header. The chat view's message box will later sit right above it.
- Clicking the chip opens a menu above it with **Model**, **Effort** and **Permissions**. **Apply and restart** stores the change with the session and restarts the agent, which resumes its conversation when one is known. If the session is not running, the button is **Save** and the change is used at its next start. The menu says when a restart would stop a turn in progress. Escape or a click outside closes it without changes.
- Permission modes (`packages/core/src/launch.ts`, unit tested), also offered in the new session form:
  - Claude Code: `--permission-mode` with `manual` (Ask permissions), `acceptEdits`, `plan`, `auto`, `bypassPermissions`. Claude Code 2.1 calls its asking mode `manual`; it refuses any other value.
  - Codex: the presets of its own `/permissions`, each a sandbox and an approval policy: Read only (`-s read-only -a on-request`), Workspace (`-s workspace-write -a on-request`), Full access (`-s danger-full-access -a never`). Codex takes both after `resume <id>` too.
  - Grok Build: `--permission-mode` with `default`, `acceptEdits`, `plan`, `auto`, `bypassPermissions`.
  - Antigravity: none offered until its CLI is checked.
  - A stored permission ID the vendor does not know passes nothing.
- `e2e/launch.e2e.mjs` also checks that the chip sits at the bottom right of the pane, that the menu opens above it, that applying a new effort and permission mode restarts the agent with `--effort max --permission-mode plan`, and that Escape keeps the old options.

## Done (settings screen, req 10)

- **Settings** in the top bar opens a screen laid out: three groups on the left, one shown at a time on the right. Every change is saved at once; there is no Save button and no JSON to edit.
  - **General**: Theme (Match the system, Light, Dark) and terminal text size (10 to 22 px). The theme covers the app, every terminal (shown or parked) and the window frame, scroll bars and native menus (Electron's `nativeTheme`). Dark uses the same neutral palette as light.
  - **New sessions**: the agent the New session page starts with, and each agent's default model, effort and permission mode. The page starts from them each time it opens; they can still be changed there per session.
  - **Agents**: the command each agent starts with and whether it is installed and signed in (moved here unchanged).
- Settings live in `packages/core/src/settings.ts` (unit tested). A value equal to the default is not stored, so a later change of a default reaches everyone who never picked one. Broken values in the saved file are dropped on load.
- `e2e/settings.e2e.mjs` checks the groups, that Dark turns the app, a terminal and the window frame dark, that the text size reaches the terminal, that everything is saved at once, and that the New session page starts from the defaults.

## Done (chat view for Claude Code, req 4)

- A Claude Code pane has a **Terminal | Chat** switch in its header. Both are views of the same running `claude`: switching never restarts it, and the choice is kept with the session.
- How it works (`packages/core/src/chat.ts`, `apps/desktop/src/main/chatWatch.ts`):
  - The chat reads the conversation file that Claude Code itself writes (`~/.claude/projects/<folder>/<session id>.jsonl`, or under `CLAUDE_CONFIG_DIR`), read only, following it as it grows. Subagent lines, Claude Code's bookkeeping and text it injects are left out.
  - The message box pastes the message into the agent's terminal, as a user would (a bracketed paste, then Enter). Control characters are removed first, so a message cannot press keys.
  - The interactive, unmodified `claude` keeps running in the terminal under the user's own login. Oyakata does not use `-p` or the Agent SDK, and never handles the sign-in. Anthropic's terms allow end users to run the unmodified binary with their own subscription; they route products built on Claude's programmatic interfaces to API keys.
- Shown: the user's messages in bubbles on the right, answers as Markdown with tables, code and links (`react-markdown` with GitHub-flavored Markdown; raw HTML is shown as text), pasted images, and tool calls as one line each (✓ done, ✕ failed, ◐ running) that open to show their output (cut at 4,000 characters).
- The message box: Enter sends, Shift+Enter starts a new line, and Enter while an input method is composing (Japanese, for example) only confirms the text. Above it: **Working…** with **Stop** (Esc to the agent), **Needs approval** with **Show terminal**, and a note when the agent is not running.
- Sessions no longer inherit the markers of a Claude Code session the app was started from (`CLAUDECODE`, `CLAUDE_CODE_CHILD_SESSION` and similar), which turned conversation saving off. Settings such as `CLAUDE_CODE_USE_BEDROCK` are kept.
- `e2e/chat.e2e.mjs` runs a stand-in agent that writes a conversation file and answers in its terminal. It checks the history (bubbles, image, tool call, table, bold), that subagent lines are left out, Shift+Enter, that a sent message reaches the agent and its answer appears once, and switching back to the terminal. Also checked once by hand against the real Claude Code 2.1 (haiku): a message typed in the chat was answered and shown.

## Done (a palette that belongs to no agent)

- The app is no longer tinted like any one vendor. The base is neutral gray, and the app's own controls (buttons, the selected workbench, links) used one indigo (`#1f4e8c`, `#7aa5e0` in dark) until 0.0.18, which made it near black (see below).
- Each agent keeps its own color, and it appears only around that agent's pane: a 3 px strip along the top, the frame when the pane has focus, the vendor tag, the options chip, and the vendor name in the sidebar. With several agents side by side, each can be told apart at a glance, and the frame shows which one keystrokes go to.
- The colors are CSS variables (`--v-<vendor>`, `--v-<vendor>-soft`) in `styles.css`, set per element with `data-vendor`.

## Done (approvals in the chat view, Claude Code)

- When Claude Code asks for permission, the chat shows the question above the message box: the tool, what it works on (the command, the new file's text, or an edit as removed and added lines), and **Yes**, Claude Code's own suggestions (such as **Yes, and auto-accept edits** or **Yes, and don't ask again for …**) and **No**, as the terminal prompt offers them.
- How it works (`packages/core/src/approval.ts`, `apps/desktop/src/main/approvals.ts`): Claude Code calls its `PermissionRequest` hook at the same moment it shows the prompt in the terminal, and takes whichever answer comes first. The app keeps the hook's HTTP request open while the chat shows the question and replies with the decision when the user clicks. Checked against the real Claude Code 2.1: the prompt shows in the terminal while the hook waits; an answer in the terminal or from the hook settles it; a hook answer still counts after more than two minutes.
- Answering in the terminal still works. The chat lets go of the question when the session moves on (`PostToolUse`, `Stop`, a new prompt and similar), when Escape or Ctrl+C is pressed in the terminal, when the session stops, or after nine minutes (the hook's own timeout is ten), replying with no decision.
- Questions and plans (`AskUserQuestion`, `ExitPlanMode`) are more than a yes or no, so they are still answered in the terminal.
- Not offered: answering with a changed input, or a reason for declining. A declined request tells the agent "The user declined this in Oyakata."
- `e2e/chat.e2e.mjs` has the stand-in agent ask through the real hook and checks Yes with a suggestion, No, and answering in the terminal instead. Also checked once by hand against the real Claude Code (haiku): Yes from the chat created the file.

## Done (updates from a folder, and a check-now button)

- Settings → General → **Updates** shows the version, where updates come from, what the last check found (up to date, downloading, ready, or why it failed) and **Check for updates**. When an update is ready, **Restart to update** is there as well as in the top bar.
- **Update from** can name a folder on this computer instead of GitHub Releases: a folder holding `pnpm dist` output (`latest.yml`, the installer and its blockmap). This is for trying your own builds in your installed copy before they are released, while the development build keeps running apart. The app serves the folder to electron-updater on a loopback-only port, so the download is still checked against `latest.yml`.
- **When you quit: Install a downloaded update** is on by default, so a downloaded update installs by itself. Turned off, a downloaded update waits until **Restart to update** is pressed. Oyakata never restarts on its own while idle, since that would stop running agents.
- Automated test runs (`OYAKATA_HIDDEN=1`) check and download but never install. The installer always writes to the real install folder, so a test copy that quit with an update downloaded would otherwise replace the installed app.
- Checked with the packaged build in temporary folders (data, updater cache, update folder): it found a newer version in the folder, downloaded it and offered the restart; an empty folder and GitHub Releases (no release yet) say so.

## Done (two chips, and sessions by project)

- The bottom right of an agent pane now has two chips: the model and effort (`opus · high`, or `Default model`), and the permission mode (`Accept edits`, or `Default permissions`). They replace the single chip and its form.
- Each chip opens a list above itself. Picking an item applies it at once: the change is stored with the session and the agent restarts, resuming its conversation. A session that is not running just keeps the change for its next start. If the agent is in the middle of a turn, the app asks first.
  - Model list: Default, then the vendor's models with the current one checked. Number keys 1 to 9 pick a model. **Effort** and **Other model** (any model ID) open as submenus to the left. Switching to a model that does not take the current effort level drops it back to Default.
  - Permission list: Default, then each mode with a line on what it does.
  - Escape or a click outside closes a list without changes; opening one closes the other.
- The sidebar lists sessions grouped by project, the folder they run in (`packages/core/src/projects.ts`, unit tested): newest project first, newest session first inside it. A project folds with a click on its name; a folded project still shows how many of its sessions need approval or are waiting. Its **＋** opens the new session form with that folder chosen. Folders with the same name are shown with their parent folder. Which projects are folded is remembered per window (local storage), not in the saved state.
- Each session is one line: a strip in its agent's color, the title, and the status in words and a symbol. The agent and the workbenches that show it moved to the tooltip; **×** appears on hover.
- The sidebar can be resized by dragging its right edge, from 180 px up to half the window (at most 520 px). Double-clicking the edge restores 240 px. The width is remembered per window (local storage). `e2e/layout.e2e.mjs` checks the drag, the maximum, the double-click and that the width comes back after a restart.
- `e2e/launch.e2e.mjs` checks both chips and their place, the menus opening above and to the left, picking an effort, a permission mode and a model by number key, the restarts' command lines, Escape, and the project group (fold, unfold, ＋).

## Done (sidebar sections: workbenches and projects)

- The sidebar has two sections that fold: **Workbenches** and **Projects**. A folded Workbenches section still names the current workbench.
- Workbenches moved there from the top bar. Click one to switch to it; double-click to rename; ＋ on the heading adds one; × on hover removes one (its sessions keep running). Each shows how many of its sessions need approval or are waiting.
- **Group and sort** (⚙ on the Projects heading), with these choices: group by Folder, Status, Date or None; sort by Last updated, Created or Name; newest or oldest first (A to Z or Z to A by name); Reset to default. The default is Folder, Last updated, newest first. The heading reads Sessions when not grouped by folder. The choice is remembered per window (local storage). Grouping and sorting live in `packages/core/src/projects.ts` (unit tested).
  - Status groups come in the order that needs the user first: Needs approval, Waiting for you, Working, Running, Not running.
  - Date groups: Today, Yesterday, Previous 7 days, Previous 30 days, Older.
- **Last updated** is a new `lastActiveAt` on each session, set when it starts working, asks for approval or finishes a reply, and saved with it. Sessions that have done nothing yet count from when they were created.
- `e2e/sidebar.e2e.mjs` checks the sections, switching, renaming, adding and removing workbenches, each grouping and sort, Reset to default, and that the choice comes back after a reload.

## Done (tabs in a pane)

- A pane can hold several sessions as tabs. A pane with one session keeps its plain header; from the second session on, the header becomes a row of tabs. Each tab shows its agent's color, the title and, when it needs the user, the status symbol (`!` for approval), so a tab in the background still shows that it waits. The pane's status badge, view switch and buttons stay at the right and belong to the shown tab.
- Click a tab to show it; Ctrl+Tab and Ctrl+Shift+Tab show the next and previous tab of the focused pane (since the keyboard shortcuts below, Ctrl+Tab goes back to the tab shown before). × (or a middle click) closes a tab; the session keeps running and stays in the sidebar. Closing the last tab closes the pane.
- Dragging: a session or tab dropped in the middle of a pane, or on its tab row, becomes a tab there (on the row, at the drop point; a line marks it). On a pane's edge it opens a new pane, as before. A tab dragged to an edge of its own pane splits off. A pane left with no tabs by a move closes. Dropping in the middle no longer swaps two panes.
- Clicking a session in the sidebar shows its tab if a pane here already holds it, and otherwise opens it as a new tab in the focused pane (after the shown tab).
- Layouts store a pane's tabs as `tabs` next to `sessionId` (the shown tab), only when there are two or more, so layouts saved before load unchanged. Tab logic is in `packages/core/src/layout.ts` (unit tested).
- `e2e/layout.e2e.mjs` checks a header drop becoming a tab, the tab row and its saved order, clicking tabs, Ctrl+Tab both ways, splitting a tab off to its own edge, the plain header coming back, and closing a tab.

## Done (usage bar)

- A bar along the bottom of the window (req 9). For Claude Code and Codex it shows each limit window (5h, Week) with a small meter and the share used. A window at 80% or more is marked with `!` and an amber color, at 95% red. Not signed in, no limits reported, not read yet and unavailable are said in words, never as 0%.
- Click it for the list: each vendor with its plan, when it was read, and every window with a meter, the share and the time until it resets. The fullest vendor comes first. **Used / Left** switches between the share used and the share left (remembered per window); **Refresh** reads again now.
- In a narrow window the small meters go first, then every window but the fullest.
- **Claude Code** gives `rate_limits` only to a status line command. Each Oyakata Claude session gets a status line, in its own `--settings` file, that runs the user's own status line (read from the same settings files Claude Code reads, so the terminal looks as before) and then posts the payload to the app's local hook server when it carries usage. Nothing is written to Claude Code's settings. On Windows this needs Git Bash, which Claude Code itself uses for status lines; without it the bar says usage shows after a reply. The last reading is saved, so the bar has numbers after a restart.
- **Codex**: `codex app-server` is started for a moment and asked `account/read` and `account/rateLimits/read`, every 5 minutes, after a Codex session finishes a turn (at most once a minute), and on Refresh. It exits as soon as its input closes.
- **Grok Build**: its own billing (`https://cli-chat-proxy.grok.com/v1/billing`, credits first), asked with the token Grok Build saved (`~/.grok/auth.json`), every 15 minutes and on Refresh, once Grok Build is found installed. The token goes only to that endpoint and is never stored or logged. A test run never reads it.
- **Antigravity** is not in the bar: its CLI offers outside apps only its ACP server, so it is not run in the background.
- Reading and formatting are in `packages/core/src/usage.ts` (unit tested); the main process side is `apps/desktop/src/main/usage.ts`. `e2e/usage.e2e.mjs` checks the bar, the list, Used and Left, a signed-out vendor and a narrow bar, from a fixture (`OYAKATA_USAGE_FIXTURE`), so no real account is read.

## Done (chat view for Codex)

- A Codex pane has the same **Terminal | Chat** switch as a Claude Code pane. As there, both are views of the same running `codex`, and a message from the chat is pasted into its terminal.
- The chat reads the conversation file Codex itself writes (`<CODEX_HOME>/sessions/YYYY/MM/DD/rollout-<time>-<id>.jsonl`), read only, found by the conversation ID the app already learns for resuming. A new session's file appears with its first message, and the chat fills in from then on.
- Shown: the user's messages and pasted images, Codex's answers as Markdown, tool calls as one line each that open to their output (shell commands, patches by file, web searches, image generation, MCP tools as "server tool"; in Codex's code mode, the tool the script calls), and interruptions. Left out: the developer and permission instructions, the project's AGENTS.md, the environment block and the image wrappers Codex adds to a turn, and its encrypted reasoning.
- Reading is in `packages/core/src/codexChat.ts` (unit tested). The file reader (`chatWatch.ts`) now keeps a cut line as bytes, so a character split across two reads is no longer garbled, and looks for a file that does not exist yet every two seconds instead of on every poll.
- `e2e/codex-chat.e2e.mjs` runs a stand-in that writes a Codex conversation file and answers in its terminal. Also checked once by hand against the real Codex: a fresh session, written to from the chat, answered and was shown about five seconds later.
- Codex's approval prompts are answered in the terminal for now; the chat says so and offers **Show terminal**.

## Done (handoff between vendors, req 7)

- A Claude Code or Codex pane with a conversation has **Hand off** in its header. It lists the other agents (Codex, Grok Build, Antigravity, Claude Code); picking one opens that agent in a new pane beside this one, in the same folder, titled `<title> → <agent>`. The first session keeps running.
- The new agent's first message is a brief (`packages/core/src/handoff.ts`, unit tested): who started the task and where, to check the files before carrying on and not to redo finished work, where the full conversation file is (read only), then the conversation as plain text, oldest first, with each tool call on one line and whether it finished or failed. It is kept under 20,000 characters: the first request always stays, then as many of the latest lines as fit, with a note of how many were left out.
- The brief is read from the source vendor's own conversation file through the chat view's parsers. Nothing is written to either vendor's files or to the project, so requirement 12 holds: both conversations can still be continued in their own apps.
- The brief is sent once the new agent has started and drawn its prompt (its terminal printed something and then stayed still for 1.5 seconds), or the terminal says it could not be sent after 90 seconds.
- Sending from the chat, and the brief, now waits longer before Enter after a paste of several lines. A freshly started Codex can still take a paste but miss the Enter after it, leaving the message in its input box. Where hooks report the agent's status, a send whose Enter did nothing at all (no status change within three seconds) presses Enter again, at most twice. Any change, such as working, an approval prompt or an answer, ends the check, so this never answers a question the agent is asking.
- `e2e/handoff.e2e.mjs` checks the menu, the pane beside, the title, the brief's content and order, that it is sent once, and that the source file is untouched. Also checked by hand with the real agents, both ways (Claude Code to Codex and Codex to Claude Code): a code word told to the first agent was answered correctly by the second.

## Done (New session page)

- **＋ New session** no longer opens a form in the sidebar. It opens a New session page in a pane: the agent and the folder in the middle, a message box at the bottom, and the model and permission chips under it, at the right.
- The agent is picked from a list, a plain shell included. Each agent says when it is not installed or not signed in. The folder list holds the folders of earlier sessions, most recent first, and **Choose a folder…**.
- **Start chat** (Enter) starts the agent with its chat view shown; **Start in the terminal** (Ctrl+Enter) shows its terminal. Agents without a chat view have one **Start**. A message typed in the box is sent as the first message once the agent has started and drawn its prompt, and its first line becomes the session's title (otherwise the agent and folder, as before). The box may be left empty.
- Where it opens: the ＋ in a pane's header (new) opens it in that pane, as a new tab when the pane holds sessions, with that pane's folder chosen. A project's ＋ in the sidebar chooses that project's folder. Otherwise it opens in the focused pane if that is empty, then in the first empty pane, and else as a new tab of the focused pane. An empty pane also has **＋ New session here**.
- The page is a draft session (`draft: true`, `packages/core/src/index.ts`, unit tested): it is not listed in the sidebar, nothing is started, and it is not kept across restarts. **Cancel** in its header, or closing its tab or pane, removes it.
- `e2e/launch.e2e.mjs` and `e2e/settings.e2e.mjs` now drive the page: the agent list, the chips, the folder dialog, starting in the terminal, a project's and a pane's ＋, Cancel, and a first message that starts a session and becomes its title.

## Done (a quieter palette)

- The base is plain grey with no blue tint, and the app's own accent is near black (`#171717`; `#ededed` in dark): primary buttons are black, and a chosen item is a light grey fill. The focused pane without an agent, and a focused message box, are framed in a mid grey instead of the accent. Agents keep their own colors.
- The sidebar's **＋ New session** is a quiet button, not a coloured one.
- The grid buttons were removed from the top bar in 0.0.17.

## Done (tabs always, a ☰ menu in place of the title and menu bars)

- A pane shows its sessions as tabs even when it holds one (until 0.0.18 a pane with one session had a plain header). Each tab starts with a small mark in its agent's color that says which agent it runs: `CC` Claude Code, `CX` Codex, `GB` Grok Build, `AG` Antigravity, `>_` Shell (letters, not the vendors' logos). The same marks are in the New session page's agent list. A session is moved by dragging its tab; the header itself is no longer dragged.
- The ＋ for a new session in the pane sits right after the tabs, followed by the shown session's folder.
- On Windows the window has no title bar and no menu bar. The top bar is the title bar: it drags the window (double-click maximizes), and the window buttons are drawn over its right end, in the theme's colors. The menu is a ☰ at its left, like VS Code's compact menu: File (New session, Settings…, Quit), Edit, View (zoom, full screen, reload, developer tools), Window and Help (Check for updates…, About), each opening to the side.
- Shortcuts the menu shows are handled by the page: Ctrl+, opens Settings, Ctrl+= / Ctrl+- / Ctrl+0 zoom, F11 is full screen, Ctrl+Shift+I the developer tools (F12 since the keyboard shortcuts below). Ctrl+R, Ctrl+W and Ctrl+N were left to the terminals, where shells and agents use them (the default menu that went away listed Ctrl+R for reload and Ctrl+W for close); since the keyboard shortcuts below, Ctrl+W and Ctrl+N are the app's, and only Ctrl+R stays with the terminals.
- The usage bar sits at the bottom left, and its details open above it on the left.
- `e2e/settings.e2e.mjs` checks that there is no native menu bar, the menu's groups and a group opening to the side, File → Settings…, Ctrl+, and zooming; `e2e/layout.e2e.mjs` that a pane with one session keeps one tab.

## Done (updates that announce themselves, the view from the tab, and the window's place)

- A build can carry its own update folder: `updateFolder` in its `package.json`, set when building with `electron-builder -c.extraMetadata.updateFolder=<path>`. While the Update from setting names no folder, the installed app checks that one, so a copy built for one computer finds the next build there without being set up. Settings show it as the source, and **Use this build's folder** goes back to it after choosing another.
- A folder source is watched: when a new `latest.yml` lands there, the app checks within about two seconds instead of at the next four-hourly check, downloads the update and shows **Update x.y.z ready · Restart** in the top bar.
- The **Terminal | Chat** switch left the pane header. A tab's right-click menu shows the session as a chat or as its terminal, and closes the tab. The New session page still starts a session either way.
- The window opens at the size and place it had when it was last closed, maximized if it was (`window.json` in the data folder; `packages/core/src/windowPlace.ts`, unit tested). A place that no screen shows any more (a screen was unplugged) opens centered instead, and the size stays between the minimum and the largest screen.
- `e2e/chat.e2e.mjs` and `e2e/codex-chat.e2e.mjs` switch views from the tab menu and check that the header has no switch; `e2e/layout.e2e.mjs` checks that the window size is saved. The update flow was checked on a real build, hidden: the build's own folder was used with no setting, and a version dropped into it later was downloaded and offered in the top bar.

## Done (the app's words in English or Japanese)

- Settings → General → **Language**: Match the system (Japanese on a Japanese system, English otherwise), English or 日本語. The change shows at once and is stored only when chosen.
- The app's own words go through `t()` (`apps/desktop/src/renderer/src/i18n.ts`). English is the source: the English text is the key, so code reads as the screen does, and a text with no translation shows in English. Changing parts are `{name}` placeholders, so a translation can order them its own way. Japanese is in `i18n.ja.ts`, worded.
- Words that come from the core package (statuses, sidebar groups, permission modes, model aliases, usage windows) are translated where they are shown. Times in the usage bar ("5 min ago", "2d 3h") are put into Japanese there too.
- Not translated: agent and product names, model IDs, commands, paths, keyboard shortcuts, and everything from the agents themselves (terminals, conversations). The About box, drawn by the main process, follows the language too.
- Tests run in English on any system: `OYAKATA_LANGUAGE=en` stands in for the system language. `e2e/settings.e2e.mjs` checks that 日本語 turns the settings and the sidebar Japanese at once, sets `lang="ja"` on the page, and that Match the system goes back without storing anything.

## Done (agent icons)

- Tabs and the New session page's agent list show each agent's own icon: Claude Code, Codex (the OpenAI mark), Grok Build and Antigravity use the icon from each vendor's official website; a plain shell gets a terminal glyph drawn here. They replace the letter marks (CC, CX, …) of 0.0.19.
- The icons are SVG files in `apps/desktop/src/renderer/src/assets/agents/`, shown as images so nothing in them can run, and listed with their sources and changes in `THIRD-PARTY-NOTICES.md`. They are their owners' trademarks and are not under the MIT license.

## Done (defaults and aliases by name)

- "Default" now says what it is, and an alias says which model it is now, as Claude Code's own `/model` picker does. The model menu reads **Default (Opus 5.5)**, then **Opus 5.5** (*Latest Opus*), **Fable 5.2** (*Latest Fable*) and so on; Effort reads **Default (medium)** with where that comes from (*Default for Opus 5.5*, or *As configured for Claude Code* when its settings set it); the permission menu reads **Default (Bypass permissions)** when the agent's settings name a mode. The chips name what the agent will actually start with (`Opus 5.5 · medium`), defaults included.
- Claude Code: the models, their order, what each alias points to, each model's effort levels and default, and the account's default model come from the catalog Claude Code keeps for its own picker (`<config dir>/cache/model-catalog/<organization>-…-cc.json`, the one for the signed-in organization from `claude auth status`). On top of that, as Claude Code applies them: `ANTHROPIC_MODEL`, the `model` of the settings files (managed, the folder's `.claude/settings.local.json` and `.claude/settings.json`, then the user's), `ANTHROPIC_DEFAULT_MODEL`; `CLAUDE_CODE_EFFORT_LEVEL`, `modelSettings.<model>.effortLevel`, `effortLevel`; `permissions.defaultMode`. A level a model does not take runs as the highest one below it. Checked against Claude Code 2.1.332 started with nothing ("Opus 5.5 with medium effort") and with `--model sonnet`. Without a catalog (Claude Code has not run yet) the aliases are offered as before.
- Older models in the catalog (Opus 4.6, Sonnet 5, …) are listed under **Other model**, above the box for typing an ID.
- Codex: the default model and effort from `config.toml` (`model`, `model_reasoning_effort`, or the active profile's). Grok Build: the "Default model" line `grok models` prints, which the sign-in check already runs.
- The files are read again each time a chip's menu opens, so a change to the agent's settings shows without restarting Oyakata; only the sign-in command is cached.
- `e2e/launch.e2e.mjs` points `CLAUDE_CONFIG_DIR`, `CODEX_HOME` and `GROK_HOME` at test folders with a sample catalog and settings, and checks the names in the chips and menus; `e2e/settings.e2e.mjs` uses empty ones, so no test depends on the files of the computer it runs on.

## Done (keyboard shortcuts, the shortcut sheet and the jump palette)

- Keys for what was mouse only: Ctrl+N new session; Ctrl+W close the tab (the session keeps running); Ctrl+Shift+W close the focused pane (never the last one); Ctrl+\ and Ctrl+Shift+\ split right and down, the new pane taking the focus; Ctrl+Shift+] and Ctrl+Shift+[ (or Ctrl+Shift+Tab) the next and previous tab; Ctrl+Tab back to the tab shown before (the next one when there is none yet); Ctrl+Shift+F11 chat or terminal; Ctrl+Shift+I, E and M the model, effort and permission menus, with the keyboard on the current choice and the arrows moving between choices. The developer tools moved to F12.
- **These keys are the app's even while a terminal has the keyboard**: Ctrl+N, Ctrl+W, Ctrl+\ and Ctrl+/ no longer reach the shell or the agent (in a shell, Ctrl+W deletes a word and Ctrl+N is the next history entry). Ctrl+R, Ctrl+C and the rest still go to the terminal.
- Held down, closing, splitting and a new session happen once; moving between tabs and zooming repeat. Keys typed into an input method (Japanese, say) are never shortcuts, and keys are matched by the character typed, so they work on Japanese keyboards, where `\` and the brackets sit on other keys. While a dialog or palette is open, the keys act on it, not on the sessions behind it.
- Esc in a chat stops that chat's agent while it works. A key that shows a session in chat view puts the keyboard in its message box. Menus, the settings and the palettes take Esc first, so closing one never reaches a terminal and stops its agent.
- Ctrl+/ lists every shortcut (also Help → Keyboard shortcuts). Ctrl+Shift+J opens a jump palette (also File → Jump to a session…): type to find a session by title, agent or folder, in any workbench, and Enter shows it, switching workbench if needed. With nothing typed it lists up to six recent sessions, those waiting on the user first, and Ctrl+1 to Ctrl+6 go straight to them.
- The tab menu can close the other tabs, the tabs to the left or right, and the pane.
- One list of shortcuts in `packages/core/src/keyboardShortcuts.ts` is read by both the key handling and the sheet, so they never disagree. `e2e/keys.e2e.mjs` checks the keys, the sheet, the palette and the tab menu; `e2e/chat.e2e.mjs` that Esc in the chat stops the agent.

## Done (the terminal's search and links, the shell, and chips that follow the agent)

- **Find in a terminal**: Ctrl+F opens a box over the terminal's top right. It finds as you type and marks every match, says which of how many is current, and can match case or take a regular expression; Enter and Shift+Enter go to the next and previous match, Esc closes it. In a chat, Ctrl+F is left alone.
- **Links in a terminal**: web addresses (and links a program marks with OSC 8) and file paths are links. A file path is one when it is absolute or names a folder and a file with an extension (`src/app.ts`, `src/app.ts:12:5`), and only when the file is there. Ctrl+click opens it: a web address in the browser, a file the way the app opens files. **A file that would run when opened** (a program, a script, a shortcut: `.exe`, `.cmd`, `.ps1`, `.py`, `.rb`, `.sh`, `.lnk`, `.url`…, any kind Windows runs by its `PATHEXT`, or an executable file elsewhere) **is only shown in its folder**, here and from the chat alike: a link in a program's output must never start a program. A right-click on a link offers to open or copy it. The check that a file is there is the main process's `fileExists(path, cwd)` (`file:exists`), next to `openFile`.
- **The shell**: Settings → Agents has a line for the shell Shell sessions start, with its arguments (`pwsh -NoLogo`, `"C:\Program Files\Git\bin\bash.exe" --login -i`). New Shell sessions use it; agents keep starting in the default shell, whose syntax their commands are written for.
- **Chips that follow the agent**: a model, effort, permission mode or fast mode the agent changes itself (Claude Code's `/model`, `/effort`, `/fast`, Shift+Tab; Codex's `/model`) shows on the chips and becomes the session's launch option, so a restart starts it the same way. Claude Code reports through its status line, which the app's relay now forwards with the session's name; its permission mode is read from the last line of its screen, under its input box (only that line, so the conversation's words never count). What the screen shows may only tighten the mode; a looser one waits for the agent's own word, which its hooks give with each prompt. Codex is read from its conversation file at the end of each turn. Only a change counts: the first reading is what the agent started with.
- **Context**: a small ring before the chips shows how full the context window is, as the agent last reported it, turning amber at 70% and red at 90%. Its menu gives the tokens used and offers the agent's `/compact` (and Claude Code's `/context`, shown in the terminal).
- **Fast mode**: a switch in Claude Code's model menu. It is passed in the session's own settings file (`fastMode`), so the user's settings are not changed; turning it on or off restarts the agent with its conversation, as the other chips do.
- **Menus by number**: in the chips' menus, 1 to 9 pick the numbered item; the right arrow opens the effort list and the left arrow goes back. A menu opened with the mouse takes the keyboard too, so keys never reach the terminal behind it.
- A pane no longer moves its terminal when the session changes (its last activity, its options): that took the keyboard away from the terminal while an agent worked.
- `e2e/terminal.e2e.mjs` checks the shell setting, the search box, file and web links and their menu, the chips following a stand-in Claude Code (status line and permission line), the context chip, fast mode and picking menu items by number; `e2e/codex-chat.e2e.mjs` the chips following Codex.

## Done (notifications, unread sessions, pins and the archive)

- **Notifications**: when an agent finishes its turn (Working → Done) or needs the user (an approval, a question), the computer's own notification says so: `<session> - Claude Code finished` (or `needs you`), with the folder. Not for the session the user is looking at while Oyakata is in front, and at most once in five seconds per session. Clicking one, on screen or later in the notification center, brings the window to the front and shows the session, switching workbench if needed (and bringing it back from the archive first). Settings → General can turn off either kind; both are on to begin with. On Windows the app names itself with its ID (`io.github.harady.oyakata`), which the installer's shortcut carries.
- **Unread**: a session that finished or asked while the user was not looking is unread: its title is bold in the sidebar and on its tab, and the number of unread sessions is on the taskbar button (a red disc on Windows, the Dock's badge on macOS). Showing it, with the window in front, reads it. The sidebar's menu can mark a session read or unread. Unread is kept across restarts.
- **The sidebar's menu** (right-click a session): Rename… (in place, as a workbench is renamed), Mark as read / unread, Pin to the top / Unpin, Archive / Unarchive, Remove….
- **Pins**: a pinned session stays at the top of its group, whatever the order, with a pin by its title.
- **Archive**: puts a session away. It stops (and is no longer working: it is not continued at the next start, nor keeps the computer awake), leaves the list and every workbench, and is no longer counted; its conversation is kept. Archived sessions are folded under **Archived (N)** at the end of the list; clicking one brings it back and shows it, resuming its conversation. The jump palette leaves them out.
- `e2e/attention.e2e.mjs` runs stand-in agents that finish and ask out of sight, and checks the notifications (kept in the app under `OYAKATA_HIDDEN`, never shown on the computer), bold and the taskbar count, reading by looking, the settings, a notification's click, and the menu's rename, pin, unread and archive.

## Done (sessions in a worktree of their own)

- The New session page has a **Worktree** switch (off at first), for a folder in a git repository. On, the session starts in a git worktree of its own, so several agents can work on one repository without stepping on each other's files. It goes where the Claude Code CLI's `--worktree` puts its own: `<repository>/.claude/worktrees/<name>`, with a three-word name (`brave-hopping-panda`), on the branch `worktree-<name>`, made from the remote's default branch (asked of the remote when it was added by hand and none is noted, and fetched first, never asking for a password) or, without a remote, from the current commit. The branch tracks nothing, so a plain `git push` in it pushes a branch of its own. A folder chosen inside the repository is the same folder inside the worktree. From inside another worktree, the new one still goes in the main repository. Choosing a folder outside git switches it off.
- Files the repository's `.worktreeinclude` names (in `.gitignore`'s syntax), of those git ignores (`.env` and the like), are copied in: the same file, read the same way, as Claude Code's.
- Closed while its worktree is being made, or failing partway, nothing of it is left behind.
- The worktrees are kept out of the repository's own `git status` with a line in its local exclude file (`.git/info/exclude`), which is never committed.
- The session is listed with its repository in the sidebar (one in a folder of the worktree, with that folder of the repository); its pane names the repository and the branch; the tab's menu copies the branch's name.
- **Removing the session takes its worktree and its branch with it** (the question says so), unless another session works in it (one handed off from it takes it over, and the last of the two to go takes it away; one started in its folder with the pane's ＋ keeps it, and it is then left in place for good: removing that one does not delete it). What would be lost is asked about first, before the session stops: files with changes not committed, and what git ignores that is not as in the main folder (a changed `.env`, a folder of data only the worktree has), named; a no leaves the session as it was. Commits in no other branch are asked about on their own; a no keeps the branch, as does not being able to find out. Once the session has stopped, all is looked at again as it is then (a session handed off from it meanwhile, a commit made while the question was open). The session's process is waited for before its folder is deleted (Windows will not delete a folder in use), and a worktree git has let go of with files left is finished off, then or at the next try (files still in use are said so, and the branch is kept for that try). A new worktree never takes a name a branch already has (one kept when its worktree went).
- `e2e/worktree.e2e.mjs` makes a repository with a remote added by hand and checks the switch (a folder outside git offers none, and switches it off), the worktree made from the remote's newer commit, tracking nothing, the copied file, a clean status, where it is listed, copying the branch's name, a worktree kept for another session in it, and removing: a no to the changes leaving the session running, an unmerged commit and a changed `.env` asked about.

## Done (worktrees there already, and worktrees taken away)

- The New session page's **Worktree** chip opens a menu, as the model and permission chips do: **None** (work in the repository itself), **New worktree** (the worktree made for the session, above), and the repository's **worktrees there already**, each with its branch (or "on no branch" for a detached HEAD): made with git, by another tool (Claude Code's own in `.claude/worktrees`), or for another session. Picking one starts the session in it; the chip then names it.
- A session started in a folder of a worktree there already (picked from the menu, or the folder chosen as it is) keeps which repository and branch it is: it is listed with its repository (or the same folder of it), and its pane names the branch. **It never deletes that worktree**, even one shaped as the app's own (as `claude --worktree` makes them): removing the session asks only about the session. It is saved under a key of its own (`existingWorktree`), which earlier versions do not read, so going back to one of them never takes it for a worktree made for the session.
- **A worktree taken away outside the app** (`git worktree remove`, or its folder deleted) is noticed at the start, when the window comes back to the front, and every few seconds while it is shown (looked for without blocking, one look at a time; a folder that does not answer in time, as on a network drive gone away, is taken to be there): the session's row says "Worktree gone" (while it is not running: working or asking for an approval shows as such), and its pane says what happened instead of starting it (a session in a worktree never starts in another folder, where it would work on other files; an agent still running goes on as it is). The pane offers to remove the session, which takes the branch made for it too (asked about as above).
- `e2e/worktree.e2e.mjs` also checks the menu offering the worktrees there already, starting in one made with git and keeping it on removing the session, and a worktree removed with git while its session's shell had ended: noticed in the sidebar and the pane, and removed from there with its branch.

## Done (a session started from another: `oyakata session new`)

- `oyakata session new --agent <claude|codex|grok|shell> [--cwd <folder>] [--name <name>] [--message <text>] [--worktree <new|name>] [--permission <mode>]`, run inside a session, starts another one: as a tab beside the caller in the workbench showing it, without changing what is shown, unread (bold, counted), with who started it in its row's tooltip, and started at once with its first message (for a shell, a command it runs). From outside the window's sight, the computer's notification says so too. `--cwd` is the caller's folder by default, and may be relative to where the command runs; `--worktree new` makes it a worktree of its own, `--worktree <name>` starts it in one there already (by its folder's name); a folder in a worktree there already is kept as such, as on the New session page.
- Agents start agents, so it is held in:
  - **Never looser than the caller.** A permission mode asked for that would let the new session do more than the caller may (by how much each mode lets an agent do unasked: plan mode changes nothing; asking first; editing unasked; running commands in its folder or deciding itself; never asking) is refused. The default, when looser, is brought down to the loosest mode the caller's allows, and the answer says so. The caller's is the mode a person chose for it (on the New session page, from its chip, as the settings' default, or as this command gave it), lowered by what the agent reports of itself but never raised by it, since anything able to reach its hooks could report. A caller whose mode is not known, and a shell (anything may run in it, an agent started by hand among them), count as asking first. A shell given a command runs it unasked, so only an agent a person let never ask gives one a command.
  - **No way around asking.** A first message starting with `!` (which Claude Code runs as a command of the shell) is refused, and a first message waits while the agent shows a selector of its own (trusting the folder, a menu), which Enter would answer.
  - **Not many at once.** A session starts at most 3 others a minute, and all sessions together 5, counted before anything is waited for, so requests sent together are held too.
  - **Seen.** Unread in the sidebar and on its tab, with who started it.
  - **Only in a folder that is there**, and not one on the network.
- `e2e/cli.e2e.mjs` checks it from a shell (a shell gives no command and starts nothing looser than asking; the tab beside, what is shown kept, unread, who started it, the first message reaching a stand-in Claude Code started unseen, and waiting while it asks to trust its folder; a missing folder refused; requests sent together held to the allowance); `e2e/worktree.e2e.mjs` the new worktree and one there already by name; the unit tests the rules for permission modes.

## Done (a question to another vendor's agent: `oyakata ask`)

- `oyakata ask --agent <codex|grok|antigravity> [--cwd <folder>] [--timeout <seconds>] <question>`, run inside a session, puts the question to that vendor's agent and prints its answer, so an agent can ask the vendor that knows best. It is answered once, in the vendor's own print mode: `codex exec --sandbox read-only`, `grok -p --permission-mode plan`, `agy --mode plan --print` (its question and answer as JSON lines).
- Held in:
  - **Changing no files**, whatever the asking session may do: the vendor's agent runs in its mode that changes no files (it may read them; Codex's read-only sandbox still runs commands that write nothing).
  - **The question never reaches a shell.** The command line is fixed (run by the shell the sessions use, so the command is found as installed there, an npm script among them); the question goes in on stdin.
  - **The vendor's CLI as installed**, unchanged, signed in as it is: the app never reads or touches its sign-in.
  - **A time limit** (10 minutes by default, at most 30), after which the vendor's CLI is stopped with what it started; and stopped too when the app quits.
  - **Not many at once.** A session asks at most 3 questions a minute, and all sessions together 5.
  - **Only in the session's own folder, or one inside it** (as they really are: a link leading out does not count), and not one on the network: a vendor's CLI reads the settings of the folder it runs in (servers and hooks of its own among them), and the session's folder is the one a person chose for it. The session's folder is the default.
- `e2e/cli.e2e.mjs` checks it with stand-ins for the three CLIs first on PATH: typed in a shell, the command line each is run with, the question reaching it as given (quotes, `$`, `;`, Japanese), the folder (the session's by default; one inside it taken; one outside refused), Antigravity's answer read from its result, the limit a minute, and the time limit. Each vendor's print mode was checked by hand: it reads the question from stdin and prints only its answer.

## Done (what fills the context, in the chat)

- **See what fills it**, in the context chip's menu, sends Claude Code's `/context` and leaves the session as it is shown: it no longer switches to the terminal on its own. In the chat, the report shows in the conversation: Claude Code writes it there in Markdown, with tables, after what it prints for the terminal, and the chat shows it as a report with its tables, in place of the printed lines (or the printed lines, without the terminal's colors, where no report follows).
- `e2e/chat.e2e.mjs` checks the report shown in the chat from the chip, and the chat staying.

## Done (the terminals in a process of their own)

- The sessions' terminals run in a **session host**, a process of the app's own (`src/host/index.ts`), not in the app's main process. The app talks to it over a local pipe of a random name that only the user can open, one JSON message per line (`src/shared/hostProtocol.ts`); the host answers only a client that gives its token (kept out of the terminals' environment), and both say which version of the messages they speak, so either side can add kinds of messages without breaking the other. A session asks it for a process of a kind: a terminal for now, and later an agent spoken to in JSON over its standard input and output, which a host that cannot run it refuses.
- For now the host lives as long as the app: when the app goes, it stops every terminal and ends. If it stops on its own, its sessions show as ended (their processes go with it), and the next session starts a new host. If it cannot be started, the terminals run in the app as before (`OYAKATA_SESSION_HOST=0` does that on purpose).
- **Taken up again.** Asked to, the host stays when the app goes, and its terminals run on (only tests ask for now: `OYAKATA_KEEP_SESSIONS=1`). The app started again finds it from its note in the data folder (which holds its token, readable by the user only) and takes up each session's terminal as it runs, rather than starting it again: the same process, drawn again from the end of what it printed (the host keeps about the last million characters of each, about as much as a terminal in the window keeps to scroll back to) and a repaint of its screen. The terminal of a session the app no longer has ends, with all it started.
- **The agents' hooks reach the host.** The endpoint the agents' status hooks, Claude Code's status line relay and the `oyakata` command post to is run by the session host (`src/host/hookServer.ts`), so the addresses a session was given hold while the app is away and once it is back: the app gives each session its addresses from the keys the host gives it, and the host passes on to the app what comes. With no app there, a permission prompt is left to the agent's own screen and a command is told Oyakata is not open; the last status of each session is kept, and given to the app when it takes the session up. Without a host, the app runs the endpoint itself, as before.
- The host is started detached, so it can outlive the app's process (on Windows, a process started otherwise ends with the process that started it); it still ends itself when the app goes without asking it to stay.
- `e2e/host.e2e.mjs` checks the host's note in the data folder, a shell running as the host's child, the host stopped (its sessions ended, their processes gone, a new host for the next session), the host gone with the app (an agent and what it started too, also when the app's main process is killed outright), and a host left running found again: the same shell taken up with what was set in it, drawn again, a session no longer had ended, and all gone once the app quits as usual.

## Done (closing the window leaves the app running)

- **Closing the window** (its ×, Alt+F4, **Close window** in the ☰ menu) hides it and takes its button off the taskbar; the app runs on, with its icon in the notification area (the menu bar on macOS). The sessions go on, and so do their notifications and keeping the computer awake. It is the same with no session running, so closing always does one thing. Minimizing is as before.
- The icon opens the window again (a click on Windows; **Open** in its menu), as do a notification and starting the app again. Its menu's **Quit completely**, like the ☰ menu's (named so where it was **Quit**), ends the app with its sessions and the session host, asking first when an agent is working; the window comes back for the question.
- The first time the window is closed, a note by the icon says where the app went and how to stop it, once only (it remembers that it said so in the data folder).
- A hidden window draws nothing: the page reads as hidden, so the working marks stop turning, and the terminals take in what their agents print without drawing it. After a while it is folded (see below).
- Linux, where such an icon often has no place to show, quits on closing as before.
- `e2e/tray.e2e.mjs` checks the window hidden and the app and its session running on, with no question; the note said once, also across a restart, in English and Japanese; the icon's words; the window back from the icon and from starting the app again; and quitting completely from the icon, the session host ending with it. `e2e/attention.e2e.mjs` checks that closing while an agent works asks nothing, and quitting completely then asks first, with the window shown.

## Done (sessions that run on through an update)

- **The host's own runtime.** The session host runs on Node, shipped with the app as `oyakata-host.exe` (`scripts/host-runtime.cjs`, run by `pnpm build` and before electron-builder packs the app): its major line is the one of the Node in Electron, its patch releases taken as they come, apart from Electron's. It is fetched from nodejs.org once (into a cache beside other build tools') and checked against the SHA-256 written in the script, with Node's license file (checked the same way), which ships beside it. The program is left as it is, so it keeps Node's signature: only its file name changes. (Naming it as the app's in its version information, which the Task Manager shows, would take the signature off; that waits until the app signs its own programs.) Without it (a system it is not made for), the host runs on the app's runtime as plain Node, from the app's files, as before (`OYAKATA_HOST_RUNTIME=0` does that on purpose).
- **Apart from the app's files.** The app copies what the host runs out of its installation folder, into `%LOCALAPPDATA%\Oyakata\host` (a development build or a test run: its data folder), and starts it from there, in that folder: the runtime once for each of its versions, and the host's script, the files it loads and the terminal library's code and parts for this system once for each mark of the host's code (`src/main/hostFiles.ts`). Each copy is made under another name and renamed when whole; copies no host uses any more are removed once the host is found or started. The host so holds none of the app's files, not even as its working folder. Uninstalling the app leaves the copy (about 90 MB, as the updater leaves its cache): the uninstaller also runs, quietly, at each update, while the host runs on from it.
- **An update leaves the sessions running.** Restarting to update (**Update x.y.z ready · Restart**) leaves the host running, with its sessions, for the new version to take up, so it asks nothing about working agents and nothing has to be asked to go on. If the new version does not come within 15 minutes (the update failed), the host ends with its sessions. Where the host runs from the app's files, the host ends before the installer starts, as before, asking first when an agent works.
- **A host of an earlier version** found running (the update changed its code: the host says the mark of its code when it greets the app, `src/shared/hostFingerprint.ts`) runs on with its sessions; a quiet mark beside the app's version says so, and renewing it, when it suits, ends it with its terminals and starts its sessions again on a new host, resuming their conversations. A host that speaks other messages ends at once, and its sessions start again.
- `e2e/host.e2e.mjs` checks the host running on its own runtime from its copy, still signed and with Node's license beside it, with its terminal library loaded from the copy and nothing of the app's loaded; that restarting to update would leave the sessions running; old copies removed; a host of an earlier version's code marked and renewed; and, without the runtime, the host on the app's runtime with no copy made, restarting to update ending its sessions.

## Done (each session's status kept where it runs)

- A session's status (working, needs approval, waiting, quiet, exited) is decided where its process runs, not by the window: the session host keeps it for each terminal it runs, and the app keeps it for one it runs itself (`src/shared/statusTracker.ts`, with core's `nextStatusState`). It is read from what its agent's hooks report (they reach the host first), from what the terminal prints and the keys sent to it (Escape or Ctrl+C, and Enter for the activity estimate of an agent without hooks), from a permission prompt answered in the chat, and from its process ending. A hook that names no session (Grok Build's shared one) is matched to its session by the window, as before, and passed back to be counted.
- The host tells the app each change, and tells an app that takes a terminal up its status as it is; the app passes it to the window, which only shows it. So the status goes on with no window open, a window loaded again shows each session's status as it is, and an app started again finds the statuses its host kept.
- A host of an earlier version, left running through an update, keeps no statuses (it says so when it greets the app): the app then keeps those of its terminals itself, from what passes through (their output, what is written to them, the hooks' events the host passes on), for the sessions it takes up there as for those it starts there.
- An agent spoken to in JSON rather than run in a terminal is to give its news in the shape of the hooks' events, to the same keeper, so its status follows the same way.
- `e2e/attention.e2e.mjs` checks a page loaded again showing a working session as working, and `e2e/host.e2e.mjs` a host that keeps no statuses: the app keeps them, also for a session it takes up there after starting again. The notification, unread, quitting and archiving checks there and in the other end-to-end checks run on the statuses as the host keeps them.

## Done (what calls for the person decided in the main process)

- What a session's status change calls for is decided in the main process, from the statuses where the sessions run (`src/main/attention.ts`), not by the window: a session that finished its turn or needs the person while they looked elsewhere is unread, and the computer's notification says so (as the settings say, each session at most once in a few seconds); a session the person can see is read; and each session's last activity is noted, for the lists' order. The window says which sessions its panes show; the main process counts them as seen while the window is in front (shown, not minimized, focused), and none while the page is gone or loading.
- The marks stay in the app's state file, in the same form as before: whatever writes it, they are written as the main process keeps them (core's `withAttentionMarks`), and the window takes them when they change. Marking a session read or unread from its menu goes to the main process too.
- Keeping the computer awake follows the agents working now, and the list of sessions in the middle of a turn (asked to continue after a restart) follows their statuses, both kept in the main process: a page loaded again, or gone, leaves them as they are.
- So with the window closed (to the notification area), or its page gone, sessions still notify, turn unread and keep the computer awake.
- `e2e/attention.e2e.mjs` checks the session the closed window showed notifying when it needs the person, and a crashed page: a session still notifying and kept unread, shown unread by the page loaded again. `e2e/keep-awake.e2e.mjs` now drives a stand-in agent's hooks, and checks a reload keeping the hold.

## Done (a workbench's sessions in the sidebar)

- A workbench's row in the sidebar opens (its **›** on the left) to list the sessions in it, with the same status as the projects list; folded, as it is at first, it says how many sessions it holds, beside the attention badge it had. Which rows are open is remembered per window, as the folded projects are.
- A session in that list shows it there: the window switches to that workbench and to that session's tab, or, when another window shows the workbench, that window comes to the front and shows it.
- The projects list answers which sessions work in a folder; this one, which a workbench holds. A session in two workbenches is listed under each.
- `e2e/windows.e2e.mjs` checks a row folded with its count, opened with its sessions and their status, a session in it shown in this window, and one in a workbench another window shows shown there.

## Done (the windows open again as they were)

- The windows open when the app goes are opened again at the next launch, as an editor reopens its windows: each on its screen, at its place and size, maximized or not, showing the workbench it showed (`window.json` in the data folder keeps them; `restoreWindows` in `packages/core/src/windowPlace.ts`, unit tested). A window whose screen has been unplugged opens centered on one that is there, and a file kept from when there was one window opens that window.
- A window closed while others stay open is not opened again. The last one (closed to the notification area, or quitting where there is none), one folded, and every one open as the app quits are. A window folded opens again where it was.
- A window opened again for a workbench that is gone, or that another window shows, shows one no window shows; with none, it closes.
- `e2e/windows.e2e.mjs` quits with two windows open and checks both open again, each with its workbench, and that one closed while the other stays is not kept.

## Done (a workbench in a window of its own)

- Right-click a workbench in the sidebar → **Open in new window**: a window like the first opens, a little below and to the right, showing that workbench. Each window has the whole app (the sidebar, the top bar, the bottom bar); each shows a workbench of its own, and no workbench is shown in two windows.
- A workbench another window shows has a small window beside its name in the sidebar. Choosing it brings that window to the front, and this one stays as it is (its menu says **Go to its window**); choosing one no window shows switches this window to it, as before. Whatever way a window is asked to show a workbench another one shows (the jump palette, a notification, a shortcut), that window comes to the front instead, showing the session asked for.
- A workbench removed while another window shows it: that window shows a workbench no window shows, or closes when there is none (its sessions run on).
- The sidebar of every window shows every session's status, those other windows draw too.
- `e2e/windows.e2e.mjs` checks the marks, choosing a workbench another window shows, the menu (a third window opened from it), a window closing when its workbench is removed elsewhere, and a session another window draws shown as running.

## Done (any number of windows, underneath)

- The main process keeps any number of windows, each showing a workbench of its own; nothing in it assumes a single window any more. A workbench opens in a window of its own with `openWindow(workbenchId)`; one shown in a window already brings that window to the front, so no workbench is shown in two.
- **The state, in patches.** A window sends what it changed, not the whole state: a patch made by comparing the state before and after (`packages/core/src/statePatch.ts`, unit tested), the sessions and the workbenches item by item and field by field. The main process applies the patches in the order they come and passes each on to the other windows, telling each how many of its own came first; a window puts what it has not heard applied on top of what comes (`StateFollower`). Two windows changing the state at once both keep what they changed (unless they changed the very same field: the later one stands). A single window sends far less than the whole state it sent before. The workbench a window shows is its own: kept as the state's (the one the app opens with next) but not passed on.
- **Terminals in several windows.** What a terminal prints goes to the pages drawing it; a page that draws it anew (loaded again, or a window opened on it) gets what it printed lately, from the session host, alone, while the others go on with what it prints. The window in front sets a terminal's size when windows show it at different sizes.
- **Done once.** The `oyakata` command's requests go to the first window still open. What is done to a terminal unasked (typing a name into the agent, starting it again once its folder is back, telling a shared hook's event) is done by one window: the first to draw it. Notifications, the unread marks and keeping the computer awake were the main process's already. Quitting with several windows open asks from the main process, which knows every session's status. Closing a window when others are open closes it, and its sessions run on; the last one is closed to the notification area as before.
- `e2e/windows.e2e.mjs` opens a workbench in a second window and checks: each window shows its own workbench (after a reload too); a change made in one shows in the other, and two made at once both stand; a session drawn in both windows prints to both, and what it printed lately reached only the window drawing it anew; closing the second window leaves its sessions running, and opening it again draws them anew.

## Done (the app's state kept by the main process)

- The app's state (its sessions, workbenches and settings) is the main process's: read from its file once, kept there, and given to each page as it loads, so a page loaded again (or after its window was folded) finds it as it is, though it may not be written yet. A page sends each change at once (a burst of changes once), and the main process writes it a moment later (and as the app quits); a change from one page goes to any other, which takes it as it is. The settings the main process reads itself (the theme a page loads with, the updates' folder) come from the state it keeps.
- This is what windows of their own (one workbench in each) stand on: each shows the one state, and a change made in one shows in the others.
- `e2e/settings.e2e.mjs` checks a change reloaded at once kept (and `e2e/windows.e2e.mjs`, a change from another window shown).

## Done (a window closed a while is folded)

- A window closed to its icon for ten minutes is **folded**: its page is let go, and with it the memory of the page and of drawing it. The app, its sessions and its session host run on, and so do the notifications, the unread marks and keeping the computer awake (decided in the main process). Opened again sooner, the window is only shown; opened after (from the icon, a notification, or starting the app again), it is made anew and its page loads as it was: the panes and tabs from the app's state, each chat read where it was and its rows open or closed as they were (the page gives them to the main process as it is folded, and takes them back as it loads), and what each message box held (kept by the page's own storage already). A notification clicked meanwhile shows its session once the page is up.
- **Each terminal drawn anew**: a page that loads again (also a window reloaded) asks for each terminal it shows what it printed lately; the session host gives it again, and then all it prints, and a repaint of the agent's screen. The host keeps about the last million characters of each terminal, about as much as a terminal in the window keeps to scroll back to. (A terminal the app runs itself, when there is no host, keeps nothing to give again.)
- Quitting completely while folded asks first when an agent works, as the page would (the main process asks itself, from the statuses).
- `e2e/tray.e2e.mjs` checks a window closed a while folded (no window, the app and its host running), quitting meanwhile asking while an agent works and a no keeping it, and opening it again: a new window, its terminal drawn again from what it printed, the same session going on. `e2e/chat-scroll.e2e.mjs` checks a chat read where it was and its message box holding what was typed, after folding. Tests fold sooner (`OYAKATA_FOLD_AFTER_MS`).

## Done (working in the background)

- A Claude Code turn that ends while work its agent started in the background goes on (a command or a subagent run with `run_in_background`) is **Working in background** (**In background** where there is little room), not done: the agent will carry on by itself once that work ends. Read from its record of the conversation, which its hooks name (`src/shared/backgroundWork.ts`): a tool call made to run in the background starts some, and the `<task-notification>` naming that call ends it. Only what is written to the record after the app first hears of it is read, a little at a time; while a session works in the background, it is looked at again every three seconds.
- Meanwhile nothing says it finished, and it is not unread; it keeps the computer awake, counts as working when quitting asks first, and is asked to go on after a restart (its work ends with the app). It takes a prompt as ever. Once the work ends, the agent is told and carries on: working, then done as its turn ends, which is said as usual.
- `e2e/background.e2e.mjs` checks it with a stand-in that writes its record: working in the background, nothing said, kept awake, on the list to go on; then working, done and said.

## Next, in order

1. **Code signing** for the installer, before inviting other users: through the SignPath Foundation's free signing for open-source projects, applied for when the repository is public again. Releases will then be built and signed by GitHub Actions.

## Known issues

- Chat view: an answer appears block by block as Claude Code saves it, not word by word.
- Chat view: a new Claude Code session gets its conversation ID with its first message, so its chat fills in from then on. The file's format is Claude Code's own and undocumented; a line that cannot be read is skipped.
- Chat view: questions (`AskUserQuestion`), plans, `/` commands with menus and other interactive prompts are answered in the terminal for now.
- Chat view: a prompt declined in the terminal with the arrow keys and Enter (not Escape) sends no hook, so the question can stay in the chat until the agent moves on. Clicking it then changes nothing.

- With the Dark theme, the window shows the light background for a moment while it opens, before the saved settings are read.

- Session options: Claude Code's model, effort, fast mode and context come from its status line, which needs a POSIX shell (Git Bash on Windows, which Claude Code needs too); without one the chips show what the session started with. A Codex session's chips catch up at the end of each turn, when its conversation file has the turn's settings.
- Launch options: a configured command that is a path with spaces needs PowerShell's call operator on Windows, for example `& 'C:\Tools\my agent\claude.exe'`.
- The sign-in check starts the user's shell with its profile, like the sessions do, so a slow profile makes it slow (it gives up after 20 seconds).

- Status only covers sessions started by the app. Running `claude` or `codex` by hand inside a Shell session reports nothing.
- Codex: `-c` options make Codex run without its shared background server, and it shows a startup warning saying so (`f2` in Codex lists it). The session works as usual.
- Codex: the Needs approval status comes from the `PermissionRequest` hook, which has not been seen in a real run yet, because the test setup's Codex permissions never asked for approval. Working, Done and Interrupt were checked.
- Codex hooks need `curl` (built into Windows 10 and later, macOS and most Linux distributions) and the `hooks` feature, which is on by default. If the app's data folder path contains a space or a quote, Codex falls back to the activity estimate.
- Grok Build: hooks are not yet checked against a signed-in Grok. The status relies on its hook `sessionId` being the ID given with `--session-id`; if it is not, Grok sessions stay on the activity estimate. Grok runs user hooks only in trusted folders.
- The activity estimate cannot tell "done" from "asking for approval": both are Quiet. A TUI that keeps redrawing while idle would stay Working.
- "Waiting" is not cleared when you look at the session; it stays until the next prompt. There is no message box yet, so the status is not shown there.
- If Claude Code is quit with `/exit`, the status becomes Exited while the shell in that pane stays open. Restart resumes the conversation.
- Codex without hooks: the conversation ID is found only for the first conversation of a launch, so a new conversation started inside Codex (for example `/new`) is not followed, and two Codex sessions started in the same folder within a few seconds could have their IDs swapped. With hooks, the ID comes from the hooks instead.
- Codex may show its own update prompt when it starts. Oyakata does not answer it; whatever you choose there is up to Codex.
- If a stored conversation was deleted on the vendor side, the resume fails in the terminal. Use New conversation.
- On Windows, quitting the app prints `AttachConsole failed` from node-pty's console-list helper. The UI is not affected; check that child processes are cleaned up before packaging.
- The Electron binary may not download on the first `pnpm install`. See the README for the one-line fix.
