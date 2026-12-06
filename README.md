# Oyakata

**A desktop workbench for running coding agents from any vendor, side by side.**

[Usage counts and privacy settings](docs/telemetry.md)

*Oyakata* (親方) is Japanese for the master of a workshop: the person who leads a crew of skilled craftsmen and keeps the work moving. In this app, the agents are the craftsmen. You are the oyakata.

> Status: early foundation (v0.0.73). Installs on Windows and updates itself, and reopens at the size and place you left it. The app speaks English or Japanese (Settings → General → Language, following the system by default). On Windows the top bar is the title bar, with a ☰ menu at its left, and every pane shows its sessions as tabs, each marked with its agent. **＋ New session** opens a page in a pane where you pick the agent (or a plain shell; other well-known agent CLIs found on this computer are offered too, and each agent can be given environment variables in Settings) and the folder, optionally type a first message with images or files attached, and start it as a chat or in the terminal, optionally in a new git worktree of its repository or one there already (a new one is removed with the session, after asking about changes not yet committed). A session whose folder is not there (moved, renamed, on a drive not connected) does not start elsewhere: it starts by itself when the folder is back, or you choose where the folder is now and its conversation goes on. You can split the window freely (drag borders, drop sessions on pane edges), make the panes the same size at once (Ctrl+Shift+B), and switch workbenches without stopping them; a chat keeps where you were reading. The sessions' terminals, and the endpoint the agents' hooks and the `oyakata` command report to, run in a separate session host process. The host runs on a Node runtime of its own, from a copy outside the installation folder, so an update can be installed while it runs on with its sessions. Closing the window leaves the app running by its icon in the notification area, with its sessions, notifications and keeping awake; **Quit completely** (from the icon or the ☰ menu) ends it. Keyboard shortcuts cover new sessions, closing, splitting, moving between tabs and opening the chips' menus (Ctrl+/ lists them), and a jump palette (Ctrl+Shift+J) goes to any session, those waiting for you first. Claude Code, Codex and Grok Build sessions show whether they are working, need approval or are waiting for you; Antigravity sessions show an estimate from terminal activity (and start with the model, effort and mode chosen, continuing the folder's latest conversation after a restart); subagents an agent runs are listed under its session while they work. When an agent finishes or waits for you while you look elsewhere, the system shows a notification, the session turns bold as unread, and the taskbar button counts the unread ones; sessions can be pinned to the top of the list or archived (stopped and put away, conversation kept). A session working on a branch with a GitHub pull request shows its number in the color of its state (open, draft, merged, closed), and its right-click menu opens the pull request or changes its open or closed state after confirmation. The menu also lists issues in the repository. These actions use the GitHub CLI. A pane working in a worktree shows its changes as `+N −M` in its header; a click (or Ctrl+Shift+D) opens a Changes panel beside it with what is not committed yet and what the branch has committed since the main line, each file's diff in place. The git commands the app runs to look at a repository do not run commands its settings name (such as a file system monitor or a diff converter). A pane shows the branch its folder has checked out (or where it is, with none), and quitting while an agent works asks first. Claude Code and Codex sessions resume their conversation after a restart, and one that was cut short mid-turn is asked to carry on. A session can be renamed from its tab (double-click, or Rename… on right-click), its tab shows the name given with Claude Code's `/rename` (and a name given in the app is passed on to Claude Code with `/rename` once it waits for input), and an agent can rename its own session or workbench with the `oyakata` command available in every session's terminal; with it an agent can also start a new session beside its own (`oyakata session new`, never with a looser permission mode than its own, and none looser than asking from a plain shell) or ask another vendor's agent a question and read its answer (`oyakata ask`, which only reads, in the session's folder). In a terminal, Ctrl+F searches its output, and Ctrl+click opens a web address or a file it names (a file that could run is only shown in its folder). Each session can start with a chosen model, effort and permission mode, changed later from the chips at the bottom right of its pane, which name what the agent will run with (its own defaults included, such as "Default (Opus 5.5)", and the model an alias such as `opus` points to now) and follow changes made inside the agent (`/model`, `/effort`, `/fast`, the permission mode), with fast mode and a ring showing how much of the context is used (its menu compacts the conversation, or shows what fills it where the session is shown, chat or terminal); the app shows whether each vendor CLI is installed and signed in. Shell sessions can use the shell and arguments you choose. Settings cover a light or dark theme, terminal text size and defaults for new sessions. Claude Code and Codex sessions can also be shown as a chat, with Markdown tables and images (an image Codex made is shown above the answer, and a screenshot or image file a tool read as a thumbnail under its call), next to their terminal, and Claude Code's permission prompts, questions and plan approvals, and Codex's permission prompts, can be answered there. In the chat you can attach images and files, pick commands (Claude Code's everyday ones included), skills and files with `/` and `@`, send a queued message right away, quote part of a reply by selecting it, and click a file path in a reply to open it, an image in a viewer inside the app (while the agent waits for a choice in its own menu, the chat says so instead of sending into it); a run of tool calls folds into one row, a finished turn keeps just its answer, the agent's to-do list sits above the message box, and the files a turn changed are listed with their line counts and diffs, which show line numbers and step from change to change (F7, Shift+F7); Mermaid code blocks in a reply are drawn as diagrams. **Hand off** continues a Claude Code or Codex conversation with another vendor's agent, opened beside it in the same folder with the conversation so far as its first message. The app uses a plain grey palette with a near-black accent, and each pane is framed in its agent's color. A bar along the bottom shows how much of the Claude Code, Codex, Grok Build and Antigravity subscription limits has been used, and the day and time each resets, and can keep the computer from sleeping while agents work (off by default).

