# Features

What Oyakata does today, by topic. The [README](../README.md) has the short version.

## Window and layout

- On Windows the top bar is the title bar, with a ☰ menu at its left. The app reopens at the size and place you left it.
- Every pane shows its sessions as tabs, each marked with its agent.
- The lower left of a pane says where its agent works: the folder (hover for the whole path), whether that is the repository itself or one of its worktrees, and the branch checked out there. It is read again when a turn ends and when you come back to the pane.
- A workbench can be opened in a window of its own, and one you are done with for a while can be put to sleep, which stops its sessions and keeps their conversations (see [Workbenches](workbenches.md)).
- Drag tabs along a pane's tab bar to reorder them. Choose **Pin tab** from a tab's menu to keep it on the left. Pinned tabs keep their place when the workbench reopens, stay open when closing other tabs, and ask before closing individually.
- You can split the window freely (drag borders, drop sessions on pane edges), make the panes the same size at once (Ctrl+Shift+B), and switch workbenches without stopping them; a chat keeps where you were reading, and each workbench keeps the tab chosen in each pane and the pane in use, after a restart too.
- Keyboard shortcuts cover new sessions, closing, splitting, moving between tabs and opening the chips' menus (Ctrl+/ lists them), and a jump palette (Ctrl+J) goes to any session, those waiting for you first.
- The app speaks English or Japanese (Settings → General → Language, following the system by default).
- The app uses a plain grey palette with a near-black accent by default, and each pane is framed in its agent's color.

## Starting sessions

