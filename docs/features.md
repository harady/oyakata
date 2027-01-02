# Features

Oyakata is a desktop app that runs Claude Code, Codex and other coding agents side by side. A session pairs an agent with a working folder, and a workbench brings the sessions for one job together, even across projects.

- [Starting sessions](#starting-sessions) — Choose an agent, an account and a folder.
- [Chat](#chat) — Send files, answer questions and review what changed.
- [Terminal](#terminal) — Work at the command line or switch to chat.
- [Window and layout](#window-and-layout) — Arrange sessions side by side and save the layout.
- [Status and notifications](#status-and-notifications) — Find the sessions that need you.
- [Files, history and the browser](#files-history-and-the-browser) — Open files, resume a conversation or mark up a page.
- [Git and GitHub](#git-and-github) — Work on a branch, inspect changes and merge a pull request.
- [Names and the `oyakata` command](#names-and-the-oyakata-command) — Help agents find each other and track work.
- [Bots](#bots) — Give a recurring job to an agent that remembers its role.
- [Scheduled tasks and the phone](#scheduled-tasks-and-the-phone) — Run work on a schedule and check in from your phone.
- [Running in the background](#running-in-the-background) — Know what keeps running when you close the window.
- [Usage and settings](#usage-and-settings) — Check limits and customize the app.

## Starting sessions

[Getting started](getting-started.md) walks you through installation and your first conversation. On macOS, use Command for the Ctrl shortcuts on this page.

### Choose an agent

- On the **New session** page, choose an agent and a folder. To start another session, click **＋** on a pane's tab bar or press Ctrl+N.
- Open that page for a folder from outside: [start Oyakata with the folder](how-agents-run.md#open-a-folder-from-outside), or run `oyakata open <folder>` in a session. Nothing starts until you send a message there.
- A link on a web page or in a document can open that page with a message written in it: see [Links that open a new session](how-agents-run.md#links-that-open-a-new-session). Read the message before you start: anyone can make such a link.
- A New session page with a task typed on it, or made with a workbench in the same shape as another, is there again after Oyakata restarts. Files attached to it are not kept.
- **Install** and **Sign in** open a terminal with the agent's own command ready for you to run. A line above it says what to press and brings you back to the New session page; once the step has worked, the terminal is archived. [Supported agents](agents.md) lists the options for each agent.
- Choose an agent that is not installed yet, under **Other agents**, to get **Check again** and, where its maker's are known, a setup guide and an **Install** button.
- If Oyakata finds just one of Claude Code, Codex, Grok Build and Antigravity on first launch, it selects that agent. Change the default in **Settings → New sessions**.
- Choose whether sessions start as a chat or in a terminal, for all agents in **Settings → New sessions** or for each one in **Settings → Agents**.
- Start a chat or a terminal session with any of the [supported agents](agents.md#the-agents), where a table says which of the two each one offers. For a chat marked **beta** there, the notes under the table say how to set it up and what still needs a terminal session.
- With OpenCode 1.19.6, use the terminal or update to 2.6.1 or later for chat.
- Run an agent of your own that speaks ACP as a chat (beta) by giving it a [chat command](agents.md#an-agent-that-is-not-listed). The chat offers only the models, modes and commands the agent names.
- Type a first message, optionally with images or files attached, or start with an empty conversation.
- Send the same first message to up to six agents at once: point at another agent on the **New session** page and choose **+ Also send**. Each starts as a chat in a new worktree of its own, one after the other, side by side on a new workbench.

### Choose where to work

- Choose a project folder or a separate Git worktree to keep changes on different branches apart. See [Git and GitHub](#git-and-github) for setup options.
- Choose **Folder over SSH or in WSL…** (beta) to work in a folder on another computer, or in a WSL distribution. The agent runs there; see [Working on another machine](another-machine.md).
- When the connection to a machine over SSH is lost, Oyakata connects again by itself and takes up what still runs there. It starts no agent and sends no message again; see [When the connection is lost](another-machine.md#when-the-connection-is-lost).
- Start a session on another machine in a worktree of the repository there, an existing one or a new one (beta). Removing the session deletes the one made for it, after the same questions as here; see [Work in a worktree there](another-machine.md#work-in-a-worktree-there).
- See what changed in a session's folder on another machine in the **Changes** panel (beta), and stage, commit and push it there with that machine's git; see [See what changed there](another-machine.md#see-what-changed-there).
- See the pull request of a session's branch on another machine, with its checks and comments (beta), read with the `gh` of this computer. Before any of it goes to the agent there, Oyakata asks whether it may; see [See its pull requests](another-machine.md#see-its-pull-requests).
- Read the files of a session's folder on another machine in the **Files** panel and the editor (beta). A file that its chat or terminal names opens there too, and **Download…** saves one on this computer; see [See the files there](another-machine.md#see-the-files-there).
- Open a session's folder on another machine, or one file of it, in VS Code or Cursor on this computer (beta). The editor connects there by itself; see [See the files there](another-machine.md#see-the-files-there).
- Use a few `oyakata` commands in a session on another machine (beta): rename it, say what it is doing, and list and send to the sessions on that machine only; see [The `oyakata` command there](another-machine.md#the-oyakata-command-there).
- Open a `localhost` link of a session over SSH to see the page its server there shows, in your browser here. Oyakata leads a port of this computer to it only once you open the link; see [Open a page served there](another-machine.md#open-a-page-served-there).
- Sign in from a command on a machine over SSH that waits for your browser, as `codex login` does. Open the link it prints, and the browser gets back to the command there; see [Open a page served there](another-machine.md#open-a-page-served-there).
- For a question unrelated to a project, choose **No project**. The session gets a folder under `~/Oyakata/scratch` that stays when you remove the session. Oyakata made it empty, so a chat there starts without asking whether you trust it. If you put files in it before the first message, or replace the folder, the chat asks as in any other folder.
- To start from a repository that is not on this computer yet, choose **Clone from URL…** and enter an https or ssh address and the folder to put it in. Oyakata clones it and chooses the new folder. The folder can be [on another machine or in WSL](another-machine.md#clone-a-repository-there), where the Git installed there does it.
- While cloning, Git never asks a question (its own message is shown instead), and a password in the address is hidden and not kept in the clone. **Cancel** removes only the folder it made.
- If a folder goes missing, the session waits until it comes back. If you moved it, point the session to its new location.

### Accounts and defaults

- Add another Claude Code or Codex account in **Settings → Agents** and choose it when starting a session. Each account keeps its own sign-in, settings and conversations in a separate folder.
- Oyakata remembers the account you last chose for each project and agent, and offers it again there. The page shows which account a session will use before it starts; on another machine, that machine's own is used and none is shown. A session that an agent starts with `oyakata session new` uses its caller's account, or, for another agent, the one remembered for the project.
- Copies of a session keep its account, and **Generate with AI** uses it too. A scheduled task has an account of its own, chosen on its page: a new task starts with the one remembered for its project, and tasks made before keep the default account. A session started from a phone has the same choice on its page there.
- **Hand off** starts the other agent with the account a new session in the folder would use. Where that agent has more than one, its name is in the list you choose from.
- Choose a model, effort and permission mode where supported. Oyakata offers those choices again the next time you start that agent.
- Oyakata remembers your permission mode for each folder and agent. Plan mode and changes the agent makes itself do not override that preference.
- When Settings do not allow skipping permissions, Claude Code is not started if its command would run it in Bypass permissions, and is stopped if it reports running in it anyway. The permission chip says why.
- If Claude Code reports that your sign-in is about to expire, a banner shows the date and offers **Sign in**.
- When an update is available for Claude Code, Codex or Antigravity, **Update** opens a terminal with the update command ready to run.

## Chat

### Send a message

- With Claude Code, Codex, Antigravity or Grok Build, type `/plan` followed by your request in a local desktop chat started without a terminal. Oyakata waits for plan mode before sending the request. If the switch fails, the message stays in the box. A custom Claude Code command named `plan` takes precedence.
- In a Codex chat started without a terminal, `/new` starts another conversation in the same session, and `/init` has Codex write an `AGENTS.md`. The conversation you leave stays in **History**.
- Press Up in the empty message box to bring back what you sent before, one message at a time; Down comes forward again. Words you are typing are left as they are.
- Type `/` for commands and skills (in Codex, `$` for skills alone), `@` to find a file or another session (its name goes in with the command that reads it, so the agent reads the conversation only when it needs to), or `#` to pick a pull request or issue of the repository (on the computer; its address and title go in). You can also attach files and images directly in the [message box](chat.md#attach-files-and-images).
- On the desktop, choose `/export` to [save a conversation as Markdown](chat.md#save-a-conversation).
- When a message holds what looks like an API key, a line above the box says so and **Remove** takes it out, on the computer and the phone; you can still send it ([which keys it knows](chat.md#send-a-message)).
- If the agent cannot accept an image, Oyakata tells you when it will send the file path instead.
- A picture an agent writes into its reply by its path in the session's folder is shown in place; press it to see it larger ([pictures in a reply](chat.md#pictures-and-videos-in-a-reply)).
- A video an agent writes into its reply as an image of a local file plays in place, with its controls and never by itself. Pause it and choose **Annotate** to mark a frame for the agent ([videos in a reply](chat.md#pictures-and-videos-in-a-reply)).
- Select part of a reply to quote it in your next message. Click a file path in the reply to open the file.
- With Claude Code or Codex, press `Ctrl+;` or type `/btw` to ask in a side chat at the right, and go on asking there, outside the main conversation. Antigravity also supports `/btw` in chat.

### While the agent works

- The short notes Claude Code gives between its calls, saying how the work goes, show in the chat as it works and fold with that work once it has answered. To see summaries of its thoughts instead, right-click the chat's tab and choose **Thinking summaries** or **Verbose**: they show from then on.
- By default, Enter adds your message to the current turn when the agent can take it. Otherwise the message waits in the queue.
- Edit, reorder or cancel [queued messages](chat.md#send-while-the-agent-is-working). Attachments stay with their messages.
- With Claude Code or Codex, you can send a queued message into a running turn without interrupting it.
- With Grok Build or Antigravity, **Interrupt & send** stops the current step to send queued messages.
- If a turn fails, unsent messages stay in the queue. Choose **Resume** to send them or let the next successful turn release them.
- Queued messages are kept when [Oyakata restarts or its window is closed](chat.md#send-while-the-agent-is-working). If the session ran on, they go as its turn ends; if it was stopped, they wait for you.
- A message the agent had not read when Oyakata closed is [shown as not delivered](chat.md#send-while-the-agent-is-working), and its session is marked unread. You can put it back in the box, including a message sent from your phone. For messages between sessions, only the sender gets a notice.
- Use `/goal` in a Claude Code or Codex chat to keep the agent working toward a goal across turns. Edit or clear the goal above the message box, or pause and resume it in Codex.
- Use the controls at the bottom of the pane to change the model, effort or permission mode. For Codex models with speed options, choose one under **Speed**.
- The model menu lists the newest model of each family and keeps older ones under **Other model**.
- In the model menu, for Antigravity, whose default model changes on its side, **Default** shows the model its last new chat opened with.
- Codex's **∞ persistent** effort can keep it working for hours and use a large share of your allowance.
- To let a session that has started work in one more folder, choose **＋ → Add working folder…** in its chat. You are asked to trust the folder, and it stays with that session, not with the project; a fork of the session, its copy in a terminal and a hand-off from it get it too. Take it away from the list of folders at the lower left of the pane. A Claude Code chat without a terminal gets it at once; Codex, and agents that say they take more folders, are started again once the turn has ended and resume the conversation. A Claude Code terminal is given `/add-dir` instead, and Grok Build's chat cannot take one.
- The context ring shows how much of the context window is in use. In Claude Code and Codex you can also compact the conversation from its menu.
- Open the ring in a Claude Code chat without a terminal to see what takes up space. In Claude Code with a terminal, **See what fills it** runs `/context`, whose report shows in the chat too. The report stays in the conversation, so it takes up some of the context.
- In Claude Code, the ring and its menu count against the size it compacts within, as its own screen and `/context` do, which can be smaller than the model's full window. With a terminal, that size is worked out from the share Claude Code reports, so the menu says "about". Until it is known, the full window is used.
- In a Grok Build chat, choose Plan mode to have the agent propose changes without making them.
- In Grok Build and Antigravity chats, unrecognized slash commands stay in the box for you to edit.

### Answer a prompt

- Answer permission requests in the chat, for **Yes** also with **Enter** from the empty message box. Claude Code also shows questions and plans for you to approve.
- Approve a plan in a Claude Code chat with no terminal and it goes on in the mode it ran in before planning, when that was **Auto** or **Bypass permissions**. Its card says which.
- When an [MCP server](settings.md) asks you something in a Codex chat, or a Claude Code chat with no terminal, its card names the server and takes your answer, or shows the address of the page it wants opened. You can also decline, or close the card without an answer.
- When Codex asks to edit files, the card shows which files and the diff.
- What you have picked or written on a card stays while you look at another tab or workbench, until the request is answered or taken back.
- When a subagent asks for permission, an answer or a plan review, its name appears at the top of the card if known. You can see it in chat, in **Your turn** and on your phone.
- **No** declines immediately. For Claude Code or a Codex terminal shown as a chat, use the arrow beside **No** to choose **Decline with reason**.
- With the chat focused and no draft, press 1 through 9 outside a text field to pick a question card option. If several answers are allowed, each key toggles a choice.
- Codex asks separately before retrying a command outside its sandbox. If you save a command prefix as a rule, it applies across Codex chats and folders.
- A Codex [chat](chat.md) shows warnings for its conversation and project once, leaving out notices about computer-wide settings.
- When Claude Code leaves out a settings file because of a mistake in it, its chat names the file and says what is wrong. See [A mistake in Claude Code's settings](chat.md#a-mistake-in-claude-codes-settings).
- A new Codex chat in a folder you trust starts in **Workspace** when neither you nor Codex's settings name a permission. See [Choose the model, effort and permission mode](chat.md#choose-the-model-effort-and-permission-mode).
- On Windows, **Set up** above the message box of a Codex chat has Codex set up the sandbox it needs to write in a folder without asking each time. See [Set up Codex's sandbox on Windows](chat.md#set-up-codexs-sandbox-on-windows).
- A Codex chat uses the settings of a folder you trust (`.codex/config.toml`), such as its MCP servers, within the permission chosen for the chat. See [A folder's settings in a Codex chat](chat.md#a-folders-settings-in-a-codex-chat).
- When Codex leaves out a hook until you review it, its chat says so, and **Review hooks** shows what each one runs, with **Trust** beside it. See [Hooks in a Codex chat](chat.md#hooks-in-a-codex-chat).
- In a Claude Code chat, **Save securely** on a private request saves a secret to a temporary file. The agent receives its path.

### Review the answer

- Drag the scrollbar to jump to a different part of a long conversation. Ctrl+F searches the chat.
- In a chat, the marks at the right stand for the messages you sent: point at them and the message pointed at shows beside the pointer, the wheel steps to the next one, and a press goes back to it, however far. See [chat](chat.md).
- Read tables, diagrams, formulas and folded `<details>` sections in replies. Expand a group of tool calls to see the steps behind an answer.
- In a Codex [chat](chat.md), an MCP tool that reports progress shows its latest update while it runs.
- Open the row of a command while it runs in a Claude Code or Codex chat to see what it has written so far. See [the chat guide](chat.md#reply-to-part-of-an-answer).
- An MCP tool that needs your permission asks in a Codex chat too, with the server, the tool and what it is given. Allow it once, or for the rest of the session.
- Inspect each turn's changed files and diffs, including edits an ACP agent reports with a diff. Press F7 or Shift+F7 to move between changes.
- Hover over a local PNG or JPEG path in a reply for a preview when the file is small enough and inside the session folder.
- Open an image to zoom in or step through several images. In a chat, choose **Annotate** to mark points or boxes and **Add to message** to include the marked copy and notes.
- Drag an image from a chat into another message to share its file path. The message you sent [shows the picture](chat.md#attach-files-and-images), and the agent gets the path.
- Claude Code can show a small HTML page in the chat or a preview tab. The preview blocks scripts, links and network requests.

### Try another approach

- In a Claude Code chat, **Rewind to here** on a message you sent takes back the conversation, the code or both. Before it puts the code back, it lists every file that changes and asks, as your own later changes to those files go too; for files on this computer, **Undo file changes** brings them back for 7 days.
- Where you can rewind, **Fork from here** opens a copy just before the selected message, with the text ready to edit. Both conversations use the same files.
- **Edit message** sends the revised text from that point in the same tab for Claude Code or a new tab for Codex. Files and drafts stay as they were.
- In Antigravity, `/fork` copies the conversation into a new tab. Grok Build cannot copy a conversation.
- In a Claude Code chat, **Undo** after `/clear` restores the conversation until you start the next one.
- Under **Project tools** in the settings, a folder's instruction files (`AGENTS.md`, `CLAUDE.md` and the like), those for every project and Claude Code's memory for the folder open from one list. [Settings](settings.md#agents) has the details.
- **Hand off** sends the conversation so far, with the latest images you gave in it (up to five), from Claude Code, Codex, Grok Build, an Antigravity chat, or any chat run over the Agent Client Protocol (ACP) to another vendor's agent in the same folder. The new session gets the same permissions or fewer; while the agent is still answering, a line over the session says the hand-off waits for the turn to end, with **Cancel**.

## Terminal

- Right-click **＋**, or an empty pane, to open a terminal in the folder or a browser tab. You can also start a shell session with your choice of shell and arguments.
- For Claude Code or Codex started in a terminal, Ctrl+Shift+F11 switches between the terminal and chat views of the same session.
- From a Claude Code or Codex chat started without a terminal, [Continue in terminal](chat.md#move-between-chat-and-terminal) opens a copy in a new tab.
- Ctrl+F searches terminal output. Ctrl+click opens a URL, or a file path in the built-in editor at its line; right-click opens the file in another app.
- Right-click a file path in a chat or terminal and choose **Open in** to use an installed editor. A path such as `src/app.ts:12:5` takes you to the line and column.
- On Windows, Ctrl+C copies selected text or interrupts the program when nothing is selected.
- If the mouse or keys stop behaving normally, right-click the tab and choose **Terminal → Reset terminal**. The agent keeps running.

## Window and layout

### Arrange a workbench

- Save a layout under a name and switch [workbenches](workbenches.md) in one click. Sessions keep running and can appear on several workbenches.
- Drag a tab to a pane's edge to split the pane. Drag borders to resize panes, double-click one to even the panes along it, or press Ctrl+Shift+B to make them all equal.
- To move a pane, drag the space beside the **+** in its header. Drop in the middle of another pane to swap places, or at an edge to move it there; the middle says which before you let go. Dragging a tab still moves just that tab.
- Collapse a stacked pane to its header or **Maximize** one pane to fill the workbench. Sessions in the other panes keep running.
- Open a workbench in its own window, or drag a single tab out. Closing a detached tab's window puts the tab back where it was, in its own pane if it had one.
- Send a tab to another workbench, or a new one, without leaving yours: right-click it and choose [**Move to workbench**](workbenches.md#move-a-tab-to-another-workbench). Or drag it: held over a workbench in the sidebar, it opens, and you drop the tab where you want it.
- Drag workbenches into your preferred order or sort by name or last use.
- Put a workbench to sleep to stop its sessions and keep their conversations. Sessions shared with another awake workbench keep running.
- Make a new workbench [in the same shape](workbenches.md#make-another-in-the-same-shape) as another: the same panes, with each folder and agent chosen for a new conversation.
- Archive a workbench when its job is done, and find it by its name and day under **Archived**. Restored, it comes back with its sessions, panes and tabs [as you left them](workbenches.md#archive).
- Move a workbench behind **Show more** to tidy the list while its sessions keep running. The row there shows how many replies or approvals wait.
- Gather workbenches under headings: right-click one and choose **Move to group**, or drag it onto a heading. Fold a heading to see how many it holds and how many wait for you; the one a window shows stays visible.

### Tabs and shortcuts

- Drag tabs to reorder them or choose **Pin tab** to keep one on the left. Pinned tabs stay open when you close the other tabs.
- Press Ctrl+Shift+T to reopen the last closed tab. Repeat to go back through earlier tabs.
- Press Ctrl+J to jump to a session by its title, branch or pull request (number or title), with those waiting for you first, or to a workbench by its name. When nothing matches, **Search past conversations** takes the words to the History tab, which looks in all conversations, their text too. Ctrl+/ lists [keyboard shortcuts](keyboard-shortcuts.md) and lets you change many of them.
- **View → Agent activity…** in the **☰** menu lists the sessions that are at work, wait for you or have something unread. Type to filter them.
- Press Ctrl+Alt with an arrow key (Cmd+Option on a Mac) to go to the pane on that side and write there at once.
- Press F6 (Shift+F6 to go back) to move the keyboard between the sidebar, the conversation, its message box and the side panel, as in a browser. A dialog keeps the keyboard, and so does a full-screen program in a shell.
- The lower left of the pane shows the folder, worktree and branch, and the name of the machine when it is [another one](another-machine.md). Click the folder to copy its path, show it in the file manager or open a terminal there.

## Status and notifications

- Check the tab or sidebar to see who is working, needs approval or is waiting for you. A turn that did not finish says **Limit reached** (your plan's usage limit) or **Failed**, until the next one goes through. When an agent reports no status, Oyakata [estimates it from terminal activity](how-agents-run.md). In a Claude Code session, or a Codex chat, a turn that failed because no reply could be got also has a line over it with **Continue**, which asks the agent to go on. Nothing is sent unless you press it. With words waiting in the box of a Claude Code or Codex terminal, **Continue** sends nothing and leaves the terminal to you.
- An agent at work that has not moved for 30 minutes says for how long, such as **Quiet 34m**, in the sidebar and on your phone. It may only be busy with a long command, so nothing is stopped or announced, and time your computer slept is not counted.
- Expand a session's subagents to see what each one did.
- If an agent needs you or finishes while you're elsewhere, or away from the computer, you get a notification and the session turns bold.
- To quiet one project, right-click its heading and choose **Mute notifications**. Its sessions send no notification, sound or phone alert; they still turn bold and show in **Your turn**.
- Under **Settings → General → Notifications**, choose the **Notification sound** and its volume, or keep your computer's own.
- **Send a test notification** there shows whether notifications arrive. When the computer refused the last one, a line says so ([what to do](troubleshooting.md#notifications-do-not-arrive)).
- The first time Windows or macOS refuses a notification that an agent needs you, a line at the top of the window says so, with **Open notification settings**. It is shown once and does not come back.

### Your turn

- Open **Your turn** in the sidebar to see pending approvals, questions and replies to your messages, oldest first. Answer one and the next opens.
- A turn you stop yourself reads **Idle**, not **Done**: it marks nothing unread, adds nothing to **Your turn** and sends no notification.
- When an agent stops running in the middle of your turn, a notification says so and its session waits in **Your turn**; your reply starts it again. Several that stop together share one notification, and one you stop yourself is not announced. A scheduled task's run that stops so waits there too: only the latest of each task, announced once until you have read it.
- A screen reader announces the names of other sessions that need your input or have finished a turn for you. Nearby changes are announced together, without reading the replies.
- **Mark as read** clears a finished reply from the list. Approvals and questions stay until you answer.
- A reply you answer here counts as read, and so does a session that only asked you something. An earlier reply you have not looked at keeps its session bold.
- Automatic work can leave unread messages without adding a turn for you.

### Organize the sidebar

- Pin a project or session to the top of the list. Less active sessions appear under **Show more**. **Move to “Show more”** puts one there until something happens in it, or until a time you pick: then it is back in the list, marked unread, and it also comes back before that when its agent finishes or asks for you.
- Fold all projects at once with **⚙ → Collapse all projects** beside **Projects**, and open them again there. A folded project still shows on its heading that a session in it needs you.
- Archive a session to stop it and keep its conversation.
- Just after you remove a session, **Undo** brings it back to the list and its tab, where it goes on with its conversation. A removal that deleted the session's worktree is not undone.
- Archive a project once all its sessions have stopped. It returns to the list when you restore it or start a session there.
- Ctrl+click to select several sessions, or Shift+click for a range. Right-click to remove the group or, if all have the same archive status, to archive or restore it.

## Files, history and the browser

### Files and history

- Press Ctrl+Shift+L to open the right sidebar for files, changes and conversation history. Ctrl+P finds a file, and Ctrl+Shift+F (or the magnifier beside the folder on the Files tab) searches project text when you press Enter, by case, whole word or regular expression too, and keeps the last results.
- The right sidebar shows the folder of the pane in use. A pane with none of its own, empty or showing a page, keeps the folder shown before, until you go to another workbench or close the tab it came from.
- A folder whose only content is another folder shows on one row, such as `src/main/java`, and splits again when something else comes into it.
- Open files in editor tabs and preview Markdown, HTML, tables and notebooks. HTML previews refresh when the file changes.
- A file or page opened while a session is in use goes beside it: into a pane that already holds files or pages, or else a pane split off once. With no room to split, it opens in the same pane, never over another session.
- Right-click a local file in **Files** and choose **Save as…** to keep a separate copy. Save any edits first and keep working in the original tab.
- Drag a file from the **Files** panel to your file manager, a web page or another app to give it a copy. Dropped on a chat it is attached, and on a terminal its path is written; folders, links and files on another machine stay in the app.
- Drop a file from the **Files** panel near the edge of a pane to split the pane and open the file there, as with a tab; in the middle of a page, a file or an empty pane, it opens there as a tab. Over a chat or a terminal the edge is narrower, and over a chat's message box the file is always attached.
- An image opened as a tab (with `oyakata open`, for example) shows its picture, and a GIF plays. Press it to zoom. An SVG has **Show source** too. A file outside the session's folder is not shown in a tab by itself: choose **Open in another app**, or **Show here** for an image or a text file on this computer.
- Press the name of a text file outside the session's folder in a chat to read it in a tab marked **Read-only**: only that file, which follows what is written to it and cannot be changed there. A file that may hold passwords or keys, by its name, is not shown.
- Press a link in a chat that another app opens, such as a note's or an e-mail address: Oyakata shows the app and the whole address, and opens it only when you choose **Open**. Links that open the system's settings or run something are plain text.
- Choose **Reply** under a message you sent to go on from it; your next message goes with it quoted. See [chat](chat.md).
- A CSV file whose cells are separated by semicolons or tabs, as spreadsheets write it where a comma is the decimal mark, is shown as a table too, and stays that way when a cell is changed.
- Change a cell in a CSV or TSV table preview: double-click it or press Enter or F2, then Enter keeps the change and Esc drops it. The arrow keys and Tab move between cells, and only the changed cell's text in the file changes, saved like any other edit.
- Drop or paste an image into a Markdown file in the editor to save it beside the file and link it.
- Find and replace in the file you edit with Ctrl+F and Ctrl+H, by case, whole word or regular expression. Comment, move, copy and delete lines, and type in several places at once, with [the keys most code editors share](keyboard-shortcuts.md#panes-search-and-changes).
- With **Format on save** turned on in Settings, Ctrl+S formats JSON, CSS, HTML, JavaScript and TypeScript files.
- Turn **Spell check** off in Settings to write without underlined words, in Oyakata and in the built-in browser.
- In a file tab's menu, turn on **Inline Git blame** to see who last changed the line you are on, when and in which commit.
- Go to where a name is defined, or see where it is used, in TypeScript, JavaScript, Python, Go, Rust, C# and Java files with F12 and Shift+F12. The session's folder is searched only when you ask, so nothing keeps running; see [the editor keys](keyboard-shortcuts.md#panes-search-and-changes).
- Select text in the editor or a preview and choose **Add to chat** to quote it with its filename and line numbers. You can review it before sending, also in a session shown as a terminal.
- Read PDFs and play local MP3, WAV, MP4 and WebM files in the app. A PDF opens again at the page, zoom and place where you left it, after a restart too.
- Search and resume past conversations of Claude Code and Codex (across accounts), Grok Build and Antigravity in **History**, by what was said in them too; those of OpenCode and Kimi Code can be found by title. The search shows the words around the match, and says when it could not look in them all. See [Searching past conversations](history.md).
- An agent can run `oyakata search "<words>"` to find how something was decided in an earlier conversation of the project. See the [command guide](cli.md#oyakata-search-words-options).
- While a machine (WSL or over SSH) is connected, **History** lists the conversations you had there without Oyakata too. See [Searching past conversations](history.md#conversations-on-another-machine).
- A conversation on another machine stays in **History** after you remove its session, and resuming it connects to that machine. See [Searching past conversations](history.md#conversations-on-another-machine).
- You can remove a conversation that no session holds. Claude Code conversations go to the Trash, while Codex conversations are deleted permanently.

### Browser tabs

- Choose **View → New browser tab** or **Open in Oyakata** on a link to view a page beside your agent.
- The first press on a web link in a chat asks whether links open in the built-in browser or the system one; change it later in [Settings](settings.md#browser).
- To run a dev server from `.claude/launch.json`, right-click a chat tab, choose **Terminal → Quick commands…** and select a preview. In a folder you have not trusted yet, it shows the command and asks first. Return to that chat to see each running preview and its address: the `url` of its configuration, or its port on localhost. A configuration with a `url` on this computer and no command opens the server you already run, and starts nothing. One that cannot be used is left out, with the reason; the others still work.
- For a running preview, choose **Open in browser**, **Stop** or, with several, **Stop all previews**. If you open a local preview before its server is listening, the tab retries a refused connection for up to ten seconds after launch. Stopping one closes its terminal and leaves other programs on the requested port alone.
- A page with unsaved changes asks before you leave it, close its tab or quit, as in other browsers. An agent working in the tab is told instead, and the page stays as it is.
- A site that asks for a user name and password itself (HTTP authentication) gets them from a panel that names the site. Oyakata keeps neither, and an agent working in the tab waits for you to answer.
- A Claude Code chat can open a page in a tab of its own, read it and the errors it prints, press and fill things. A card asks you for each site first; see [Privacy](privacy.md) for what it can and cannot do there.
- Pick elements on a page and send notes to an agent. **Include page details** adds each element's size, styles and HTML.
- Press **Adjust** on a note to try an element's text size, weight, colors and padding on the page. The values you tried go with the note, and the page is put back when it is sent or deleted.
- Choose **Browser options → Copy visible area as image** to copy the current viewport at the selected page size, without the toolbar.
- Use **Draw on the page** to annotate a screenshot with a pen, arrows or rectangles.
- Click the speaker on a tab to mute just that tab.
- [Memory Saver](settings.md#browser) frees memory from idle tabs after four hours out of view. Select a tab to reload its page at the same zoom and, where possible, scroll position.
- Switch workbenches without losing what you typed in a page, a video partway through, a download or a tab an agent uses: those pages stay loaded. The others load again when you come back.
- Choose **Shrink wide pages to fit** for a page wider than its pane. Oyakata remembers the choice for that site.
- A mouse's back and forward buttons over a web page go back and forward in that page; elsewhere they move between the conversations you visited.
- Zoom a page on its own with Ctrl and `=`, `-` or `0`, or Ctrl and the mouse wheel; the address field shows the zoom while it differs from the [default zoom](settings.md#browser) (click it to go back). Pages of one site shown side by side zoom together.
- Add browser profiles in Settings to keep cookies and site data separate for different accounts. Choose a tab's profile from its **⋯** menu.
- In [Settings](settings.md#browser), clear recent local pages by time range or choose **All time** to clear cookies, cache or site data across browser profiles.
- With your approval, a Claude Code chat can read a page, click buttons, fill fields and take screenshots. It leaves password fields alone and stops when you take over the tab.

## Git and GitHub

### Branches and worktrees

- Start in an existing worktree or create one on a new branch, an existing branch or a pull request branch. If fetching the base fails, Oyakata warns you when it uses an earlier copy. A worktree is checked out on every core of the machine, which makes it much faster on a large repository (a hundred thousand files took about 15 seconds instead of 26 on a hosted Windows machine); if you set `checkout.workers` in your Git configuration, your value is used.
- Right-click a Claude Code or Codex chat's tab or its row in the sidebar and choose **Change working location…** to continue the same conversation in a new or existing worktree, back in the repository's own folder, or [in another project](chat.md#move-a-chat-to-another-project). A new worktree can start with a copy of your uncommitted changes; see [Move a chat to a worktree](chat.md#move-a-chat-to-a-worktree).
- Move a Claude Code or Codex chat from this computer to one over SSH, or to WSL (beta): the conversation goes on there in a new worktree, with the commits and changes that were only here. What is sent is shown first; see [Move a chat to another machine](another-machine.md#move-a-chat-to-another-machine).
- Move a chat you moved there back to this computer (beta), always into a new worktree, with the commits and changes made there. The folders it was in stay as they are; see [Move it back to this computer](another-machine.md#move-it-back-to-this-computer).
- Add other folders to a project, such as the repository of its server, and the agents that start in it can read and change them too; a new worktree is made in each repository, side by side when they are in one folder. See [Other folders of a project](settings.md#other-folders-of-a-project).
- A new worktree gets the submodules your main folder uses, reusing what is already downloaded there. If one cannot be fetched, the worktree works without it and Oyakata tells you why ([how to fetch it yourself](troubleshooting.md#a-new-worktree-has-empty-submodules)).
- Define a setup command for new worktrees in the project settings. Oyakata asks before running one supplied by a repository's `oyakata.yaml`.
- Define an archive command that runs before a worktree is deleted, for example to stop its containers. If it fails, the worktree is kept and you decide.
- Click the branch name to copy it or open it on GitHub. Choosing another branch drafts a switch request for the agent, which you can review and send.
- Removing a session can remove the worktree created for it, which the session menu says beforehand, with a prompt about uncommitted changes, and about commits and stashes in its submodules that are on no remote. Files Git ignores are deleted with the worktree; the prompt names those that the repository's own folder does not have, or has with other content. Packages, build output, caches and logs (`node_modules`, `dist`, `*.log` and the like) are deleted without being named. Removing a session in an ordinary folder leaves the folder and branch alone.
- **Clean up archived worktrees** lists old, clean, fully pushed worktrees, on this computer and [over SSH or in WSL](another-machine.md), for you to select. Cleanup also deletes the local branch if GitHub confirms a merge at that exact commit.

### Review and publish changes

- Press Ctrl+Shift+D, or choose **Changes** in the right sidebar. The Changes panel follows the files as they are written and separates uncommitted edits from commits on the branch.
- Choose **↗** above an open diff in the Changes panel to open the file in the editor on the change you are looking at.
- In **Changes**, select a single commit to see its author, date and message above the changed files. Expand **Commit message** to read a long explanation.
- In a local Codex chat, choose **Review with Codex**. Under **Review scope**, pick uncommitted changes, a branch to compare against, a recent commit, or **Write instructions**. Choose **Start review** to get the result in the same chat.
- The branch name at the top of the Changes panel opens a searchable list to switch branches or create one. If another worktree holds the branch, select it to open that folder. You are asked first before switching while an agent is working in the folder.
- When Git refuses a switch because it would overwrite changes, open the target branch in a separate worktree or review all changes and commit them locally before switching. The commit is offered only when it takes every file in the way, so not for one Git ignores. It stages the listed files in full, and you can stop it while its hooks run. If the commit is not made, what was staged is as it was. Nothing is pushed. On returning to the original branch, choose **Undo last commit** in the commit dialog to continue editing.
- A changed HTML file in the Changes panel can be shown as its rendered pages, before and after side by side. They are drawn like the HTML preview, without scripts or network access, with the styles and pictures as they are now.
- Expand a submodule to see which files changed inside it, new ones with them, and each file's diff. They are staged and committed in the submodule's own folder.
- Expand a file to read its diff. In a line that changed, the words that differ stand out, as in every diff of the app. Mark the file viewed to collapse it. A new change to that file clears the mark.
- A diff at least 600 pixels wide can show its lines before and after side by side, with **◫** above it; a narrower one stays in one column.
- Added and removed lines are red and green, or blue and orange for those who do not tell red from green apart (**Diff colors** in Settings).
- Leave notes on a Markdown document as it is previewed, and send them together to the agent: point at a paragraph, a heading, a list item, a code block or a table and press **+** (with some of its text selected, that part is quoted). A note stays with its text when the document changes around it; one whose text was rewritten is listed at the top instead.
- Leave notes on diff lines and send them together to the agent. You can also ask it to resolve a merge conflict.
- Resolve a conflict yourself with **Compare and resolve** in Changes: choose a side, or both, at each place in the editor. See [Resolve a merge conflict](chat.md#resolve-a-merge-conflict).
- When the conflicts of a merge or rebase are resolved and staged, **Continue** in Changes carries it on with Git's own commit message. A file that still has conflict markers is asked about before it is staged or committed.
- Stage, unstage or discard edits, then commit, push and open a pull request from Changes, as a draft if you like. The main button suggests the next step.
- **Create pull request…** pressed before the push, or on the default branch, offers **Push…** or **Create a branch…** there.
- In a folder you have not trusted yet, commit, push, pull, merge, continuing a merge or rebase, and switching or creating a branch ask you first, once. Trust the folder and what you pressed goes on by itself.
- Under **Unstaged changes**, **Stage hunk** and **Discard hunk…** act on one place of a file. Discarding asks first, and leaves the rest of the file and what is staged as they are.
- **Stage all**, **Unstage all** and **Discard all…** act on every file listed, except those that still conflict. Discarding asks first and moves new files to the trash; **Undo** brings the other changes back for 7 days (on another machine nothing can be brought back).
- With **Last turn** chosen in a Codex chat on this computer, **Undo this turn's changes…** takes back the lines Codex edited and leaves yours; if you changed the same lines since, nothing is undone and the files are named. What shell commands changed is not undone, and **Redo** brings them back for 7 days.
- The description of a new pull request starts with the repository's template, if it has one, and **Open the pull request** shows the one just made in Oyakata.
- **Commit** with nothing staged lists every change, new files marked, for you to look through before **Stage all and commit**. If a file changes meanwhile, nothing is committed and the list is shown again. Changes not committed inside a submodule stay out of it: the dialog names the submodule, and you commit them in its own folder. **Push** names a submodule whose new commit is on no remote of it, as far as your copy knows, since nobody else could get it from the branch; you can push anyway. If the commit is not made, what was staged is as it was.
- The commit dialog says when the commit would have another email than your commits in the repository so far. Which one is used is Git's own setting: change it for one repository with `git config user.email you@example.com`, run in it.
- With no remotes, **Publish to GitHub** creates a repository under your signed-in GitHub CLI account and pushes the current branch. It defaults to private and keeps `origin` if you need to retry the push.
- With a repository elsewhere, such as GitLab, Bitbucket or your company's own server, or with no remote, you can commit, work on branches and in worktrees, and push and pull where there is an origin. Pull requests and issues are for GitHub only.
- After a push to GitLab, Bitbucket or another server that answers with a page for the branch's merge or pull request, **Open on …** opens it, from the phone too. Only a page on the server you pushed to is offered.
- Once the branch has an open pull request, **Create pull request…** is **Open the pull request**, and shows it in the app.
- On a non-default branch, **Amend last commit** updates an unpublished commit with staged changes or a new message. Leave the message blank to keep the original. When it cannot be told which branch is the default one, the dialog says how to record it.
- In the commit dialog, **Undo last commit** takes back a commit you have not pushed, on any branch. Its changes stay staged and its message returns to the box. A merge and the first commit of a repository cannot be undone this way.
- After a local history rewrite, **Force push with lease** appears in the push dialog only for a recognized rewrite on a non-default branch. Review the destination and commits before confirming.
- **Pull** only fast-forwards the branch. It stops if the incoming commits conflict with your uncommitted work.
- If **Push** or **Pull** stops because origin has different commits, **Merge from origin** brings them into your clean checkout. A recognized local rewrite hides this option so the old commits stay out. Resolve conflicts in **Changes** or abort the merge there. Push when ready.
- In a Claude Code or Codex session, **Generate with AI** suggests a commit message or pull request title and description for you to review. It follows the way the repository's latest commits are written, and its pull request template if it has one.
- What you write for a commit or a pull request in Changes stays when its dialog is closed, and after a restart, for that checkout and branch, until it is made. **Generate with AI** asks before it replaces it.
- If a Git hook blocks a commit or push, **Ask the agent to fix this** puts the output in your message box to review and send. If **Push** or **Pull** stops because both you and origin have new commits, the same button asks the agent to bring in origin's commits, without pushing.

### Pull requests

- With the GitHub CLI, browse repository issues from **GitHub** in a session's menu; its list of pull requests opens **Items** narrowed to that repository.
- Read an issue in Oyakata and choose **Start session** to put its link and title in a new first message. You can also type `#` in **New session** to pick an issue or pull request before sending.
- Signed in to the GitHub CLI with more than one account, a repository the active one cannot see is read with another that can. A comment, a review, a merge or another change to a pull request names the account it goes as first. The active account of `gh` stays as it is.
- A session in an ordinary folder of this computer shows the pull request of the branch checked out there, with the same menu but for **Auto-fix**, and follows when the branch changes. None shows on the default branch, or when the pull request comes from someone else’s branch of the same name.
- If the pull request found by a session's branch is not the one you mean, choose **GitHub → Link an issue or pull request…** in its menu and give a number or address. **Unlink** in the same window undoes it.
- The same menu item links the issue a session works on, whose number then shows in its row. **Unlink** takes it off.
- If you can change a pull request, **Edit** beside its description lets you update its title and description. If the text changed on GitHub, copy your draft before loading the newer version.
- The pull request number shows its state. **Open pull request** in its session's menu opens its description, reviews, comments, commits, checks and file diffs in Oyakata, with the comments on lines by thread under the code they are about.
- **Apply suggestion** in a line comment replaces the highlighted lines in your local copy of the pull request's branch. Save any edits to that file first. If the suggested code or the original lines changed, the file stays as it was. **Open Changes** shows the result for you to review and commit. On a phone you can read the suggested change.
- Tick a file under **Files changed** as you go through a pull request: it folds, the next one opens, and a count shows how far you are. The marks are kept on this computer (GitHub is not told), and one goes when what the file changes is no longer the same.
- When commits came after your last review of a pull request, **Since your last review** under **Files changed** shows only what they changed. If the commit you reviewed is no longer in the branch, it says so and shows all changes.
- **Write a review** in that view sends your own: comments on kept or added lines (drag the + over several, or press another + with Shift), a few words on the whole, and Comment, Approve or Request changes. All of it is shown before you press **Submit review**, stays a draft until then, and is held back if new commits arrived since you read the files. **Add a suggestion** in a comment's box puts in the lines as they are, for you to change to what you propose.
- **Resolve conversation** under a thread on lines marks it as resolved on GitHub, and **Unresolve conversation** takes that back.
- Request a review, close or reopen a pull request (under **GitHub** in the session's menu), or merge it using a method the repository allows. A manual merge stops if new commits arrive while its dialog is open. From the pull request’s own view, it also waits for you to look at any that arrived since you read its files or reviewed it.
- **Update branch** merges the pull request’s base into a clean local worktree when the branch is behind or has conflicts. Open **Changes** to resolve any conflicts with **Compare and resolve**, then push when ready.
- **Merge pull request…** is also in a pull request's view, for one you just reviewed: it needs no worktree or session of its own. On a draft it offers **Ready for review** first; then you can merge it in the same window.
- On the desktop, select **Delete … on GitHub after merging** to remove the remote branch after a manual merge. Oyakata remembers your choice per repository and keeps your local branch and worktrees.
- Where GitHub allows it, enable auto-merge while you wait for required reviews or checks. A clock shows that the merge is pending.
- When a run of checks finishes, the chat shows one line with its result (passed, or failed with the checks that did); choosing it opens the pull request. It goes when you write your next message or a new run starts.
- **Fix failing checks** puts the failures in your message box for review.
- **Auto-fix** sends failing checks, a conflict with the base branch (once per head commit, and not while you have stopped the agent) and new review comments to an idle agent, up to five messages per pull request; a wrench in place of the pull request's icon in the sidebar shows that it is on. Oyakata does it itself, even with no window open, and keeps it on across a restart until the pull request ends or you turn it off.
- Auto-fix accepts comments from owners, members, collaborators and bots, excluding your account.
- An agent that opens a pull request in another repository, or from another branch than its session's, can run `oyakata pr link <URL>` to show it, and how its checks stand, in the session's row. **GitHub** in its menu opens the pull request, and **Link an issue or pull request…** there unlinks it; see the [command guide](cli.md#files-and-checkouts).
- **Items** in the sidebar also lists the open pull requests of every repository your sessions work in (in a worktree or an ordinary folder), with your own and those that ask for your review: what needs work, what is ready to merge (and whether anyone reviewed it), what an agent is at work on, what waits, and drafts. Narrow the list to those awaiting your review or your own, find one by its number, title, author or branch, or choose one repository to see other people's open ones too. Open one to read and review it in Oyakata, go to its session, have its failing checks fixed or merge it.
- For a pull request there that no session works on, **Start session** opens the New session page set to a worktree on its branch, with a first message to look over. One from a fork asks whether you trust it at the commit it names, before anything on its branch is there for an agent to run, and starts from that commit or asks again.
- An agent can run `oyakata pr list` to see the open pull requests of all sessions, whatever repositories they are in, sorted by what each waits for: work, a merge, its agent, or checks and reviewers. See the [command guide](cli.md#files-and-checkouts).
- A bot's conversation can run `oyakata pr watch <number>` to be woken when the pull request's checks fail, someone reviews or comments, or it is merged or closed. A watch lasts 2 hours unless `--for` says otherwise (up to 7 days), and ends if someone else pushes to the branch.
- A scheduled task's **Runs** say what the session of its newest run is doing now, such as **Working**, **Needs you** or **Done**, beside **Open session**.
- Ask an agent to change a scheduled task ("make it 10 instead of 9"): `oyakata schedule edit` changes only what you name, and the task's history stays.
- Ask an agent in a chat to go on there at set times ("look at the new reviews here every morning"). A card in the chat shows when, what is sent and until when, and nothing is made until you choose **Create schedule**. Each time the message is sent in that chat, once the agent is free and nothing unsent is in the box. It stops after 30 days, when you archive or remove the chat, when the chat moves to another machine, or when you let the chat do more than when you confirmed.
- An agent can add `--on-pr <number>` to `oyakata schedule add` (with `--manual` to run only then) so a task also runs when that pull request's checks fail, someone reviews or comments, or it is merged or closed; what came is added to its prompt as written by others, and the wait ends with the pull request (or after 7 days).

## Names and the `oyakata` command

### Connect sessions

- Double-click a tab to name a session. Claude Code, Grok Build and Antigravity chats can use the agent's title until you choose one.
- With the [`oyakata` command](cli.md), an agent can name its session or workbench, list sessions and send messages to another session.
- `oyakata session new` starts a session alongside the caller with permissions no broader than the caller's, and with `--model` and `--effort` if you want other than the app's defaults. Sessions started from a plain shell must ask for permission or use stricter limits.
- `oyakata session new --worktree new` starts it in a new worktree; `--worktree-name` names that and its branch, and `--from` says which branch it starts from.
- `oyakata session new --split` shows it in a pane beside the caller, not as a tab behind it.
- `oyakata session new --cwd ssh://…` or `wsl://…` starts one [on another machine](another-machine.md) you have worked on, or says what stopped it.
- [`oyakata session archive`](cli.md#oyakata-session-archive-name-or-id) puts away a finished session that the calling session started. You can restore it from Archived.
- `oyakata ask` gets a read-only opinion from another agent in the same folder. It is asked with the account a session started from this one would have.
- `oyakata session send --wait` prints the answer and gives scripts distinct exit codes for success, failure and timeout.
- `oyakata session send --clear` clears a Claude Code session's or a Codex chat's conversation before handing it unrelated work, and refuses while something there would be lost. See [clearing for new work](cli.md#clearing-for-new-work).
- `oyakata file list` shows open files in the workbench, selected tabs and unsaved edits. It omits file contents.
- `oyakata terminal read <name>` lets an agent see recent commands and output in a terminal under its usual permissions.

### Track work

- Choose **Add item** in **Items** to note work of your own, with **Comes after** for the item it waits its turn behind. Nothing starts by itself, and **Mark as done** closes an item. **Edit…** on an open item changes its title and details.
- When the item before it ends, **Your turn** asks about the next one: **Start now** opens the New session page for it, **Later** leaves it in **Planned** as ready to start. A merged pull request asks whether its item is done.
- **Cancel item** takes an item out of the line: those after it come after the one before it, or after none. **Open again** on a closed item brings it back.
- An agent can use `oyakata item` to record a goal and track its progress. Open **Items** in the sidebar to see questions, linked sessions and a log for each item.
- Answer an item's question in **Items** or **Your turn**: choose an option or write your own answer to send it to the session that asked. **Open** shows that session with the question quoted in its message box, to talk about it first.
- A new question from an item notifies you as a session that needs you does, unless **Your turn** is open in front or the project is muted. Clicking the notification opens **Your turn**.
- Choose an open item's **Owner** to move it to another bot or take it yourself. Its links and log stay.
- A bot an item moves to is woken for it within its limits, and an answer to the open question goes to that bot. Taking an item yourself drops its open question.
- Choose **Start session** on an open item to open the New session page with its title and goal as the first message. Nothing starts until you send it; the session is then linked to the item and, when the item is yours, can mark it done.
- `oyakata session new --item <n>` links a new session to the item. Closed items remain available for reference.

## Bots

- A bot keeps a role and memory across conversations. Choose **New bot** in the Bots group of the sidebar and give it a name, a role and folders to work in, or start from a template (such as **Docs keeper** or **Front desk**) and change what it filled in. See [Bots](bots.md).
- Choose Claude Code or Codex and set its model, effort and permissions. The bot has access to the folders you assign.
- Oyakata makes a [folder for each bot](bots.md#what-a-bot-keeps) under `bots` in its data folder, for example `bots/docs-keeper` for **Docs keeper**. The chat asks you to trust it only if something was put there before the bot first started, another folder has taken its place or the bot was made with an earlier version.
- At each conversation start, Oyakata restores the role you set in `AGENTS.md` so the bot cannot change it permanently. It rewrites `CLAUDE.md` to load that file and the bot's notes in `MEMORY.md`.
- Between 3:00 and 8:00, once a day, a Claude Code bot whose `MEMORY.md` has 40 or more entries has its memory tidied: its agent, with no tools, says which entries to merge, retire or move into `memory/<topic>.md`. A tidy counts as one of the bot's wakes toward its daily and usage limits.
- In a tidy, Oyakata only removes or moves whole entries (a quarter at most) and never rewrites them. **Bot settings… → Memory history** lets you preview and restore one of the ten latest versions in `memory/.history`. Restoring also saves the current contents first.
- A Claude Code bot can run `oyakata item`, `oyakata session list` and `oyakata session read` without a prompt when it runs each command separately.
- The **Bots** group is in the sidebar before you make a bot, with a **New bot** line, once you have started a first session. Hide it with **Hide this group** if you have no use for bots.
- Open a bot from the **Bots** group to see its workbench, where the sessions it starts appear beside your conversation.
- To have a bot's conversation in another workbench too, drag the bot's row onto a pane there, or choose **Show in this workbench** from its menu. A new conversation takes its place there.
- A bot knows the other bots (what each is for and its folders) and hands work to one by sending it to the bot's name, so the one that does it keeps what it learns.
- A bot handles messages and reports from other sessions in a separate work conversation. What comes in is gathered first for about three minutes (fifteen once half of the day's wakes are used), and a suggestion you took up for only thirty seconds.
- If three wakes in a row fail, or the turns they start end with an error (a sign-in that ran out, say), the bot is paused and **Your turn** tells you why and lets you resume it. A turn you stopped does not count.
- If the usage limit stops a bot's turn, what it was given is kept and given to it again once the limit resets, and a scheduled task's run shows **Limit reached** until then. If the task comes due again meanwhile, only its newest run is given. The same work stopped twice pauses the bot, and **Your turn** lets you resume it.
- A bot can follow sessions it starts and check on stalled items. It keeps watching across conversations and app restarts.
- Turn on **Looking around** for a Claude Code bot to have it look for work on a schedule using read-only tools. Review its suggestions in **Items** and choose **Do it** or **Not this one**.
- Right-click a bot for **Bot settings…** or **New conversation**. A new conversation keeps the bot's role and memory.
- **Remove bot…** cancels the bot's open items and puts its conversation away. Its folder and memory remain, and sessions it started keep running.

## Scheduled tasks and the phone

### Schedule a task

- In **Scheduled**, choose an agent, a folder, a prompt and times on the computer's clock. Oyakata needs to be running.
- A run waits for the one before it: while that asks you something, the next ones are skipped, and its row in **Your turn** says how many. Where several runs share a name in the sidebar, each says the day it ran, or the time for those of one day.
- On Windows, saving a task that runs a command in the background, or has a check before each run, asks whether you trust its folder if you have not yet. Tasks you already have keep running.
- An hour after a run in a session of its own has finished, its agent is stopped to free memory, and its row says **Sleeping**. Open it, or let the task's next run reuse it, and the conversation goes on. One that asks you something, failed, waits for its usage limit, still has work in the background, waits for word of another session or of its pull request (**Auto-fix**), planned to go on later by itself (a reminder or loop of Claude Code; where an earlier version does not say, it is taken to have), holds words you typed in its terminal and did not send, or is open in a pane is left running, and so is a shell.
- Choose a bot instead of an agent to give it the prompt at each run: it wakes as for anything else that comes in for it (after thirty seconds, within its wake and usage limits) rather than a session starting.
- If a task's time passed while Oyakata was not running or the computer slept, and it is too late to run it (its **Catch up within**), one notification says so for all such tasks. Its history lists the times missed.
- Add a check command to skip a run when there is nothing to do.
- If quitting interrupts that check, the run is due again the next time Oyakata starts, provided the task is still within its catch-up window.
- Start a new session each time or reuse the previous one if available. Reuse is unavailable for shells and tasks that create a new worktree each run.
- A prompt for a reused session that is open waits until its agent is free and nothing you typed is left unsent in its input box, then goes as a message of its own. A line over the session says so and lets you cancel sending it; after a minute a notification tells you too.

### Pair a phone

- In [Settings → Phone](settings.md#phone), enable access and scan the pairing code; the [phone guide](phone.md) goes through it step by step. Use your Tailscale network or enable the optional relay if configured.
- Read conversations in the phone's browser or add the page to your home screen. Rename or unpair phones in Settings.
- **View → Open another computer…** shows the sessions of the Oyakata on another computer of yours in a tab, to read, send to and answer, and counts on the tab and its workbench what waits for you there. Copy the link for it with **Copy link** under that computer's pairing code; see [Open it on another computer](phone.md#open-it-on-another-computer).
- The sessions of another computer open in a tab are listed in the sidebar under its name, those waiting for you first; click one to open its chat in the tab. See [Open it on another computer](phone.md#open-it-on-another-computer).
- Open **Your turn** to answer a prompt, respond to an item, start the item that comes next or mark a reply as read. Check the session's file changes and read diffs before answering.
- The phone lists sessions under a heading for each project once there are two or more.
- Press and hold a session in the phone's list to pick it, tap others to add them, then **Archive** or **Mark as read** the picked ones. Archiving asks first, as on the computer, and **Undo** brings them back for a few seconds; removing sessions stays on the computer.
- Send a message or start a session in a recently used folder, also one you trusted [on another machine](another-machine.md); in a folder that is in a Git repository, choose **New worktree** to start in a worktree of its own. Claude Code and Codex also accept photos and files (up to 640 KB each, four to a message) from the phone.
- On the phone, **History** on the New session page finds the past conversations of the computer by title or text and resumes one in its chat. See [the phone guide](phone.md#read-answer-and-start).
- A message written on the phone while its computer is out of reach waits in a card and is sent once reconnected, or stays for you to check if the session has moved on. See [the phone guide](phone.md#read-answer-and-start).
- When you start a session on the phone, **Options** lets you choose its model, effort and permissions, and the branch a new worktree starts from. Left alone, they are the computer's defaults.
- On the phone, a session's changes also show its pull request: its title, whether it is open, a draft, merged or closed, and its checks as the computer last read them if it has any; the line above the chat names an open one when no file has changed. **Read the description, comments and reviews** there shows the newest ones with their Markdown, with the comments on lines by thread, each under the lines it is about and marked when it is resolved. Pictures are not loaded but linked, and a link says where it leads. **Add a comment** and **Reply…** post what you write to GitHub, signed in as the computer's `gh`; the name is shown before you send. What you wrote stays on the phone until it is known to be sent, and sending it again looks for it on GitHub first, so it is not posted twice.
- On the phone, **Review…** in a session's changes sends a review of its pull request: a comment, an approval or changes asked for, with words on the whole. Sending it again after a lost answer looks for it on GitHub first.
- On the phone, **Merge…** in a session's changes merges its pull request, or turns GitHub's auto-merge on or off: only the commit, into the branch and as the account the screen shows, and once. With no answer it says that it is not known.
- On the phone, the changes screen can commit all that is not committed as one commit, with words you write. [**Push…**](phone.md) then shows where the commits go and which they are, and sends them when you press.
- On the phone, once a branch is pushed and has no pull request, **Create pull request…** makes one: it shows the repository, both branches and the account first, and Claude Code or Codex can write the title and description for you to change. If what it showed has changed since, none is made; with no answer it says that it is not known, and looks when you ask.
- A commit from the phone takes only the files it was shown, as they were then. A list or a file that changed since it was read, more files than a phone lists, or a file that looks like a secret is left for the computer.
- On the phone, **Files** above a session's chat opens the session's folder to read only: folders, text files (the start of a long one) and pictures. Links, secrets such as `.env` files and keys, and anything outside the folder are not shown, nor are the changed lines of such a file.
- On the phone, read what changed in the folder of a session on [another machine](another-machine.md), and its files (beta). That machine is asked only once you open them, and while the computer is connected to it.
- Type `/` for commands, skills and saved quick commands, or `@` for files.
- For a session without chat, read recent terminal output. On supported versions, tap **Send** to enter a line in the running terminal.
- Enable notifications to know when an agent needs you even with the page closed. Turn off **Show what it is about** to hide details on the lock screen.
- On iPhone, add the page to your Home Screen to receive notifications.
- If the connection drops, the page shows when it last heard from the computer and tries again. A message that could not be delivered returns to the box.

## Running in the background

- On Windows and macOS, closing the window leaves Oyakata and its sessions running in the background. Choose **Quit completely** to stop them.
- On Linux, closing the last window ends the app and leaves its sessions running; **Quit completely** in the **☰** menu, under **File**, stops them. See [Install and update](install-and-update.md) for platform differences.
- On Windows and macOS, **Open at login** starts Oyakata in the background so scheduled tasks and phone access can work after a restart.
- On Windows and macOS, with every window closed, Oyakata updates by itself once nothing is going on, and stays in the background. See [Install and update](install-and-update.md).
- Sessions keep running through updates unless the session host needs replacing. The release notes tell you when that will happen.
- When the session host goes by itself, one line says how many sessions stopped. **Resume all** starts each again with its conversation, and asks those cut off mid-turn to go on.
- After the computer or the session host restarts, a terminal shows what it printed before above its new start, up to its scrollback. It is saved now and then and as Oyakata quits, and removed with the session.
- Closing a terminal, or quitting, also ends what its shell ran in the background (such as `sleep 300 &`) on Linux and macOS. A program that left the terminal's session (`setsid`) is left alone.
- After a restart, Claude Code and Codex can resume their conversations. An agent interrupted mid-turn is asked to carry on.
- If Claude Code or Codex has no record of a conversation, its pane says so and offers **New conversation** in the same tab.
- Use **Run agents at low priority** to give your other work priority. On Windows, **Keep processors free for using the computer** limits which processors agents can use.
- On Windows, agents also run on the fast cores of a processor that has fast and slow ones, except while Windows says that its battery saver is on (looked at every few minutes while Oyakata is open). The builds and tests they start run where Windows puts them.
- The **Resource manager** in the View menu lists the running sessions by the memory each takes with everything it started, and its share of the processors. **Stop** in a row ends that session alone; its conversation can be resumed.
- On Windows and Linux, while the computer is about to run out of memory, a line under the top bar says so and opens the Resource manager. Oyakata stops nothing by itself.
- If a session's program is still running a while after it was stopped or removed, a notice says so and offers **Stop again**. The Resource manager lists it until it ends, also after Oyakata was closed and opened again.
- If sessions stop responding, **Restart session host** in the Resource manager restarts all sessions it runs. The rest of the app stays open.
- A full disk leaves saved files, and a file saved from the editor, as they were. A line under the top bar says that changes are not being saved, and they are saved once there is room, with no restart.
- A crash or a power cut while saving loses at most the last change. A damaged saved file is replaced by the copy saved before it and is kept beside it, and one that cannot be read is left as it is; a line under the top bar says which.

## Usage and settings

### Subscription limits

- The bottom bar shows usage and reset times for Claude Code, Codex, Grok Build and Antigravity when available, for each account. For Antigravity it leads with the Gemini limits, and adds the Claude/GPT ones once they run high. If you used GitHub Copilot CLI in a session on this computer in the last month, the bar also shows how much of this month's allowance is used: premium requests, or chat on a plan without them.
- When a Codex account holds resets of its limits, its entry in the usage panel says how many and when the first ends. Once a limit is used up, **Use reset** there, and above a chat that limit stopped, uses one after you confirm; it is never used by itself, nor by an agent or a command.
- **Usage by session**, at the foot of the usage panel, shows what each session, project folder or model of Claude Code, Codex and Antigravity used over the last day, week or month, as what it would cost on the API (Antigravity in tokens only, as its prices are not published; Grok Build keeps no count to read). It is counted, while it is open, from the agents' records on this computer and on the machines your sessions run on, over SSH or in WSL, so it can be lower than the vendors' own figures; see [Privacy](privacy.md#what-stays-on-your-computer).
- If Claude Code or Codex hits a usage limit in chat, choose **Continue when it resets** to resume work automatically. The choice is kept if you close Oyakata; opened again more than a day after the reset, it asks instead of going on. Sending a message yourself takes the choice back. To have every chat do this, turn on **Continue chats when the usage limit resets** in **Settings → Agents**. If the 5-hour or weekly limit is lifted sooner, such as after using a reset, a session on this computer goes on once Oyakata next reads your usage; press refresh in the usage bar to have it read sooner. Several sessions go on one at a time. Resuming the queue yourself cancels that scheduled continuation.
- **Hand off…**, beside it, passes the work of a chat a limit stopped to another vendor's agent that is installed, with how much of its limit is used where known. The chat then no longer continues by itself, unless you choose it again.
- [On your phone](phone.md#read-answer-and-start), a chat a limit stopped says so with the same two ways on. The new session opens there.
- Keep the computer awake while agents work with **Settings → General → Keep computer awake**. Once it is on, the ☕ in the bottom bar shows the choice and changes it.

### Preferences and help

- Search [Settings](settings.md) to change the theme, accent color, fonts, notifications or defaults for new sessions. Choose English or Japanese under **Appearance → Language**.
- Export your settings and workbenches to a file, and import it on another computer or to go back. You see [what will change](settings.md#settings-file) first, and keys, commands and folders are never in it.
- In **Terminal**, customize the cursor, colors, scrollback and clipboard access, and whether bold text is drawn in bright colors. Text in a color too close to what is behind it is drawn darker or lighter, so that it can be read.
- Under **Agents → Project tools**, check, add, remove, turn off or sign in to the MCP servers of Claude Code and Codex. [How each agent's servers are listed and changed](settings.md#agents).
- Oyakata uses the system proxy for update checks, usage data, the usage bar, the in-app browser, the phone's relay and notifications to the phone. See [On a company network](troubleshooting.md#on-a-company-network).
- On Windows, you can override the system proxy with `HTTPS_PROXY`, `HTTP_PROXY` or `ALL_PROXY`, in that order. Use `NO_PROXY` to list hosts to bypass; **Install** follows them too.
- Turn off [usage data](telemetry.md) under **General → Privacy**. To opt out before the first launch, set `DO_NOT_TRACK=1` before starting Oyakata.
- If a pane or sidebar fails to load, use **Retry** there.
- For a [problem report](troubleshooting.md), choose **Help → Save diagnostic bundle…**.