## Why

Today's agent tools make you choose between two compromises.

- **Vendor apps** let you arrange sessions freely, but they only run their own vendor's agent.
- **Multi-agent ADEs** run every vendor's CLI, but tie the screen to a single worktree. You can't put a session from another project, or another worktree, next to the one you are watching.

Oyakata takes the good half of each.

## Core ideas

- **The session is the unit.** Each session knows which folder it runs in. A worktree is just one of its properties, not the container for your screen.
- **Every vendor is a first-class citizen.** Claude Code, Codex, Grok Build and Antigravity get the same tabs, splits, status display and (later) chat view.
- **Free layout.** Split the window any way you like and put any session in any pane, whatever project it belongs to.
- **Workbenches.** Save a named set of tabs and its layout for each kind of work, and switch between sets in one click. Switching changes only what you see. Sessions keep running in the background, and one session can appear in several workbenches.
- **Status you can read at a glance.** "Working", "needs your approval" and "done, waiting for you" are shown on the tab, in the message box and per workbench, in words as well as color.
- **One place for usage.** Subscription usage and remaining quota for each vendor, on one screen, where the vendor provides a way to read it.
- **Simple settings.** A short, grouped settings screen. No wall of options, and no JSON to hand-edit.

See [docs/requirements.md](docs/requirements.md) for the full list.

For high memory usage, logs, and problem reports, see [Troubleshooting on Windows](docs/troubleshooting.md).

For running agents in WSL, see [Using Oyakata with WSL](docs/wsl.md).

## How agents are run

Your agents, your subscriptions. Oyakata starts the official CLIs you installed and signed in to (Claude Code, Codex and others), as they are. Your sign-in stays with each CLI, and Oyakata never asks for an API key.

Claude Code and Codex can run in a terminal or as a chat, and either can continue in the other.

### Status hooks

To know whether a Claude Code session is working, needs approval or is waiting for you, Oyakata starts it as `claude --settings <file>`, where the file is generated for that session only. It adds HTTP hooks that post Claude Code's hook events to a local endpoint inside the app (127.0.0.1 only, random port, secret path). Your own `~/.claude/settings.json` is never changed, your own hooks keep running, and the file is deleted when the session ends. The `PermissionRequest` hook is how the chat view answers permission prompts: the app holds that request open until you click, while the same prompt stays in the terminal.

Codex sessions get the same status through Codex's own hooks. Codex only runs command hooks, so Oyakata writes a small relay script for each session that posts the hook's JSON to the same local endpoint with `curl`. The hooks, and Codex's trust record for exactly these hooks, are passed as `-c` options on the command line. Nothing is written to `~/.codex`, and your own and your projects' hooks are still checked by Codex as usual. Codex prints a startup note that `-c` options make it run without its shared background server; the session itself works as usual.

Grok Build reads hooks only from files, so the first time you start a Grok Build session, Oyakata installs `oyakata-status.json` and a relay script (`oyakata-status-relay.cmd` or `.sh`) in `~/.grok/hooks` (or `$GROK_HOME/hooks`). The relay posts to Oyakata only while the app runs: each running Oyakata writes its local endpoint to its own `oyakata-endpoint-<tag>.txt` beside it and deletes that file when it quits, and the relay posts each event to every such file. Without one, the relay exits at once and Grok carries on. Grok runs your own hooks only in folders you have trusted, and while you have such a hook it asks about folder trust in each new folder. To remove the hooks, delete the `oyakata-*` files there.

Antigravity has not been checked yet, so its status is estimated from the terminal: **Working** after you press Enter, and **Quiet** once the output has stopped for a few seconds. Quiet means the agent stopped; it may be done or asking you something. Grok Build sessions use the same estimate until their first hook arrives.

### Resume

Each session remembers its vendor's conversation ID and resumes it the next time the app starts (`claude --resume <id>`, `codex resume <id>`, `grok --resume <id>`). For Codex, the ID is read from the session file Codex writes under `~/.codex/sessions` (or `$CODEX_HOME/sessions`). **New conversation** in the pane header starts over in the same folder.

To open a local Claude Code conversation from your shell, close the conversation in that terminal, then run the Oyakata executable with `--resume-claude <conversation-id>`. Get the ID from Claude Code's `/status`. A conversation that is already open in Oyakata is shown in its existing tab.

## Install and update

Windows: run `Oyakata-Setup-<version>.exe`. It installs for your user only (no administrator rights) and adds Start menu and desktop shortcuts. The installer is not code-signed yet, so Windows SmartScreen asks the first time; choose **More info**, then **Run anyway**.