- **＋ New session** opens a page in a pane where you pick the agent (or a plain shell; other well-known agent CLIs found on this computer are offered too, and each agent can be given environment variables in Settings) and the folder, optionally type a first message with images or files attached, and start it as a chat or in the terminal, optionally in a new git worktree of its repository or one there already (a new one is removed with the session, after asking about changes not yet committed).
- The model, effort and permission mode a session was started with on the New session page are the agent's next new session's (a folder's own remembered mode comes first, see below) (the values in Settings → New sessions), and whether it started in a worktree of its own is remembered for that folder, so the New session page offers them again.
- The permission mode a session was started with is remembered for that folder and agent, and the New session page offers it again there (other folders get the mode the agent's last session started with, which is its default in Settings → New sessions). Starting with the default forgets it.
- The app shows whether each vendor CLI is installed and signed in. On the New session page, **Install** and **Sign in** open a terminal tab with the vendor's own command typed; you press Enter.
- When you choose Antigravity, **Update** appears if Google's CLI release for this platform is newer than the installed version. It opens a terminal with `agy update` typed for you to run.
- Each session can start with a chosen model, effort and permission mode, changed later from the chips at the bottom right of its pane, which name what the agent will run with (its own defaults included, such as "Default (Opus 5.5)", and the model an alias such as `opus` points to now) and follow changes made inside the agent (`/model`, `/effort`, `/fast`, the permission mode), with fast mode and a ring showing how much of the context is used (its menu compacts the conversation, or shows what fills it where the session is shown, chat or terminal).
- Shell sessions can use the shell and arguments you choose.
- A session whose folder is not there (moved, renamed, on a drive not connected) does not start elsewhere: it starts by itself when the folder is back, or you choose where the folder is now and its conversation goes on.

## Status and notifications

- Claude Code, Codex and Grok Build sessions show whether they are working, need approval or are waiting for you; Antigravity sessions in a terminal show an estimate from terminal activity (and start with the model, effort and mode chosen, continuing the folder's latest conversation after a restart); subagents an agent runs are listed under its session while they work.
- When an agent finishes or waits for you while you look elsewhere, the system shows a notification, the session turns bold as unread, and the taskbar button counts the unread ones.
- Sessions can be pinned to the top of the list or archived (stopped and put away, conversation kept).
- A session can start with no project: "No project" in the folder list gives it a folder of its own under `~/Oyakata/scratch`, outside the app's own data (kept when the session is removed). Such sessions are listed together under "No project".
- Clean up archived worktrees (menu): lists the worktrees archived for 30 days or more (or 7, 14 or 90, chosen in the window) that are clean and fully pushed, and removes the ones you select. The ones kept for uncommitted changes or unpushed commits are listed with the reason, and the last 50 cleanups are listed with what each did. A worktree whose pull request was merged with exactly the commit it holds (checked with the GitHub CLI) is marked in the list, and its local branch is deleted with it; other branches are kept.
- In each project, sessions with no exchange for a week are kept behind "Show more" (pinned, unread and busy ones stay). A session can also be put there from its menu; a new exchange brings it back.

## Chat

- Claude Code and Codex sessions run as a chat or in a terminal (a terminal one can also be shown as a chat, and either can continue in the other). The chat has Markdown tables and images (an image Codex made is shown above the answer, and a screenshot or image file a tool read as a thumbnail under its call), and Claude Code's permission prompts, questions and plan approvals, and Codex's permission prompts, can be answered there.
- Grok Build and Antigravity sessions can be started as a chat too, one with no terminal.
- Beside a message you sent, the rewind menu can also **continue in a new chat** (Claude Code and Codex): the conversation up to before that message is copied into a new tab with the message back in its box, and the original chat is kept as it is. Both chats use the same files.
- In a Grok Build or Antigravity chat, an image a tool made or read is shown as a thumbnail under its call, as in a Claude Code or Codex chat. A path such as `images/portrait.jpg` in a Grok Build reply opens the image it made.
- An image opens large over the app on a dark, see-through backdrop with no frame: the picture on its own, a close button at the top right, its name at the bottom left, `‹ 1 / 2 ›` at the bottom centre when there are several (the arrow keys step through them), and its size and zoom at the bottom right (a click on the zoom goes between the fitted and the actual size; the wheel zooms). Esc, Ctrl+W or a click on the dark closes it.
- In the chat you can attach images and files (an agent that says in its hello it takes no images is told so as you attach one, and gets the file's path instead; the box also says, before you send, when a picture is too large to go as it is or a pasted file too large to attach), pick commands (Claude Code's everyday ones included), skills and files with `/` and `@`, send a queued message while Claude Code or Codex works, without stopping it, or interrupt and send in Grok Build or Antigravity (by default Enter sends a message into the running turn when the agent can receive it, and queues it otherwise. Queued messages keep their files and can be edited, reordered or cancelled with × until the turn ends; Settings → Agents chooses whether such a message waits for the turn or goes into it where the agent takes one, and Ctrl+Enter does the other for that message), quote part of a reply by selecting it, and click a file path in a reply to open it, an image in a viewer inside the app (while the agent waits for a choice in its own menu, the chat says so instead of sending into it).
- A **side chat** in a Claude Code or Codex chat (Ctrl+;, or `/btw` and a question) asks about the session without the question or its answer entering the main conversation, and **Ask in side chat** beside text selected in a reply asks about that text.
- A goal set with `/goal` in a Claude Code or Codex chat (the agent keeps working across turns until it is met) shows in one row above the message box while there is one: how it stands, its words (a click shows them all, with what Claude Code's last check of it said), and Edit and Clear, with Pause and Resume for Codex. Its words are changed in the row, so a message being written stays in the box. Each step of a Claude Code goal (set, not met yet, met, cleared) is a line in the conversation, as Claude Code shows them.
- A run of tool calls folds into one row, a finished turn keeps just its answer, the agent's to-do list sits above the message box, and the files a turn changed are listed with their line counts and diffs, which show line numbers and step from change to change (F7, Shift+F7); Mermaid code blocks in a reply are drawn as diagrams.
- **Hand off** continues a Claude Code or Codex conversation with another vendor's agent, in the same folder. The new session opens in an empty pane, or in a new tab next to the first one, and is titled `<title> → <agent>`. Its first message is the conversation so far with a short note on how to carry on, in English, and shows in its conversation as a message sent to it. The new session takes over the permission mode the first was set to (the most permissive of its own that does not go beyond it), and a hand-off asked for while the first agent is answering goes through once its turn ends.

## Terminal

- In a terminal, Ctrl+F searches its output, and Ctrl+click opens a web address or a file it names (a file that could run is only shown in its folder).
- On Windows, Ctrl+C in a terminal copies the selected text, and with nothing selected it interrupts the running program.
- A terminal whose mouse or keys act oddly (a program that crashed can leave input modes on) is put right from the tab's right-click menu, **Terminal → Reset terminal**: the modes are cleared and the program is asked to draw again, while the agent and its conversation keep running.

## Git and GitHub

- A pane shows the branch its folder has checked out (or where it is, with none).
- A pane working in a worktree shows its changes as `+N −M` in its header; a click (or Ctrl+Shift+D) opens a Changes panel beside it with what is not committed yet and what the branch has committed since the main line, each file's diff in place.
- A session working on a branch with a GitHub pull request shows its number in the color of its state (open, draft, merged, closed), and its right-click menu opens the pull request or changes its open or closed state after confirmation. **Show pull request** opens it inside the app, with tabs for its conversation (reviews, comments and comments on lines), its commits, its checks and the files it changes, each file's diff opening in place. From the same menu you can ask people in the repository to review it, and merge it in a way the repository allows; the merge goes through only if no commits arrived since you opened it, and the branch is kept. The dialog remembers the selected merge method for each local repository. It prefers a merge commit when there is no saved choice or that choice is no longer allowed. While required checks or reviews hold it back, you can turn on GitHub's auto-merge there instead (if the repository allows it), and turn it off again; a clock beside its number shows it is waiting. The menu also lists issues in the repository. These actions use the GitHub CLI.
- A new worktree can start on a new branch, on a branch that is there, or on the branch of a pull request. When the base branch cannot be fetched, the new worktree starts from the copy fetched earlier, and the session says so. A project can have a setup command that runs in each new worktree, typed in the settings or carried by the repository in an `oyakata.yaml` (shown and allowed first).
- In the Changes panel you can stage, unstage or discard changes, commit, push, and open a pull request. A note written on a line of a diff is kept, and the notes are sent to an agent together, as one message. A merge conflict is shown there and can be handed to the agent to resolve. In a Claude Code session, **Write a draft** fills the commit message, or the pull request title and description, from the changes; you read and edit it before anything is committed or posted.
- When an agent in a Claude Code session needs a key or a password only you can give, it asks with a private card in the chat (**Save securely** or **Decline**): the value goes to a file only you can read and the agent is told just the path, not the value. The card is shown only for a session in the chat view. The file is removed when the session ends or after a day.
- A Claude Code session shown as a chat can also show you a figure or a table: the agent gives its `show_html` tool a small page of HTML, and it is drawn in the chat, titled, in a frame that runs no scripts, opens no links and loads nothing from the network (an image goes in as a `data:` address). It is part of the conversation, so it is there again when the session is opened later.
- Beside a session's open pull request, a mark says how its checks went, and **Fix failing checks** puts what failed in the session's message box for you to read and send.
- **Auto-fix**, in the same menu of a chat session, lets its agent answer by itself: the failing checks (with the ends of their logs) and new review comments from the repository's owner, members, collaborators and bots (not from the account the app works as). A message is sent only while the agent is waiting, a failure only once, and at most five messages for a pull request. The message box is left alone. It is on for the running app only: turn it on again after a restart.
- The git commands the app runs to look at a repository do not run commands its settings name (such as a file system monitor or a diff converter).

## Files, history and the browser

- The right sidebar (Ctrl+Shift+L) has the files of the pane's folder, its changes, and the past conversations of Claude Code and Codex, to search and resume.
- Files open as tabs in an editor, with a preview for Markdown, HTML, tables and notebooks, and PDFs open in the app. An open HTML preview reloads by itself when its file is rewritten. Ctrl+P finds a file and Ctrl+Shift+F finds text in the project's files.
- Open a local audio or video file from Files or a chat link to play, pause and seek in the app. MP3, WAV, MP4 and WebM files stream from disk.
- A web page can be a tab beside your sessions (**View → New browser tab**, or **Open in Oyakata** on a link). Parts of a page can be picked, noted and sent to an agent. A page that cannot be loaded says why, with a button to try again. A page wider than its pane can be shrunk to fit from the page menu (**Shrink wide pages to fit**), and the site remembers it.

## Scheduled tasks and the phone

- **Scheduled** starts an agent at set times, with a prompt, in a folder, while the app runs. A short check command can skip a run when there is nothing to do. Times are those of the computer's clock: when it is set forward, a daily or weekly time it skips runs that much later; when it is set back, a daily or weekly time shown twice runs once.
- With **Settings → Phone** turned on, a paired phone shows your sessions in its browser, to read a chat, send a message, answer prompts and start a new session (an agent, a folder you worked in lately, and a first message; the rest is what a new session has by default). It is reached through Tailscale, in your own tailnet only.

## Names and the `oyakata` command

- Scripts can use `oyakata session send --wait` to print the receiving turn's answer and distinguish success, failure and timeout by exit code.
- A session can be renamed from its tab (double-click, or Rename… on right-click), its tab shows the name given with Claude Code's `/rename` (and a name given in the app is passed on to Claude Code with `/rename` once it waits for input).
- A Grok Build or Antigravity chat's tab takes the title the agent gives the conversation, until you name the tab.
- An agent can rename its own session or workbench with the `oyakata` command available in every session's terminal; with it an agent can also start a new session beside its own (`oyakata session new`, never with a looser permission mode than its own, and none looser than asking from a plain shell) or ask another vendor's agent a question and read its answer (`oyakata ask`, which only reads, in the session's folder).
- A program a session started that keeps running while the app starts again (a script left watching in the background, say) can still use the `oyakata` command once the session runs again: when nothing answers at the address it was given, the command sends to the port the app is on now, which the app keeps in its data folder, and the app takes the token the program was given as its session's still (it keeps only a one-way hash of each session's latest tokens, so a session cannot read another's).

## Running in the background

- The sessions' terminals, and the endpoint the agents' hooks and the `oyakata` command report to, run in a separate session host process. On Windows the host runs on a Node runtime of its own, from a copy outside the installation folder, so an update can be installed while it runs on with its sessions.
- When the session host gets stuck, **Restart session host** in the Resource manager (☰ → View) restarts it while the app keeps running. Every session it ran stops and starts again, continuing its conversation; one cut off mid-turn is asked to carry on, and messages held for it wait for it.
- What the sessions run, and everything it starts in turn (an agent's builds, tests and installs), runs below normal priority, and on Windows on three quarters of the processors, so that the computer stays responsive while agents work: they still use all the time the rest of the computer leaves, but a quarter of the processors is always free for the person using it. The app's own windows keep the usual priority.
- Closing the window leaves the app running by its icon in the notification area, with its sessions, notifications and keeping awake; **Quit completely** (from the icon or the ☰ menu) ends it. Quitting while an agent works asks first. On Linux, closing the window quits.
- Claude Code and Codex sessions resume their conversation after a restart, and one that was cut short mid-turn is asked to carry on.
- Installs on Windows, or runs as an AppImage on Linux (experimental), and updates itself (see [Install and update](install-and-update.md)).

## Usage and settings

- A bar along the bottom shows how much of the Claude Code, Codex, Grok Build and Antigravity subscription limits has been used, and the day and time each resets (Claude Code's own `/usage` is asked now and then, while a window is in front, and when you press refresh; it adds a model's weekly limit and works before any session has replied), and can keep the computer from sleeping while agents work (off by default).
- A grouped, searchable settings screen covers the light or dark theme and accent color, fonts, notifications and defaults for new sessions. Its Terminal group includes text and cursor appearance, color themes (including imported themes), scrollback and clipboard access.
- **Help → Save diagnostic bundle…** collects what is useful for a problem report.
- **Settings → Agents → Project tools** shows how each of Claude Code's MCP servers stands in a folder (connected, sign-in needed, failed), and adds, removes and signs in to servers through the CLI's own `claude mcp` commands; one declared in the folder's `.mcp.json` can be turned off for you only. Checking starts each server, so it runs when you press the button.
- Usage counts, a few documented daily totals and an hourly sign of use, can be turned off in Settings (see [Usage counts](telemetry.md)).
- Behind a company proxy: the app follows the system's proxy settings, and on Windows also `HTTPS_PROXY`, `HTTP_PROXY` or `ALL_PROXY` (with `NO_PROXY` for hosts to skip) when one is set, for update checks, usage counts, the usage bar and the in-app browser. Agents started in a session read the same variables themselves.