The installed app checks for a new version at launch and every few hours, and downloads it in the background. When it is ready, **Update x.y.z ready · Restart** appears in the top bar. Nothing restarts on its own: the update is installed when you quit Oyakata completely (closing the window leaves it running by its icon), or right away if you press the button. Your sessions run on through the restart and are taken up by the new version (their terminals run in a process of their own, apart from the app's files); after quitting completely, they resume when Oyakata starts again.

Settings → General → **Updates** shows your version and has **Check for updates**. **Update from** can point at a folder instead of GitHub Releases, for installers you build yourself with `pnpm dist` (the folder needs `latest.yml` next to the installer). Your installed copy then offers each new build the same way, and you choose when to restart into it. The folder is watched, so a new build put there is offered within seconds. A build can also carry its folder from the start (`pnpm exec electron-builder --win "-c.extraMetadata.updateFolder=<folder>"`), so the copy installed from it needs no setting. To install updates only from that button, turn off **When you quit: Install a downloaded update**.

## Platform

Windows first, then macOS and Linux.

## Development

Requirements: Node.js 22 or later and pnpm 10.

```bash
pnpm install
pnpm dev          # run the app with hot reload
pnpm test         # unit tests
pnpm typecheck
pnpm build
pnpm dist         # build the Windows installer into apps/desktop/dist (publishes nothing)
pnpm dist:mac     # on a Mac: an unsigned dmg and zip (Apple silicon and Intel); not tried yet
pnpm dist:linux   # on Linux: an AppImage; build node-pty first (see release.yml); not tried yet
pnpm e2e          # drive a build through every end-to-end check with Playwright (run pnpm build first)
pnpm e2e chat     # only some checks, by name
```

`pnpm e2e` runs the app off screen: no window appears, focus is never taken and the real mouse is not used, so it can run while you work. Screenshots go to `.scratch/e2e/`. It runs every `apps/desktop/e2e/*.e2e.mjs` in turn (a new check needs only its file), goes on past a check that fails, and lists those that failed at the end.

`pnpm dev` runs as **Oyakata Dev**: a separate data folder, its own window title and a **Dev** mark in the top bar. It can run beside an installed Oyakata, and it never checks for updates.

Releases: set `version` in `apps/desktop/package.json`, then push a matching tag (`v0.0.3`). The release workflow builds the Windows and Linux installers and adds them to a draft GitHub Release; the Mac that signs the macOS app adds its files with `pnpm --filter @oyakata/desktop release:mac:signed` (run from the repository root) (see the top of `.github/workflows/release.yml`). Once all are in, publish the draft, and installed copies find it. Run by hand, it only builds, for the systems chosen, and keeps the files with the run.

If the app fails to start because the Electron binary is missing, run `node apps/desktop/node_modules/electron/install.js` once.

The agent CLIs are not bundled. Install and sign in to the ones you want (`claude`, `codex`, `grok`, ...) so that they run from a normal terminal first.

Environment variables for development and testing:

| Variable | Effect |
|---|---|
| `OYAKATA_USER_DATA` | Use a separate data folder instead of your real one. |
| `OYAKATA_SCREENSHOT` | Save a PNG of the window a few seconds after load, then quit. |
| `OYAKATA_SCREENSHOT_CLICK` | Before the screenshot, click the button whose label starts with this text. |
| `OYAKATA_HIDDEN=1` | Keep the window off screen, out of the taskbar and unable to take focus (for automated checks). |
| `OYAKATA_UPDATE_URL` | Installed app only: check this server for updates instead of GitHub Releases (a folder with electron-builder's `latest.yml` and installer). |
| `OYAKATA_LANGUAGE` | Use this language tag as the system's (for example `en` or `ja-JP`). The e2e tests set `en`. |

### Comparing performance

`pnpm perf:compare --previous <release-tag>` builds the tag and `HEAD` in temporary Git working trees. Use `--candidate <ref>` to choose another commit or `--runs <count>` to change the default of two samples per build. To compare unpacked Windows distributions, give `--previous-exe <path>` and `--candidate-exe <path>` instead, pointing to the two executables in their unpacked directories. The comparison drives them through Node's debugger, which release builds do not open, so pack both with `-c.electronFuses.enableNodeCliInspectArguments=true`.

The comparison drives both builds through the same hidden fixtures, alternating previous and candidate samples. Before each sample, the test gate waits for 30 seconds below 35% CPU with enough free memory (8 GiB by default, or a quarter of memory on smaller machines). The table shows the medians and percentage changes and marks changes over 20%. It leaves the saved performance baselines in place.

### Layout

```
apps/desktop/        Electron app: main (processes, storage), preload (bridge), renderer (UI)
packages/core/       Sessions, workbenches and the layout tree. Pure functions, unit tested.
```

## License

[MIT](LICENSE). The agent icons are their vendors' trademarks and are not covered by it; see [THIRD-PARTY-NOTICES.md](THIRD-PARTY-NOTICES.md).
