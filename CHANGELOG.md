# Changelog

All notable changes to Oyakata are listed here. The format follows [Keep a Changelog](https://keepachangelog.com/en/1.1.0/), and versions follow [Semantic Versioning](https://semver.org/).

## [Unreleased]

### Added
- The permission card of a command says its timeout, and that it runs in the background, when Claude Code asks for these. **Enter** answers such a card too.
- The commit message, and a pull request's title and description, that you write in Changes stay when the dialog is closed and after a restart, for each checkout and branch, until the commit or the pull request is made. **Generate with AI** asks before it replaces what you wrote.

### Changed
- In Changes, a file not yet opened takes one line: point at it, or Tab to it, for **Stage** and **Discard…**. Opening it, or a touch screen, shows them as before.
- A long diff in Changes is as tall as the panel.

### Fixed
- On a phone, answering a permission prompt or a question when the computer cannot be reached no longer makes the card go, or show the answer as sent: the card stays and says so. Nothing is sent again by itself.
- On a phone, a question or plan in a terminal chat whose answer did not all reach the computer can be answered again once it is connected, with several questions too. A key that had arrived is not typed twice.
- On the phone, the offer to install the page as an app shows also when the browser allows it at the very moment the offer is drawn.

## [0.5.9] - 2027-01-03

### Added
- **Enter** in an empty message box answers **Yes** to the chat's permission card, for this one time. The button shows ↵ while it does; requests without it are answered with the card's buttons.
- A permission card says more of what is asked: the host and the reason when only a connection is asked for, a command that runs outside the sandbox, a folder other than the session's, a plan to go ahead with, and every field given to a tool of an MCP server. Changes show as lines taken out and put in, with a few lines around them, and a letter that cannot be seen shows as its code, such as `<U+200B>`.

### Changed
- A permission card keeps commands and the text of files in the agent's own words, in every language of the app.
- In a Codex chat with no terminal, the reason for a command stands above the command, outside its frame. A long one scrolls there, with the buttons in view.

### Fixed
- Messages queued behind a turn that failed, at a usage limit for instance, go when the next turn ends well.
- With one chat open in several windows, messages queued in a window that is closed go also when the window that takes them up is changing one of its own queued messages: once that change is over.
- In **Changes**, a note being written stays with the words of its line. When that line is gone, the words are kept, the diff goes on being read anew, and the box is back when the line is.
- A commit made while **Changes** is being read shows at once: the list is read once more.

## [0.5.8] - 2027-01-02

### Changed
- What you type or paste after a click on a reply, or after choosing a conversation with the mouse, goes into its message box. After a card closes on its own, or a card with a text box closes in any way, click the message box or choose a conversation before you type on.
- Find in a chat starts from the match you can see, and marks the other matches faintly.
- In a chat, pressing Up again in the message box goes on to earlier messages you sent, and Down comes forward to the empty box.
- In the left list, the workbench or bot this window shows has a blue line at the start of its row, on a slightly darker grey.
- A row you open at the end of a chat stays where you pressed it, unless a reply is being written.
- A border between panes stays under the pointer: dragged past where it stops, it comes back with the pointer, and it stops before any pane, nested ones too, gets too narrow to use. Double-click a border to give the panes along it the same size.
- The app starts faster.
- While an agent works in a chat, the window is drawn less often, which takes less of the processor.

### Fixed
- A message that the agent has is no longer sometimes left marked “Not delivered?”, which led to sending it twice.
- With one chat open in several windows, a message queued in one of them goes as the turn ends when that window is closed, not later when another window opens another session.
- Closing or reloading a window while you change a queued message, in a chat with Claude Code or Codex, no longer sends it as it was; what you had written comes back to the message box in another window.
- A change you had not saved to a queued message is kept as the app opens again, even when its attached files take a while to be found.
- Enter right after an `@` no longer sends the message before the list of files has come.
- A New session page opened from a link, an item or a pull request always has its first message, also when a session changes at the same moment.
- **Stage** and **Discard**, for one file or all, on a file whose open diff has changed since it was shown now show the new diff and wait for you to look.
- Coming back to **Changes** shows the list as it was while it is read again, with the diffs you had open and how far down you had read. Staging and discarding wait for the new read.
- **Changes** says so when part of the list could not be read, instead of **No changes**.
- Coming back to a file’s tab or to the list of files, you are where you were reading: the lines in view, a Markdown preview, and how far down the list you had gone.
- In a narrow pane, find in a chat stays inside the pane: the count and the buttons go to a second line, so you can read what you type.
- Find in a long conversation no longer goes back to an older part after you have stepped on to a match already on the page.
- Scrolling a chat just as a line comes in no longer jumps back to where you were, leaving blank space where you scrolled to.
- On Windows and Linux, a mouse’s back and forward buttons over a web page go back and forward in that page, instead of moving to another conversation.

## [0.5.7] - 2027-01-02

### Changed
- In a chat, the card beside the marks at the right moves smoothly: the message it shows stays level with its mark by its first line, its edges follow a little at a time, the words slide a little as it goes to the next one, and it keeps its size while the wheel steps. Each mark stands for one message; the wheel still reaches those between. Nothing moves when the system asks for less motion.

### Fixed
- With one chat open in two windows, a message you queue in each is kept in both, over a restart too.
- A message that waits for a large file to be read as you send or queue it goes with the words it had then; what you type on meanwhile stays in the box.
- On the phone, photos and files attached to a message stay when you look at the list and come back to the chat.
- On the phone, a new session’s first message stays when the page is loaded again, until the session is started. If no answer to the start came, the page says that it may have started.
- On the phone, what you are writing for a commit stays when you tap a notification.
- On the phone, a message whose photo the computer no longer has now says so, instead of only that it could not be sent.
- What a terminal printed before a restart stays, on screen and for the next start, when you leave its tab for a while and come back, or the saved output cannot be read for a moment as the app starts.
- A conversation in **History** can still be opened and searched after the list has been left for five minutes or more.
- With **History** in two windows, what one window filters by no longer leaves the other’s search of conversation text empty.
- On the phone, a reply in **Your turn** that turns out to have reached the computer leaves its box and is no longer said not to have been sent, so it is not sent a second time.
- On the phone, what you are writing as your own answer to an item’s question stays when another session finishes, and when you look at the chat that asked and come back.
- In the browser's address field, a local address followed by `?` or `#`, such as `localhost:5173?view=sample`, opens that page.
- When the answer to using your last Codex reset does not arrive, **Try again** can now be confirmed. It asks for the same reset, so no more are used.
- A picture attached by its path stays so when you take a queued message back into the box, and pressing Up while you change a queued message brings your new words once.
- If the program in the session host's copy is gone (removed by a security tool, say), the next start makes the copy again, at most once a day.
- Marks and notes written on an image are still there when you go to another image and back, while the viewer stays open.
- Closing the app while you change a queued message keeps what you typed: after the restart it is in the message box, and the message has left the queue.
- What you type while rewriting a sent message (**Edit message**) is kept when you look at another tab: on coming back, the editor shows it.
- A message rewritten with **Edit message** that the agent ends before reading, because it could not start for instance, is shown as not delivered, with **Put back in the box**, as a message sent from the box is.
- What you type while changing a goal (**/goal**'s **Edit**) is kept when you look at another tab: on coming back, the editor shows it.
- A message the agent had not read when the app closed goes back into the box with its attached files, and one of files alone is shown as not delivered too.
- What you are typing in an item’s **Edit…** form stays while the item changes state or another tab is shown.
- In the **Changes** panel, a file that clashes in a cherry-pick, a revert, a stash put back or a squash merge is listed as unstaged only, with **Compare and resolve**, as in a merge.
- With more than one window open, the windows come to rest after a pane is split, moved or closed, and a tab you open or close stays so.
- A pull request merged on GitHub also leaves the list narrowed to its repository at the next reading.
- Renaming a file or folder in the file tree never replaces another that takes the new name at the same moment: you are told the name is in use.
- When another program moves a file away while you save it, the save is not shown as done: what you typed stays unsaved, with the usual notice.
- `oyakata ask` waits for the answer as long as you give it (`--timeout`), not a little under three minutes.
- The card that asks for a browser tab also works when you answer it minutes later. If your sessions went on through the update, this and the longer wait of `oyakata ask` begin once you choose **Quit completely**, which stops what runs in them, and open Oyakata again.
- Answers in Japanese and other languages come through `oyakata ask` without broken characters.
- When the app is too busy to answer an `oyakata` command in time, the command says it is not known whether it was done.
- With one pane maximized, a file, page or session you open beside it is in sight: all panes are shown again. **Ctrl+Alt+arrow** leads out of it to the pane on that side.
- A session dragged from the sidebar to the edge of a pane leaves no empty pane where it was.
- A workbench open in another window is removed from that window, as it is archived: its **×** says so and brings that window to the front. Files not saved there are asked about once, before it goes.
- A conversation resumed from **History** opens in the workbench you resumed it from, also when you go to another before it has started.
- A file whose change the agent showed in the **Changes** panel with `oyakata file diff` goes from the list once it is staged, committed or put back, instead of staying under Unstaged changes.
- **Ctrl+W** closes a browser page, the items and the schedule too, also while the page has the keyboard.
- With two cards waiting in one chat, answering one no longer takes the session's **Needs you** mark away while the other still waits.
- After a restart, a chat whose work stopped partway is asked to continue only once, also when its agent is slow to open the conversation or to begin, and the window is loaded again or another one shows the chat meanwhile.
- A chat of Antigravity, Grok Build, OpenCode or another agent over ACP whose agent ends before it opened the conversation is still asked to continue its stopped work when you start it again.
- A side question (**/btw**) that could not be answered stays in the side chat to read when you have already typed the next one.
- In the chat of an agent other than Claude Code and Codex, two messages of yours that follow each other in a conversation opened again (you stopped the first before a reply) are shown as two, not joined into one.
- In a Codex chat, two queued messages you **Steer** one after the other that Codex does not take stay in the order they were queued, instead of going in the reverse order.
- In the chat of an agent other than Claude Code and Codex, a reply that is a picture shows it instead of being empty, and a tool’s picture shows when it comes apart from the tool’s end.
- When you change a cell of a CSV or TSV file in the table preview, the line breaks inside the other cells are saved as they were.
- Find in a chat (**Ctrl+F**) counts and marks what your messages show on screen, and a reply quotes the same words. **Up** in an empty message box brings back what you typed yourself.
- At the marks at the right of a chat, the message you chose with the wheel stays as the pointer moves over to its card, and a press inside the open list keeps the list and its filter.
- In a Claude Code chat on another machine, what you are writing on a question or a plan stays when the connection drops and is made again.

## [0.5.6] - 2027-01-01

### Changed
- In a chat, a message sent with an image dragged from a chat shows the picture above your words, as an attached one does, instead of its path. The list of your messages at the right of the chat leaves the path out too. The agent still gets it.
- In a chat, the marks at the right show the message you point at beside the pointer, with the start of its answer; the wheel steps one message at a time, and **Find in your messages** filters them by words.
- After an edit, the **Changes** panel shows it sooner, and what an agent wrote last no longer waits out the pause between readings.

### Fixed
- When a restart to update does not begin its installer, Oyakata starts again in the same version, and the update button reads **Update not installed · Restart**.

## [0.5.5] - 2027-01-01

### Added
- In a Claude Code or Codex chat, open the row of a command while it runs to see what it has written so far, and more as it comes.
- What **/code-review** found shows in the chat like a reply. A path with a line number in plain words, such as `src/app.ts:12`, opens at that line, in replies too.
- In a card asking to allow an edit, removed and added lines have the colors of the diffs in the chat, on the phone too.

### Fixed
- After **Resume all**, a session put to sleep or archived while it waits to be started stays as it is: only the others start.
- What you type while changing a queued message is kept: if you leave the change without saving it, by going to another tab for example, it goes into the message box.
- A message that waits for another machine to be connected stays in the queue while you change it, and through a second press of **Restart**. What you typed is kept.
- Going back to a chat shows it a little sooner: the marks at its right come right after the conversation, and no longer appear at its top for a moment.
- **Resume all** leaves out sessions you stopped, also those the session host had not yet said had ended.
- A session cut off mid-turn stays one to be asked to go on until that request is sent, also when the session host stops right before it.
- A scheduled task's prompt that waits for its session is kept when that session ends right before the session host does. It goes once the session runs again.
- After an update, a scheduled task's session in a terminal is put to sleep an hour after its work is done, also when nobody opens it.
- A scheduled task's session is not put to sleep while words you typed in its terminal are not sent yet.
- An update that installs by itself waits until terminals have stayed idle for ten minutes, and until Oyakata can read its record of earlier updates.
- A damaged data file is restored from its backup copy, also when Oyakata stops partway through restoring it.
- Saving a scheduled task changes only what you edited, so changes made meanwhile in another window or by a command stay. **Pause** and **Resume** leave a removed task removed.
- A reply you are writing in **Your turn** in one window stays when an earlier reply is sent from another.
- Saving an item's title or details changes only what you edited, so an edit made meanwhile in another window stays.
- On an iPhone or iPad, and in Safari on a Mac, a notification now shows also while the phone page is in front, so that the browser keeps the subscription.
- A push refused right after you trusted the folder in its dialog offers **Force push with lease…** when the history was rewritten.
- When a restart to update does not begin its installer, other computers can be reached, and **Restart** can be pressed again.

## [0.5.4] - 2026-12-31

### Added
- A file dragged from the **Files** panel near the edge of a pane opens there, in a pane split off for it, as a tab does. In the middle of a page, a file or an empty pane, it opens there as a tab; a chat still attaches it, and a terminal still writes its path. Before you let go, the pane says which.
- In a chat wide enough for them, marks at the right stand for the messages you sent: point at them for the list, and press one to go back to it, however far.

### Fixed
- A tab put back from its own window, or with **Undo** after moving it, gives every pane its place and size back, also with three panes or more.
- Settings changed in two windows at the same moment both stay.
- A change made in one window stays when another window sends a change of its own at that very moment: a tab moved to a window of its own, a pane, a session's name. Every window ends up showing the same, one still opening too.

## [0.5.3] - 2026-12-30

### Added
- A window that opens empty, as can happen now and then, is opened again by the app: in its place, with its sessions running on.
- A session can be moved behind **Show more** until a time: for 1 hour, until tomorrow morning, until next Monday, or until one you pick. It then comes back to the list by itself.
- When a turn ends without a reply, a line over the session says so and offers **Continue**.
- The first web link pressed in a chat asks whether to open links in the app or in the system's browser, and keeps the answer.
- An agent that reads its browser tab is also given the errors the page printed.
- Right-clicking an empty pane offers what right-clicking its **＋** does: a new session, a terminal or a browser tab.

### Changed
- A turn you stop reads **Idle**, not **Done**: it is not marked unread, listed in **Your turn** or notified.
- When Codex asks to run a command through a shell, the card is headed with that command. The whole call stays below it.
- While a Codex chat waits for its sandbox to be set up, **Workspace** in the permission menu says that it only reads until then.
- Several English texts say more clearly what happens.

### Fixed
- Codex signed in with an API key is read as signed in with its newer versions too.
- Choosing an empty pane, or one showing a page, no longer empties the **Files** panel: it keeps the folder shown before, until you go to another workbench or close the tab it came from.
- **Continue** no longer sends words waiting in a terminal's box.

## [0.5.2] - 2026-12-30

### Added
- Each account in **Settings → Agents** has **Sign in** while it is not signed in. It opens a terminal for that account with the sign-in typed; Enter is yours to press.
- When Jump (Ctrl+J) finds nothing, **Search past conversations** goes on in **History** with the same words.
- **Search all** in **History**, when nothing is found within the workbench or the project.
- **Change working location…** in the right-click menu of a chat's row in the sidebar.

### Changed
- Signing in to an added account names it: on the New session page, on the terminal's tab and in the line over it.
- Lines chosen in a file can be given to a session shown as a terminal: they are put in its input, not sent.
- Searching project text says **Press Enter to search** once words are typed, and the Files tab of the right sidebar has a button that opens the search.
- What a bot was woken with is shown as a card that says where each thing came from. **Show the message** opens the whole text.
- **Remove…** says when it also deletes the session's worktree.
- Resting the pointer on a session in a worktree names the worktree's branch.
- In **History**, a conversation held by an archived session is marked **Archived**.

### Fixed
- A pull request just made stays on its session and opens in the app, also when the list read from GitHub does not have it yet.

## [0.5.1] - 2026-12-30

### Added
- **Edit…** on an open item changes its title and details. Its number, links and order stay.
- **New task** in a bot's menu and in its settings opens a scheduled task for that bot.
- In a scheduled task's **Runs**, the newest run of a session shows what that session is doing now.

### Changed
- Where a pull request cannot be made yet, its window offers **Push…** or **Create a branch…** instead of only saying why.
- The Changes panel no longer shows a second button for what its main button already does.
- **Settings → Phone** links to the setup guide while Tailscale is not ready, looks again when you come back to the window, and has **Keep computer awake**.
- On the phone, the offer to turn on notifications stays until they are on or you put it away, and says why when they could not be turned on.

### Fixed
- In the Changes panel the keyboard stays in place after a note is added or sent, a commit is made or a pull request is created, instead of being left nowhere.
- With **No project**, Enter pressed while the session's folder is being made starts the session.
- On a first run, installing or signing in to an agent no longer opens an empty pane beside it.
- A scheduled run handed to a bot says **Given to the bot**, not that it is completed.

## [0.5.0] - 2026-12-30

### Added
- Move a session's tab to another workbench: right-click it and choose **Move to workbench**, or drag it over a workbench in the sidebar and hold it there; the workbench opens and you drop the tab where you want it. The session runs on, and a note offers **Undo**.
- When a tab alone in its pane is added to another pane's tabs and its own pane closes, a note offers **Undo**.

### Changed
- A pane with one tab can be moved by the space beside the **+** in its header too. Over the middle of another pane, the drop says **Swap places** or **Add as a tab** before you let go.
- A tab that comes back from a window of its own opens where its pane was, at its size.
- The arrow keys move in a tab's menu, the menu of a link in a terminal and **Agent options**.
- The card that asks for a secret shows letters that cannot be seen as their codes.
- When the app is held up for a moment, its log also says how long nobody had touched the computer, and names more of what it may have been waiting on.

### Fixed
- A secret given more than three minutes after an agent asked for it now reaches the agent.
- The card that asks for a secret keeps the lines of what it is for, so that steps read one under another.
- After **Resume all**, sessions cut off mid-turn are asked to go on though the session host stops again while they wait.
- The usage bar keeps the newest reading.

## [0.4.4] - 2026-12-30

### Added
- When the session host goes by itself, one line says how many sessions stopped, with **Resume all** to start each again with its conversation. Those cut off mid-turn are asked to go on. If you are not looking at the app, one note tells you half a minute later, on the computer and on your phones, as your settings for finished sessions say.

### Fixed
- `oyakata session send --clear --wait` waits as long as asked while a session host of an earlier version runs.
- The MCP servers in **Settings → Agents** are those of the account chosen alone. A sign-in waited for is still shown after you look at another account.
- A Codex chat comes back from another machine when its account's folder here is gone, and Codex asks for a sign-in there.

## [0.4.3] - 2026-12-29

### Added
- `oyakata session send --clear`: once the other session is at rest, clears its conversation and sends the message into the new one, for work unrelated to what it did (Claude Code, and Codex in a chat). It is refused while something there would be lost, such as words a person typed in the last 24 hours, an unanswered question or background work. The chat shows who it was cleared for and opens the previous conversation.

### Changed
- When the session host ends by itself, the app's log says why, as far as that is known. What an error said, folders and anything of your sessions are left out.
- When the app is held up for a moment, its log names the longest call it was waiting on.

### Fixed
- Messages held for a session are kept as they last were when the app quits.

## [0.4.2] - 2026-12-28

### Added
- Resets of Codex's usage limits: the usage panel says how many the account holds and when the first ends. Once a limit is used up, **Use reset** there, and above a chat that limit stopped, uses one after you confirm.

### Changed
- **Open** on an item's question shows the session that asked, with the question quoted by its message box, so you can talk about it before you answer.
- An answer to an item's question reads in the chat as the question and your answer.
- Web addresses in what a question adds can be pressed.
- When work on an item waits on a decision of yours, agents are told to ask on the item, so that the question waits in **Your turn**.

### Fixed
- A Codex chat that went on through an update starts again in the same conversation with your next message, once nothing is under way in it, and so has what the new version brings.
- An agent on another machine or in WSL is given longer to stop when its session is moved or stopped.
- On Windows, a terminal is closed only once.

## [0.4.1] - 2026-12-27

### Added
- On Windows, a chat in **Workspace** that needs Codex's sandbox offers to set it up. Open chats go on in the sandbox once it is ready.
- On Windows and macOS, with every window closed, Oyakata installs a downloaded update by itself once nothing is going on, and comes back by its icon. With a window open, nothing restarts until you choose.
- A line in a Claude Code chat when a model's safety measures flag a request: which model it was, and which one is used from here on.
- **Dismiss all** for the suggestions of bots.
- Usage data: a new installation says, once each, when it found an agent, started a session and began a conversation (`setup_progress`). Nothing is sent with usage data turned off.

### Changed
- Pull requests have one list, **Items → Pull requests**. It can be narrowed to one repository, to your own or to those awaiting your review, and searched. **List of pull requests…** in a session's menu opens it for that repository.
- The model menu of Codex on another machine lists the models it offers there, with their effort levels and speeds.
- Only **Send** stands beside the box of a Codex chat while it works. Ctrl+Enter queues a message.

### Fixed
- The words of a message with a picture go to Claude Code once it shows the picture. If it does not show, nothing is sent, and the words and files stay in the box.
- **Changes** shows its files once all of them are read.
- A Codex chat shows the model, effort, permission and context it runs with as it opens.
- A Codex chat moved to another machine begins there with the model chosen for it.

## [0.4.0] - 2026-12-27

### Added
- A file or page opened from a session opens in a pane beside it. A pane that already holds one is used again, and with little room it opens as a tab in the same pane.
- Folded sections, keys, and raised, lowered or inserted text (`<details>`, `<summary>`, `<kbd>`, `<sup>`, `<sub>`, `<ins>`) are drawn in Markdown.
- With **Default**, a new Codex chat in a folder you trust starts in **Workspace** and asks you for anything beyond the folder. A permission chosen in Oyakata or named in your Codex settings goes first.

### Changed
- **Changes** lists **Staged changes** and **Unstaged changes** one after the other, each with its buttons.
- A first start begins with one pane. The second one, **Bots** and **Items** come once the first session has started.
- **Settings** has the groups **Appearance** and **Browser**, and **Terminal URL clicks** is under **Terminal**. The update settings take two rows, with **Update from** folded at the end.
- The menu of a session opens its pull request in Oyakata, and has the rest under **GitHub**.
- A message sent to a Codex chat while it works is read after its current step.
- In the usage panel, a five hour window of Claude not used yet says that it starts with your first message.

### Fixed
- A chat can be scrolled away from a match while find is open.
- **Add to chat** moves with the selected text.
- The terminal opened to sign in again from a chat goes away on **Continue**.
- **Commit…** says that there is nothing to commit when nothing is uncommitted.
- The tab of another computer keeps counting what waits for you there as you move between its list and its sessions.

## [0.3.10] - 2026-12-26

### Added
- A scheduled run that stops in the middle, or never starts because its machine was away, is announced. One that stopped waits in **Your turn**, on the phone too.
- After a push, **Open on** opens the page GitLab, Bitbucket, Gitea and others name for the branch, on the phone too.
- After a push to the branch of an open pull request, **Merge pull request…** stands beside the words that it is done.
- The commit dialog says when a commit would have another email than your earlier ones in the repository.
- With more than one account, **Settings → Agents → Project tools** has a choice of whose MCP servers it shows, and a bot and a past conversation name theirs.
- Formulas written as `\(x\)` and `\[x\]` in a reply are typeset.

### Changed
- A file opened in **Changes** opens too when you go to another worktree of the same repository that changed it.
- A submodule with only new files in it has a row in **Changes**.
- The hover of a session's row names its branch and its model.
- The questions before a worktree's files go name the worktree's folder and the agent.
- A conversation moved to another machine and back goes on with the account it had here.
- In a repository that is not on GitHub, the lists of pull requests and issues say so, and **Create pull request…** is left out.
- When **Update branch** fails, what Git said is shown.
- On Linux, closing the last window says that scheduled tasks, bots and the phone page stop until Oyakata is opened again.

### Fixed
- The usage of Claude says when the week resets, and how much of it has gone, also when that reset is in the next year.
- The file tree stays quick in a repository with tens of thousands of ignored folders.
- An agent spoken to over the Agent Client Protocol that was left on another machine is ended before its task's next run.
- The branch of a folder over SSH is read again as soon as the machine can be reached.
- A finished scheduled run stays awake while a message waits for it.
- In Japanese on a Mac, texts about another computer no longer call it a Mac.

## [0.3.9] - 2026-12-26

### Added
- A Codex chat uses the settings of a folder you trust, such as its MCP servers, within the chat's permission. A line in the chat says which it does not use.
- A folder you have not trusted yet asks once where you press **Commit**, **Push**, **Pull** or switch a branch, and then goes on.
- The row of a submodule in **Changes** opens to the files changed inside it, and each to its lines.
- **Hand off** says what it waits for, and **Cancel** calls it off.

### Changed
- A conversation handed off takes along your images, your answers and your choices on plans, what you said on the way in a long one, and each earlier agent's own words and work.
- The agent of a finished scheduled run is put to sleep after an hour. Opening the session goes on with it.
- A message to a chat in WSL or over SSH can be sent before its agent is there. It waits, and goes once.
- **Generate with AI** runs with the account of the session it is asked in.
- A conversation handed off starts with the account a new session in that folder would. Where an agent has more than one, the list names it.
- A command or a file sent to a chat on another machine before it is connected stays in the box, and a note says so.
- A commit that has to be signed says why it could not be: a passphrase needed, a key not found, or what Git wrote.
- On the phone, **Changes** and **Files** share a line where they fit.

### Fixed
- **Enter** on the New session page starts the session also while its agent is being checked again.
- A scheduled task runs again after its agent ended in the middle of a run.
- A message read long ago is no longer said not to have been delivered.
- A push from the phone in a folder with no checkout on this computer says there is nothing to push.

## [0.3.8] - 2026-12-26

### Added
- What an MCP server asks shows as a card in Claude Code and Codex chats, in **Your turn** and on the phone: a permission for a tool, a form, or a page to open.
- When an agent asks something the chat cannot show, a line in the chat says so.
- The browser pane asks for the user name and password of a site that wants them.
- **C# and Java:** **F12** goes to a definition and **Shift+F12** finds the uses.
- **Spell check** in Settings turns the underlining of misspelled words off.
- A file on another machine opens in VS Code or Cursor from its menu, and **Attach to chat** takes it.
- Before a push, the submodules whose commit is only on this computer are named.
- A question of a scheduled session says how many runs it holds up, and scheduled runs of one name show their day.

### Changed
- On a network with a proxy, the phone's relay, phone notifications and **Install** go through it. When the relay does not connect, the settings say why.
- What is typed in a terminal in WSL or over SSH before it is connected is kept and sent once it is. It says **Reconnecting…** right after a restart too.
- The answers of Claude Code's commands, such as `/usage` and `/agents`, show in the chat.
- The `/` list of a chat is read each time it opens, so a skill just written is offered.
- **Stage all and commit** takes the other files when a submodule has changes inside it, and names the submodule.
- **Undo** after a discard asks before it puts a file back over what was written meanwhile.
- A push or a commit is done once Git is, though a hook left something running, and **Stop push** ends what the hook's own scripts started.
- Looking for installed agents as the app opens takes less of the processor on Windows.
- `<br>` in a reply breaks the line.
- A submodule that changed always shows as its two commits.
- Names and buttons stay readable in a narrow window.
- The Japanese texts use one word for one thing, and say why a session did not start.

### Fixed
- Codex: a command that failed, or did not run, is marked as failed.
- What a bot was doing when its usage limit stopped it is given to it again after the reset.
- After a restart, a chat stopped by its usage limit still says so, and a question still says when it was asked.
- After a restart, a message waiting for an agent in WSL is no longer said not to have been delivered.
- A session that sent a message to another is told when it was not read before the session host restarted.
- The model and the context ring stay after a Claude Code command.
- A phone no longer says that a chat has no messages while its agent works on the first one.
- The `oyakata` command says when it cannot tell which session it was run in.
- The tab of a chat with no terminal no longer offers to show one.

## [0.3.7] - 2026-12-26

### Added
- **Undo for what was put back or discarded.** After **Restore code** in a Claude Code chat, a note offers **Undo file changes**. After a discard in **Changes**, **Undo** brings back what the edited files held. Copies stay on this computer for 7 days at most.
- **Undo this turn's changes…** in a Codex chat on this computer takes the last turn's edits out of the files and leaves your own lines. If the same lines changed since, nothing is undone and the files are named.
- **Undo last commit** in the commit dialog, while the commit has not been pushed. Its changes stay staged and its message comes back.
- **Pull requests:** comment on several lines at once and add a suggestion, and mark files as viewed on this computer. The branch's pull request opens from **Changes** instead of an offer to make another.
- **Since your last review** in a pull request's **Files changed** shows only what the commits after your review changed. **Merge pull request…** is in the header of the view too.
- When switching branches would overwrite your changes, **Commit work in progress and switch** or **Open in a worktree** takes you on, with your work kept.
- When a push or a pull stops because both sides have commits, **Merge from origin** brings them together in a clean working tree.
- **Python, Go and Rust:** **F12** goes to a definition and **Shift+F12** finds the uses. In every language it knows, a function's own parameters and variables are found inside that function alone.
- An agent that ends by itself in the middle of a turn is told of, on the computer and on the phone, and the session waits in **Your turn**.
- An agent at work that has not moved for 30 minutes says for how long, as **Quiet 34m**.
- A passage found in **History** opens its chat at that message.
- Codex: the skills of the folder are listed in the message box.
- Codex: a line in the chat says when Codex leaves out a hook, and **Review hooks** shows what each one runs before you trust it.
- Codex: `/new` and `/init` work in a chat with no terminal.
- The short notes Claude Code writes between its calls show in the chat.
- A mistake in a Claude Code settings file is named in the chat, with the file it is in.
- A picture of the session's folder shows in the reply that names it.
- **Save as…** in the menu of a file in **Files**.
- On another machine: **Ctrl+P** and the search of the project's files, **Restore code** in a chat there, and the folder's menu opens it in VS Code or Cursor (and, for WSL, in File Explorer). **Clone from URL…** makes a clone there, and **History** lists the conversations agents had there without Oyakata.

### Changed
- Agents use the fast cores of a Windows computer too. What you do yourself still goes first.
- A plan approved in a Claude Code chat can go on in **Bypass permissions**, when the chat ran in it before.
- A long chat and the changes of a folder open sooner.
- A link in a chat that another app opens asks first, with the whole address and the app's name.
- **Restart:** a message from your phone or from another session that the agent had not read is told of too.
- Large repositories: a new search ends the one before it, the branch menu draws the first 200 branches, and the changes are read once after a branch switch.
- An answer given in **Your turn** marks the session as read.
- A folder that is not in a Git repository says so in **Changes**, without choices that do nothing there.
- A chat with an ACP agent shows the files it changed, with the diff.
- A text file outside the session's folder follows what is written to it while it shows.
- A past conversation is listed under the name you gave its session.
- The pull requests of ordinary folders are listed too, and open in the app.
- Claude Code's models can be picked by name on another machine.
- **Usage data** is the name of what the app sends about its use, and the setting says in two sentences what it holds.

### Fixed
- Codex: a message sent right after an update, while Codex was slow to answer, is sent once it answers.
- **Restore code** is offered in a menu opened right after a reply.
- A session pressed right after one was started in a new worktree is the one shown.
- Codex: changing a chat's permission to **Workspace** keeps the network access of your own Codex settings.
- The windows go on answering while the app saves its state and the list of working sessions.
- The branch can be switched again after **Changes** missed it once.
- **Amend last commit** is offered in a repository that was not cloned, and says why when it is not.
- The list of pull requests is read again after a review.
- The phone connects again sooner once the computer is back online.
- Japanese, Chinese and Korean: Enter that ends a conversion sends nothing when a reviewer or a link is typed.
- Text boxes of the Git windows have the font of the app.
- A message that the GitHub CLI is needed names the computer it is needed on.
- A chat that goes back says that files stay when there is no code to put back.

## [0.3.6] - 2026-12-25

### Added
- **Pull requests from draft to merge, in the app.** **Open the pull request** opens the app's own view: the description, the comments under the lines they are about, and conversations you can resolve. A draft has **Ready for review** in its merge window, and a merge done by hand can delete the branch on GitHub.
- **Apply suggestion** puts a change a reviewer suggested into the local file, for you to look at in **Changes**.
- **Update branch**, in the merge window of a pull request that is behind or has conflicts, merges the base into its clean local worktree. Also, the title and description can be edited from its conversation.
- When the branch has other commits on origin, the agent can be asked to bring the two together.
- Read a GitHub issue in the app and start a session with a reference to it.
- A repository that the active account of `gh` cannot see is read with another account signed in to `gh`. Before you write, the app names the account.
- **The file editor** finds and replaces (**Ctrl+F**, **Ctrl+H**), comments lines and edits in several places at once.
- In local TypeScript and JavaScript files, **F12** goes to a definition and **Shift+F12** finds the uses.
- **Changes:** with **Unstaged changes** chosen, discard one hunk, or stage or discard every file listed at once. **Unstage all** is with **Staged changes**.
- **Changes:** the words that changed within a line are marked, and a selected commit shows its author, date and message above the diff.
- **Accounts:** each project remembers the account last chosen for an agent. Scheduled tasks, and new sessions from the phone, have an account list too.
- On Windows and Linux, a line under the top bar says when the computer is about to run out of memory, and opens the Resource manager.
- `/export` saves a Claude Code or Codex conversation as Markdown.
- Codex: the edit approval card shows the files and the diff. A review can look at one commit or follow your own instructions. Warnings and the progress of MCP tools show in the chat.
- **Ctrl+Alt with an arrow key** goes to the pane on that side. A pane with all its tabs moves by dragging the space after its tabs.
- A bot's notes can be previewed as they were on an earlier day, and restored.
- `oyakata session archive` lets a session archive a finished session that it started.
- The visible area of a browser tab can be copied as an image.

### Changed
- **A message that was not read before Oyakata closed** is told of when it opens again: the session is marked unread and its chat says so at once, even with its tab closed before. The question before quitting says so too.
- Before it closes for an update, Oyakata checks the downloaded file on Windows and Linux, and the free space on Windows and for an AppImage kept on another disk. When something is missing, it stays open and says what.
- A search of the project's files no longer leaves out part of a large Git repository, and finds again what it was left with.
- The **Changes** panel follows the files as they are written.
- **Generate with AI** drafts a commit message in the form of the latest commits, and a pull request in the repository's template.
- A request typed after `/plan` in a chat on this computer is sent once the agent is in planning mode.
- A file name in a terminal opens in the editor at its line, and a file opened from its diff opens on the change being read.
- A session in an ordinary folder, with no worktree of its own, shows the pull request of its branch.
- A file's diff takes the whole height of its pane.
- **Restore code** in a Claude Code chat lists every file that changes, and says first when changes made since would be lost.
- Messages between sessions that are over the number for a minute wait and go in by themselves, instead of being refused.
- Text in a terminal whose color is close to its background is drawn so that it can be read.
- Sign-in status is shown for each account and machine by itself.
- One tilde on each side no longer strikes text through; two still do.

### Fixed
- Removing a worktree also looks for work inside its submodules: edits hidden by index flags, and files in a submodule that was never fetched.
- Codex: messages keep their order when a turn ends as one is handed over. A plan shows once.
- Antigravity: long replies are read whole.
- An agent run over ACP goes on showing after a restart, with the effort you chose.
- Text you write is kept: on a question card while you look elsewhere, in a review edited in two windows, in a reply edited while it is sent, and in a new session on the phone while you open a notification.
- A queued message whose attachment was refused stays at the front with the reason, and the queue is saved again once the disk has room.
- A session you stopped is not continued by itself.
- **Restart session host** says when it failed, and the stopped sessions can be started again.
- Scheduled tasks: changes and item commands are confirmed only once saved. A task that a version cannot read keeps its waiting run and its watch of a pull request.
- A request that ends directly from the background notifies you.
- Browser tabs keep their pages and notes over a restart. Pinned tabs come back to their place from a window of their own.
- The number of checks of a pull request counts all of them, and a pull request shows also when its checks may not be read.
- A pull request just made shows on its session's row at once, and the mark of a review stays small there.
- A column of numbers of a CSV or TSV table is sorted by value, also below zero and with decimals.
- Choosing a folder on a Windows machine over SSH leaves out those Windows hides.
- Japanese, Chinese and Korean: **@** lists files right after such text, file names in it become links, a web address ends where the text goes on, Enter that ends a conversion confirms nothing in Settings, and a search finds names whichever way their characters are composed.
- A pane too small to halve stays as it is.
- Phone: open chats go on after a reconnection, unsent text stays when you switch sessions, a new message is not replaced by an earlier start, and navigation stays in reach on a low screen.
- A local preview waits for its server to start.
- On a Mac, the sessions go on when an update cannot be unpacked.
- On Linux, recent folders whose names differ only in case are kept apart.

## [0.3.5] - 2026-12-25

When you update from 0.3.3 or earlier, let the messages queued in your chats be sent before you restart: those versions do not keep them.

### Added
- **Archive workbench**: a finished workbench goes to **Archived** whole, and **Restore workbench** brings it back with its panes, tabs and sessions as they were.
- **New one in the same shape**: a new workbench with the panes of another, and each folder, agent and account chosen for a new conversation.
- Phone: find past conversations by title or text in **History**, and go on with one.
- Phone: **Your turn** asks what comes next when an item ends, and whether an item whose pull request was merged is done.
- The sessions of another computer open in a tab are listed in the sidebar, those waiting for you first.
- Items: **Cancel item**, and **Open again** on a closed one.
- A file of the Files panel can be dragged to your file manager, a web page or another app.

### Changed
- When the computer is busy as Oyakata starts, it waits for the session host that runs your sessions, however long that takes, and says so. No session is ended or started a second time meanwhile.
- A page of the browser, or a window, that is slow to answer is asked about before it closes with something unsaved or agents at work.
- A permission card names the file by its path in the session's folder.
- Phone: **Refresh** in a session's changes reads its pull request and checks from GitHub again.
- Agents on a machine reached over SSH run at the usual priority.
- A new session opens faster with many sessions in the sidebar.

### Fixed
- After **Restart session host**, a chat that was at work is asked to go on before its queued messages are sent, and a first message that waits for its agent is kept.
- A first message is given back when its workbench was put to sleep before it went.
- An answer or a message sent while a chat opens its conversation is said to be sent only once the agent has it.
- Phone: a new session or an answer asked for while the connection is cut is done once, and the phone says what became of it. The same goes for a commit, a push and a merge.
- Phone: the message box stays in sight with the phone on its side.
- Lists that Oyakata keeps, such as the worktrees it made, are not emptied when their file cannot be read for a moment.
- Two windows that change the same list, or remove the last two workbenches, at the same moment lose nothing.
- A scheduled run that waited is not started beside another of its task, and news of a pull request is not told twice after a restart.
- A terminal on another machine shows its earlier output, at the right width, after Oyakata was closed and opened.
- The model and permission mode shown in a Claude Code chat are the ones it runs with after a change, also when it refuses two in a row.
- A plain terminal started from an item is linked to it and does not take it over.
- A chat of a project opened through a link keeps the project's other folders when it moves to a worktree that is there already.
- The Scheduled tasks page also lists a run of a kind only a later version knows.
- After a search in **History**, the memory it took is given back.
- Names, menus and the message box stay usable in narrow panes and sidebars, and by keyboard.

## [0.3.4] - 2026-12-25

### Added
- Phone: push a session's commits, create its pull request, review it and merge it, or turn auto-merge on or off. Each screen shows what it will do, and as which GitHub account, before you press.
- **+ Also send** on the New session page: the same first message to up to six agents, each in a worktree of its own.
- Side chats go on at the right, for more than one question.
- A Claude Code chat can open a page in a tab of its own, read it, press and fill things, once you allow the site.
- An agent can ask to go on in its chat at set times. Nothing is made until you choose **Create schedule**.
- Notes on a previewed Markdown document, sent together to the agent.
- A diff's lines before and after side by side.
- Items: add your own, put them in order, mark them done, and be asked about the next one.
- Codex's MCP servers can be added, turned off and removed in the settings.
- Move a chat to a new worktree with a copy of its uncommitted changes.
- Links that open the New session page with a message written in it.
- The month's use of GitHub Copilot CLI on the usage bar.
- On another machine (beta): connecting again by itself, a Mac as the other machine, Codex chats that move there and back, scheduled tasks in a folder there, files to download, and changes to read from the phone.
- **Collapse all projects**, and workbenches in the list Ctrl+J opens.
- A setting for continuing interrupted work after a restart.

### Changed
- Queued messages, a first message that waits for its agent, and what was chosen for a Codex chat's next turn are kept over a restart.
- A turn that did not finish says **Limit reached** or **Failed**.
- When the computer refuses notifications, the window says so once.
- History searches every past conversation.
- Commit and push wait for long hooks and can be stopped.
- A page with unsaved changes asks before it is left or closed.
- **Write a draft** is now **Generate with AI**.

### Fixed
- Sessions that a restart cut off, and that were still waiting to go on when Oyakata closed once more, go on after that restart too.
- Scheduled tasks that wait for news of a pull request keep waiting after a restart. In 0.1.34 to 0.3.3 they stopped at a restart. After the update they are watched again by themselves, for a week from then.
- Unread answers stay in **Your turn** after the computer was off.
- What Codex had written is kept when a reply is cut short.
- Previews find a port past the ranges Windows keeps for itself.
- Bots and pull request watches wait while the computer has no network.

### Security
- What goes to another machine waits for it to say which one it is. When a different one answers to its name, nothing is started.
- A scheduled task that goes on in its last session pauses, and says why, when that session may do more than the task starts with.
- The phone's page is served through Tailscale while Oyakata has it open. What a phone asked for is done only while it is paired.
- The lists of known machines, agreed repositories and allowed commands are read from the copy before when their file cannot be read.

## [0.3.3] - 2026-12-24

### Fixed
- A session started in a new worktree always starts there. Now and then it could start in the project's own folder instead, and as a terminal where a chat was chosen.
- On a Mac, **Restart** installs the update also when Oyakata has just looked for updates again. Pressed within those seconds, it could open the version from before, or not open again.
- Renaming a workbench while something else changes no longer takes the window to an error now and then.

### Security
- If more than one person signs in to this PC, restart it after updating, so that every terminal runs the new version.
- What is checked before a chat or terminal on another machine is taken up again is stricter.
- Temporary files are kept in a folder of their own.

## [0.3.2] - 2026-12-24

### Fixed
- On a Mac without Git, the macOS window that offers to install the command line developer tools does not open by itself. Oyakata leaves the `git` that macOS puts in place of a real one alone, and says that Git was not found. Codex runs `git` itself, with or without Oyakata, so the window can still open when you use Codex in a Git repository on such a Mac.

## [0.3.1] - 2026-12-24

### Fixed
- On Windows, Claude Code installed with **Install** or with its own installer is found by **Check again**, and a session with it can be started. It was shown as **Not installed**. The same goes for Kilo Code and MiMo Code.

## [0.3.0] - 2026-12-24

If you go back to 0.2.7: a chat brought back from another machine, in which nothing was said here since, shows no conversation there. It is back once you update again.

### Added
- **Bring a chat back from another machine** (beta): **Change working location…** on a Claude Code chat you moved there offers a new worktree on this computer. What comes back is listed first: the conversation, its commits and its uncommitted changes. The folders it was in stay as they are.
- **Hand off…** where a chat says that a usage limit stopped it: it lists the other agents installed there, with how much of their limit is used where that is known.
- Phone: a chat that a usage limit stopped says so, with **Continue when it resets** and **Hand off…**.
- **Run in background** on a running command or subagent of a Claude Code chat on this computer. The turn goes on, and stopping the turn leaves it running.
- **Resource manager**: the memory and the CPU each session takes with everything it started, and **Stop** for one session alone.
- Read a text file outside the session's folder in a **Read-only** tab, by pressing its name in a chat. One whose name says it may hold passwords or keys is not shown there.
- Open a folder from outside the window: start Oyakata with the folder, or run `oyakata open <folder>` in a session. It shows the **New session** page; nothing starts and nothing is trusted by it.
- Link an issue to a session after it has started, by **Link an issue or pull request…** in its menu.
- **Auto-fix** asks the agent to resolve a conflict with the base branch too, once for each head commit.
- **Commit** with nothing staged lists every change and offers **Stage all and commit**.
- One notification says when scheduled tasks did not run because Oyakata was not running or the computer slept.
- `oyakata schedule edit` changes a scheduled task and keeps its history.
- `oyakata session new` takes `--worktree-name`, `--from` and `--split` (a pane beside the caller).
- A conversation on another machine stays in **History** after its session is removed, and can be resumed from there (beta).
- A preview in `.claude/launch.json` can be only a `url` on this computer: it opens the server you already run.

### Changed
- A `.env` file pasted into an agent's environment variables is read as such files are (`export`, quotes, comments), and the box says which lines it does not use.
- A CSV file separated by semicolons or tabs is shown as a table.
- The right sidebar can be as wide as half the window, up to 1000 pixels.
- Dates and times are in the language of the app.
- Oyakata for Linux is no longer a beta.
- The phone's page follows **Diff colors**.
- On the phone, a session on another machine says that its changes, files and pull request are shown on the computer.
- A plan approved from the phone goes on in one of the two modes its buttons offer.
- A phone that is unpaired forgets its drafts and the messages waiting in it.
- On the phone, a message that may not have arrived is shown in full.
- The tab of another computer loads again by itself once that computer is back.
- Over SSH, a message whose arrival is not known says so, and can be put back in the box once the connection is lost or after a minute and a half.
- A worktree on another machine that is being made as the connection is cut is taken away again there.
- One preview that cannot be used is left out with the reason; the others still work.
- A folder in WSL chosen for a schedule, a bot or a session whose folder is gone is refused, with the reason.
- What starts on another machine has the environment variables as they are there at the last connection.
- The sessions taken up from another machine are those kept on that machine.
- A pull request is made of the branch and commit the dialog shows, also for a folder on another machine; when they have changed, you are asked to look again.
- A link in the tab of another computer opens in your usual browser once for each click.

### Fixed
- A worktree that another session opened through a link is kept when a session is removed, also on another machine.
- When GitHub's answer to creating or merging a pull request is lost, Oyakata looks at the pull request again and says how it stands.
- A Codex chat shows its model also when its record is written a little after the turn ends.
- A chat moved to another machine starts there from what the move itself says.
- A tab closed while its file is being opened stays closed.
- A session stopped in the **Resource manager** says that it has ended, and can be started again where it is shown, or from the phone.
- When a port of another machine could not be opened, the click says so, and the next one tries again.
- On Linux, the note about sessions that run on after the last window is closed names the menu that stops them as it is shown.
- On a Windows machine over SSH, stopping or removing a chat ends its agent also for a user who is not an administrator. While sessions started before the update still run there, this begins once they have ended or that machine has restarted.

## [0.2.7] - 2026-12-24

### Added
- **Settings → Agents → Continue chats when the usage limit resets**: every Claude Code or Codex chat that a usage limit stops from then on goes on by itself. It is off unless you turn it on, and **Do not continue automatically** takes it back for one chat.
- A folder in WSL can be chosen by its Windows path (`\\wsl.localhost\…`) on the New session page. It opens in its distribution, with the same questions as **Folder over SSH or in WSL…**.
- Side questions work on another machine, for Claude Code, Codex and Antigravity (beta).
- A Codex terminal on another machine shows its status, and a Codex chat there can use the `oyakata` command (beta).
- An agent added in Settings with a **Chat command** can be a chat on another machine (beta). The environment variables set for it in Settings are not sent there.

### Changed
- A chat chosen to continue after a usage limit goes on as soon as the usage read shows room, not only at the reset time. Chats go on one at a time. After a day, the chat offers **Continue** instead.
- The model and effort of a Codex chat on another machine are shown.
- A command of an added agent in which an API key is recognized is not sent to another machine; the session says what to do.
- Turning off the phone page ends the connections of the phones at once.
- When the commits a move to another machine would send have changed, the move is shown again before anything is sent.
- In Japanese, the reasons why a worktree, a session or a bot failed are shown in Japanese.

### Fixed
- Claude Code's usage that arrives while its plan is being asked for is kept.
- An agent's `oyakata` command given right as its session starts is answered.
- A small picture attached to a Codex chat on another machine is sent there.

## [0.2.6] - 2026-12-24

### Added
- **Move a Claude Code chat to another machine** (beta): **Change working location…** lists the projects on machines over SSH and in WSL. The dialog shows what is sent and what is not; the conversation, its commits and its uncommitted changes go on in a new worktree there. What is here stays as it is.
- **On another machine** (beta), files of a session's folder are edited and saved in the editor, and made, renamed and deleted in the Files panel. When a file changed there meanwhile, you are asked which one to keep, and edits made while the connection is cut are kept, and saved once it is back.
- Create a pull request from a folder on another machine (beta), by the `gh` of this computer. The dialog names the repository it goes to.
- Start a session from the phone in a folder on another machine (beta) that you trusted and opened a session in before.
- `oyakata session new --cwd` takes a folder on another machine (beta): `ssh://<name>/<full path>` or `wsl://<distribution>/<full path>`.
- Claude Code and terminals on another machine can use the `oyakata` command there (beta): to name and note their own session, and to list and write to the sessions on that machine.
- **Clean up archived worktrees** lists those on other machines too.
- A session on another machine whose worktree is gone says so, and offers to make it again.
- What a bot did by itself opens from the bot's menu (**Open its work conversation**) and from its last run in **Scheduled**.

### Changed
- Oyakata keeps where each folder you trust really is, and asks again when that changes.
- A session on another machine shows its subagents and context from what that machine sends. What its agent says of its plan's usage is not counted as this computer's.
- A bot whose turns fail three times in a row is paused and shown in **Your turn** with the reason, and its scheduled run is recorded as failed.
- The setting for where worktrees go says that those on another machine are made in the repository there.
- A pull request is made only in the repository the dialog names, also for a folder on this computer.

### Fixed
- A session that cannot start because its files cannot be written says why, and offers **Restart**. A terminal on another machine starts without them.
- An agent that starts after the app has stopped waiting for it is ended.
- **Stop** ends a worktree's archive command also before it has started.
- When find in a chat is closed while the agent starts, the message box gets the keyboard once it can be written in.
- On Linux, closing the last window waits for the files being saved.
- A session on another machine shows no account of this computer.

## [0.2.5] - 2026-12-24

### Added
- Phone: a message written while the computer is out of reach waits above the box and is sent once the computer is back, with the page open. One that has waited over 30 minutes, or follows something else sent to the session, asks you first.
- **On another machine**, a session shows the pull request of its branch, with its checks and comments, by the `gh` of this computer. Before any of it goes to an agent there, you are asked about the repository.
- Start a session on another machine from a pull request, and pick from the lists of issues and pull requests there.
- On a Mac, Cmd+Backspace and Cmd+Delete delete to the start or the end of the line in the file editor.
- The tab of another computer, and its workbench in the sidebar, count what waits for you there.
- Claude Code in a terminal on another machine shows its status: **Needs you**, and when its turn ends.

### Changed
- What finishes while you are away from the computer (its screen locked, or nothing touched for three minutes) stays unread and is told to your phone, also for the session in front.
- When another machine answers to a name you already use, its folders are asked about again.
- A project opened through a link and directly is one project in the sidebar and on the phone.
- A folder opened through a link is asked about once. When you trust it, where the link leads is kept with your answer, and you are asked again when it leads to another folder.
- Every panel finds a session's files the same way: a file that a link puts outside the session's folder is shown as outside it.

### Fixed
- With files open side by side, Ctrl+S saves the one you clicked into and are editing.
- A picture is shown also when its file has the ending of another kind of picture.
- The keys that move by word work in the file editor.
- Saving a file in the editor while an agent writes it keeps what the agent wrote in more cases, and says that the file changed.
- A session on another machine is not archived by itself when its changes could not be read.
- `oyakata open`, links in a chat and PDFs open a file named by where its folder really is, for a folder opened through a link.
- In **Jump to a session** and the other palettes, only a pointer that moves chooses a row.
- On a Mac, sessions cut off by a restart go on without waiting for memory that is there.

## [0.2.4] - 2026-12-24

If you go back to an earlier version, an open tab of another computer becomes an ordinary browser tab.

### Added
- **On another machine**, over SSH or in WSL, a session's **Changes** panel shows what changed in its folder and lets you stage, commit, push, pull and switch branches there. The **Files** panel opens its files to read.
- Start a session in a worktree on another machine: one that is there, or a new one. The project's setup and archive commands run there too, and a worktree Oyakata made is deleted with its session.
- The agents that speak ACP run as chats on another machine too, as Claude Code and Codex do.
- **Open another computer…** (right-click a pane's **+**, or **View**) opens the Oyakata of another computer in a tab, with the link from **Copy link** in its phone settings.
- Resolve merge conflicts in the editor: **Compare and resolve** in **Changes**, then **Use current**, **Use incoming** or **Use both**, and **Mark as resolved**.
- **Settings → General → Settings file** takes your settings and workbenches to another computer as a file. Commands and anything that may hold a secret stay out.
- Move a Claude Code or Codex chat to another project and go on with the same conversation.
- Images open in a tab: PNG, JPEG, GIF, WebP and SVG. One outside the session's folder is shown when you choose **Show here**.

### Changed
- Linux: closing the last window leaves the sessions running, and they are there when Oyakata starts again. **⋯ → File → Quit completely** stops them.
- The terminal of an agent that does not ask about a folder by itself asks whether you trust it before it starts. On Windows, so does saving a scheduled task that runs in the background or has a check before each run.
- Quitting completely ends the sessions on other machines too. An update leaves them running.
- A new bot starts without a question about the folder Oyakata made for it.
- A long **History** list shows faster, and a new installation's first window opens sooner.
- The histories of items, bots and scheduled tasks are shown in your language.

### Fixed
- Phone: a message is sent once, also when the connection is lost before the answer.
- On a Mac, Kilo Code and MiMo Code are found when installed with their own installers.
- Removing a session on another machine ends it there, also when the connection was lost.
- Windows: closing a terminal whose shell has ended no longer looks for that shell by its old number.
- **Changes** follows what is staged in a worktree and the number of conflicts left, and no other step is offered first while a merge or a rebase is under way.
- A commit that could not be made because Git could not be read says so.
- The app no longer keeps watching a folder that was deleted.

## [0.2.3] - 2026-12-24

### Fixed
- On a Mac, Claude Code, Antigravity, GitHub Copilot, Goose and Droid are found when installed with their own installers. They were shown as **Not installed**, and a session with them could not be started.

## [0.2.2] - 2026-12-23

### Changed
- Starting from a fork's pull request asks whether you trust its files.

### Added
- **Start session** on a pull request no session works on opens the New session page for it.

## [0.2.1] - 2026-12-23

If you go back to an earlier version, archive commands set in the settings are lost.

### Added
- An archive command for a project (**Settings → New sessions**), which runs in a worktree before it is deleted, to stop a container for example. If it fails, the worktree is kept and you decide. A repository can carry one in `oyakata.yaml`; it is shown before it first runs.
- Opening a `localhost` link in a session over SSH shows the page its server there serves, in your browser here.
- `oyakata search "<words>"` lets an agent find past conversations by what was said in them.
- **Start session** on an open item opens the New session page with its title and goal as the first message, and links the session to it.
- Phone: **Options** in New session has the model, effort, permissions and the branch a new worktree starts from.
- Phone: comment on a pull request and reply to comments on its lines.
- A new worktree gets the submodules your main folder uses.
- Each WSL distribution in the list to pick one from says **Running** or **Stopped**.

### Changed
- Removing a session names the ignored files that only its worktree has before they are deleted with it.
- Picking a project's preview in a folder you have not trusted yet asks about the folder first, and shows the whole command.
- A file that still has conflict markers is asked about before it is staged or committed.
- A chat with no project starts at once in the folder made for it, without asking whether you trust that empty folder.
- Phone: a session that waits for its folder to be trusted says so. A pull request is shown whether or not it has checks, with its title and state at the top, its comments drawn as Markdown and its resolved threads marked.
- When uninstalling on Windows cannot go on, it says so and offers **Retry**. If the program's file cannot be removed, the entry in the list of installed apps stays, to uninstall it with again.
- On Linux, quitting also asks when a shell runs a command.
- What was called experimental is now called beta, and the guides say what was checked and what does not work yet.

### Fixed
- A copy of a Codex conversation shows what was said before it was copied.
- A session's first message waits until the agent has drawn its screen, and while a question is open there.
- A new worktree starts from the branch you picked, whatever characters its name has.
- Searching past conversations finds what was said, not folder names and IDs kept beside it.
- An agent in a terminal on a Windows computer over SSH starts the same way as a chat there.
- A first Codex chat that is not signed in offers **Sign in**.
- A folder added to a session reaches the agent that is started again for it.
- A file that clashes in a merge is listed once among the unstaged changes.
- The draft of a review stays one when its pull request is open in two windows.
- The pull requests page says when it does not list them all.
- The pane says when a session could not be linked to its item.
- Phone: the note that a commit was made stays once nothing is left to commit.
- Quitting stops the usage and version readings that still run.

## [0.2.0] - 2026-12-23

If you go back to an earlier version, workbench groups are lost (the workbenches stay), and so is pull request news not yet sent to a bot.

### Added
- Sessions on another machine, in beta: choose **Folder over SSH or in WSL…** on the New session page to work in a folder on a Linux or Windows computer you reach over SSH, or in a WSL distribution. The agent installed there runs there, with its own sign-in. Claude Code and Codex run as a chat or in a terminal, the other agents in a terminal, and files you attach are sent there. See [Working on another machine](docs/another-machine.md) for what it needs and what does not work there yet.
- **Items** lists the open pull requests of every repository your sessions work in, and those that ask for your review, by what each waits for. Agents get the same list with `oyakata pr list`.
- **Write a review** in a pull request's view sends your own review, with comments on lines. All of it is shown before you submit it.
- `oyakata pr link <URL>` shows a pull request of another repository, and how its checks stand, with the session that opened it.
- Workbenches can be gathered under headings in the sidebar: right-click one and choose **Move to group**, or drag it onto a heading.
- On the phone, a pull request's description, comments and reviews can be read.
- A line above the message box says when what you typed holds what looks like an API key, and **Remove** takes it out.
- A chat with Codex says when it cannot reach the service and is trying again.

### Changed
- Oyakata asks whether you trust a repository before it makes a new worktree in it, unless you have already trusted it or a folder it is in.
- Until a folder is trusted, its changes are compared as the files are on disk. Once you trust it, the list is read again as Git reads it.
- In a folder not trusted yet, drafts, side chats, rewinding files and the list of MCP servers say so and how to trust it. So do committing and switching the branch, in a repository that needs it.
- Oyakata asks before it goes on with a conversation another program has open, and says why when Codex refuses one open elsewhere.
- A session nothing was said in starts anew after a restart, instead of failing to resume.
- Removing a session asks about more of what would be lost with its worktree: commits on no branch, commits and stashes in submodules, worktrees inside it and changes git was told not to report.
- Terminal output, a Claude Code chat's model name and its context reading are kept across a restart to update.
- The checks of all pull requests are read in one question to GitHub, so more of them show and fewer requests are used.
- Settings and lists a newer version saved are kept as they are when an earlier version opens them, from this version on.

### Fixed
- A worktree with submodules, or one whose files another program held, can be removed with its session.
- A message that could not be sent, or whose file could not be saved, comes back to the message box.
- Queued messages wait while one of them is being edited.
- Sessions started by commands, bots and the schedule follow the project's options and the bot's permission mode, and a scheduled task is not started twice.
- A task due every minute runs again after a week away, and a bot's day starts on time where the clocks skip midnight.
- A failed `git` call is not shown as "nothing changed", and Claude's usage is marked as not current when it cannot be read.
- The model menu marks the model that runs, and choosing **Default** takes effect.
- A Claude Code chat in a worktree of a repository you trust no longer asks about trust again.
- A window comes back when its monitor is unplugged.
- Uninstalling on Windows while the app runs leaves no program file behind.
- A preview no longer takes the port of another server already running on Windows.
- After typing with an input method, a terminal left and opened again takes Shift+Enter as a new line again.
- IDs in headers are hidden from the log.

## [0.1.34] - 2026-12-24

### Fixed
- Claude Code and other agents installed with **Install**, or with their own installer, are found by **Check again**, and a session with them can be started. On Windows, and on some Macs and Linux systems, they were shown as **Not installed**.

## [0.1.33] - 2026-12-23

In earlier versions, starting a Codex chat in a folder could mark that folder as trusted in Codex's settings without asking you. Please check your Codex settings file (~/.codex/config.toml) for any folder you don't recognize. To stop trusting one, set its trust_level to "untrusted" in that file.

### Changed
- On Windows, Oyakata starts `git`, `gh` and the other programs it uses by their full path, found on your `PATH`. Terminals and the command line of a scheduled task work as before.

## [0.1.32] - 2026-12-23

### Changed
- Every agent's chat asks whether you trust a folder before it starts there, unless you have already trusted it, a folder it is in, or the repository it is a worktree of. The answer is for the folder, not for the agent: the other chats waiting for it in the window start too.
- A chat that waits for that answer is shown as needing you, in the sidebar and on the phone, and notifies as an approval does.

## [0.1.31] - 2026-12-23

### Changed
- A Codex chat asks whether you trust a folder before it starts there, as a Claude Code chat does, unless you have already trusted it, a folder it is in, or the repository it is a worktree of. One started by a scheduled task or a bot waits for your answer too.

## [0.1.30] - 2026-12-23

If you have updated Codex to 0.180.0 or later, update Oyakata too.

### Fixed
- With **Workspace** or **Read only** chosen, Codex's permission requests come to you again. Codex 0.180.0 and later review a workspace session's requests themselves unless they are told who does. To follow your own Codex settings instead, choose **Agent default**.
- After a restart to update, a running Claude Code terminal session's context reading keeps moving.

## [0.1.29] - 2026-12-23

### Added
- Chats with Goose, Kilo Code, Cline, Droid, Auggie, Kiro and Muse Code over ACP, marked **Experimental** on the New session page. Each runs the CLI as you installed and signed in to it.
- From the phone: read a session's folder (a **Files** line above its chat), pick several sessions to archive or mark read (long press), and commit all of a session's changes.
- Bots: start one from a template, show its conversation in any workbench, and let it hand work to another bot by name. A scheduled task can give its prompt to a bot, and an item can be moved to another bot or taken by you.
- A bot can ask to be woken when a pull request changes (`oyakata pr watch`), and a scheduled task can run when one does (`oyakata schedule add --on-pr`).
- Once a day, a Claude Code bot with a long `MEMORY.md` has it tidied: entries are merged, retired or moved to topic files, and the memory as it was is kept in `memory/.history`.
- The Changes tab of a project with several repositories has **All folders**, and a folder that holds repositories shows the changes of each. A session's row shows the pull requests of all its repositories.
- `#` in the message box picks a pull request or issue of the repository.
- **+ → Add working folder…** adds a folder to a session that has started, for more agents.
- A workbench can be moved behind **Show more** without stopping its sessions, and the closed row shows when one there waits for you.
- Settings → Agents → Project tools lists the folder's instruction files and Claude Code's memory for it, with **Open**.
- **History** lists the conversations OpenCode and Kimi Code keep, and says when its text search is still running or stopped early.
- A project's right-click menu has **Project settings**.
- Linux on Arm: `.deb` and `.rpm` packages (arm64).
- The chat says when Claude Code cannot reach the service and is trying again.

### Changed
- The app's pages are served from an address of their own instead of a local file. The first start after the update carries the saved drafts and screen settings across, and takes a little longer.
- If you go back to an earlier version, drafts written after this update are not seen there.
- Auto-fix runs in the app itself, so it goes on with no window open and across a restart.
- In a project of several repositories, a new worktree of each goes side by side in one folder, laid out as the repositories are.
- Making a worktree checks files out on every core, so it is faster in a large repository.
- On the phone, the permission and question cards and the small buttons are easier to press.
- Agents run over ACP are told they run inside Oyakata and can use the `oyakata` command, which also covers scheduled tasks, work items and worktrees.
- The Japanese texts use one word for each thing, and failure messages say what to do next.

### Fixed
- Kimi Code and Goose chats continue their conversation after a restart.
- A chat no longer waits for good on an ACP agent that never answers its start or a stop.
- Saved files are kept whole through a power cut, a damaged file or a full disk, and saving in the editor no longer empties a file when the disk is full.
- The History text search no longer spins on some capital letters, and its snippet shows the word found.
- Undoing a session's removal keeps its unread mark and its place in **Your turn**.
- Turning Auto-fix on or off reaches every window.
- After switching workbench by key, the keyboard stays in the window.
- The Changes panel does not say "No changes" while a folder is still being read.
- A worktree made again can be removed with its session.
- On the phone, the changes line shows once after a reconnect.

## [0.1.28] - 2026-12-23

### Added
- Chats with GitHub Copilot CLI, Kimi Code and Qwen Code over ACP, marked **Experimental** on the New session page. Each runs the CLI as you installed and signed in to it, and a signed-out CLI says which command signs it in.
- An agent of your own that speaks ACP can start as a chat too: set its **Chat command (ACP, experimental)** in Settings → Agents.
- A project can have **Other folders** for its agents to work in (Settings → New sessions → Repository preferences). Each agent is given them by its own option, once you trust each folder. The side panel can show the files and changes of each one, and a session started in a new worktree gets a worktree in each repository of the project, with the same name and branch.
- A video an agent made plays in its reply. Pause it and choose **Annotate** to mark the frame and add it to the message.
- **History** also searches the text of past conversations, and shows a snippet around the match.
- `@` in the message box offers other sessions, so the agent can read their conversation.
- Removing a session can be undone for a few seconds, unless its worktree was deleted.
- Rows under **Other agents** offer **Check again**, and where known the maker's guide and **Install**. A program installed since is found without a restart.
- The hint for a web link in a terminal shows its address.

### Changed
- Updating to this version starts every session again, once: agents continue their conversations, and plain terminals start anew.
- The **Bots** group is always in the sidebar, with **New bot**. Hide it from there or in Settings → General.
- A bot gathers what it is told for three minutes before it wakes, and thirty seconds for an item taken up from its suggestion.
- Antigravity's bottom bar leads with its Gemini limits.
- A Codex chat keeps the writable folders set in Codex's own settings.
- The README opens with a short clip of Oyakata in use.

### Fixed
- An ACP agent that ends keeps its last words shown, a tool call it left unfinished shows as stopped, and output that arrives after a call's final status is kept.
- An ACP chat says when a limit cut the reply off, and one whose agent ended early no longer says it is loading.
- The session host is more robust: it keeps a session's first output until the app listens, takes a long message in pieces, starts a session again as one process, and tells the app about every session when it goes. A rare case where it could stop by itself is fixed.
- A file changed on disk only in its UTF-8 byte order mark is noticed, and saving keeps the mark.
- Removing a session whose former worktree still holds files asks first, and two sessions started with the same worktree name keep the one that was made.
- The Files pane stays connected through a linked folder, and file lists stop being watched once no view shows them.
- Oyakata starts when its saved state holds an empty or broken entry in a list, leaving that entry out.
- Sessions' statuses update in a window that shows no session.
- On Linux, the search hint in the new tab menu is shown whole. With the app in Japanese, the New session tab's close button is named in Japanese.

## [0.1.27] - 2026-12-23

### Added
- The phone's changes screen shows the open pull request's checks, as the computer last read them, with how long ago.
- **Hand off to** works from Grok Build, Antigravity and OpenCode chats too.
- In the browser, **Adjust** on a note tries a part's text size, weight, colors and padding on the page, and the note says what was tried. **Reset** puts the page back.
- A guide to using Oyakata from a phone (`docs/phone.md`).

### Changed
- A New session page keeps what was typed on it while another tab is shown, and one with a task typed on it is shown again after a restart.
- Half-written messages are written to disk a second after a change, and at once when Windows shuts down.
- Messages waiting to be read are kept through a restart: one the agent had not read shows as **Not delivered?**. The first message of a conversation waits thirty seconds instead of eight before it can be called not delivered.
- The list of agents no longer waits for Codex's model list, so its sign-in check answers sooner.
- On Linux and macOS, ending a terminal also ends what its shell ran in the background.
- The Linux install steps name the FUSE 2 and Japanese font packages, and say that closing the last window quits Oyakata.
- Five guides now match the app's controls, and the README no longer links to the X account while it is not available.

### Fixed
- A session started in a new worktree that no window shows (from the phone, a scheduled task or `oyakata session new`) now starts its agent.
- The chat keeps the line breaks an agent writes in a paragraph.
- After a restart, a tool call that never got a result shows as stopped instead of running.
- A file that is not UTF-8 text is not opened for editing, so saving cannot damage it.
- A file deleted on disk while open can be saved again with **Save it again**, and is never written back by itself.
- A worktree asked of a repository with no commits says so instead of showing Git's error.
- A browser page that stops working says so and offers **Reload**.
- A scheduled task whose folder was removed records "The folder is not there".
- The phone says an unavailable terminal can be used by opening it on the computer.
- Codex's terminal hooks are kept when the data folder's path has a space.

## [0.1.26] - 2026-12-22

### Added
- Send files from the phone: where the computer takes them, the photo button chooses a photo or a file (up to 640 KB, four to a message). Kinds that run when opened are refused, and the phone says so before sending.
- When the phone starts a session in a folder of a Git repository, a **New worktree** switch starts it in a new worktree, as the computer does.
- The phone lists its sessions under a heading for each project once there are two or more.
- A question an item asks the person now reaches the computer as a notification or sound, as a session that needs the person does. Clicking it opens **Your turn**.
- `oyakata session new` takes `--model` and `--effort`, checked against what the New session page offers for that agent.
- With the app in Japanese, **Setup guide** opens Claude Code's and Codex's own Japanese setup pages.
- In the file tree, a folder that holds only one folder is shown with it on one row, such as `src/main/java`.

### Changed
- On the New session page, the prompt to choose a folder sits under the folder choices, and the sign-in sentence names the command the **Sign in** button types.
- The Japanese screens use one word each for folder, schedule and worktree, and the first heading is shorter.
- The getting started guide's picture of New session is new, and it mentions **Clone from URL…**.

### Fixed
- In the keyboard shortcut sheet, a long label no longer wraps one word a line.

## [0.1.25] - 2026-12-22

### Added
- **Usage by session ›** at the end of the usage panel opens a breakdown of what each session, project folder or model used over the past 24 hours, 7 days or 30 days, counted from the records Claude Code, Codex and Antigravity keep on this computer. Claude Code and Codex are shown as an estimated API cost, biggest first, with tokens and share; Antigravity in tokens, as its prices are not published. Grok Build keeps no per-request counts, and the breakdown says it is not counted.
- The model menu names the model and effort Antigravity runs by default, read from the last chat it opened.

### Changed
- The sidebar's **Show less** sits under the sessions it shows, beside **Show N more**, with arrows that show which way the list goes. In Japanese it no longer reads "Close".
- The README links to the project's account on X.

### Fixed
- The model button no longer says Fast beside a Claude model that runs at standard speed even with fast mode on; the Fast mode switch says so instead.
- After answering an approval from the phone's **Your turn**, it says the answer was sent instead of briefly asking for an answer on the computer, and the chat no longer briefly asks for one either.

## [0.1.24] - 2026-12-22

### Added
- **New session → Clone from URL…** clones an https or ssh address into a folder you choose and starts the session there. Git never stops to ask a question, a password in the address is not kept, and Cancel removes only the folder it made.
- Changes can publish a repository with no remote to GitHub (private by default), switch or create a branch, continue a merge or rebase, amend an unpublished commit on a branch that is not the default, and force push with lease after a recognized rewrite.
- After a restart, a terminal shows what it printed before above its new start.
- Reply to one of your own messages in a chat, quoting it.
- A running Claude Code chat can be given more working folders.
- Open an attached file from the message box.
- The chat says what a run of CI checks on its pull request came to.
- Format a file when you save it by hand, if turned on in Settings.
- The editor shows who last changed a line (inline Git blame).
- The preview of a CSV or TSV table can change a cell, and the keyboard moves between cells.
- A changed HTML file can be seen as its pages before and after.
- An image dropped or pasted into a Markdown file is saved beside it and linked.
- A local PDF opens again at the page, zoom and place where it was read.
- Settings for the notification sound and its volume, muting one project's notifications, a project's sidebar mark as letters or an emoji, each agent's start view, blue and orange for added and removed lines, the zoom browser pages open at, how wide the chat grows, bold terminal text in bright colors, and which browser data to clear and how far back.
- Tie a pull request to a session by hand; **Ctrl+J** finds sessions by pull request title or number.
- Browser tab and secret requests can be answered from **Your turn**.
- Screen readers announce session requests and finished turns.

### Changed
- The model menu lists only the newest model of each family, stays inside the window, and its search results scroll. Claude Code's effort settings are read as it reads them for newer models.
- The permission button of a Claude Code chat shows the mode Claude Code reports. A command that would start it in Bypass permissions when Settings do not allow that is not started, and a session that reports a mode Settings do not allow is stopped.
- The settings a Claude Code command passes with `--settings`, including a path starting with `~/`, are kept alongside the app's own, and the session's settings file is readable only by you.
- A reason given when you decline a request reaches the agent.
- The shortcut sheet shows one set of keys for each shortcut.
- The file tab's diff is named for what it compares with.
- The README walks through the first two sessions and covers macOS; the docs describe installing, updating and removing the macOS app, and Windows memory that shrinks with some AMD graphics drivers.

### Fixed
- The model button of a running session shows the model its agent reports, also after `/model` inside the agent, instead of the model chosen for the next start.
- A chat switched to a model alias such as `opus`, whose running Claude Code read it as an older model, starts again once its turn ends, so it runs the model the menu names.
- When an agent has no record of a conversation, Oyakata says so and starts a new one in the same place.
- A resting session whose timer wakes before the rest is over is looked at again.
- Chat rows not drawn yet are estimated at the chosen width, so the list does not jump.
- Searching sessions for the word "undefined" no longer finds every session without a pull request.

## [0.1.23] - 2026-12-20

### Added
- A Claude Code chat can go on in another folder, as a Codex chat could: right-click its tab and choose **Change working location…** to move it to a worktree that is there already, or back. The conversation stays the same. Both folders must be on the same commit with no uncommitted changes.
- **Settings → General → Built-in browser → Memory Saver** frees the memory of a browser tab that has been out of view for 4 hours, or the time you choose, or never. Selecting the tab loads its page again, at the same zoom. Tabs with something a reload would lose, such as edits or a video paused partway, stay loaded.
- Each tab of the built-in browser has its own zoom: Ctrl (Command on macOS) with `=`, `-` or `0`, or Ctrl with the mouse wheel. The address field shows it while it is not 100%. Pages of one site shown side by side zoom together.
- F6 and Shift+F6 move the keyboard round the sidebar, the conversation, its message box and the side panel. The keys can be changed in the shortcut sheet.
- When a subagent asks for permission or an answer, its name, if known, is at the top of the card: in the chat, in **Your turn** and on the phone.
- `oyakata workbench new` and `oyakata workbench add` let an agent make a workbench and show sessions on it. The workbench on screen does not change.

### Changed
- [Features](docs/features.md) starts with an overview and follows a first session; the [roadmap](docs/roadmap.md) is one page of what comes next and the known issues; [Troubleshooting](docs/troubleshooting.md) covers Linux too.

### Fixed
- Moving, restarting or rewinding a chat keeps the sessions it watches and the messages held for it. The sessions that watch it are no longer told that it stopped.
- A message sent to a chat whose agent is being stopped is refused, instead of being accepted and never read.
- While a tab is being renamed, one press on another tab opens it.

## [0.1.22] - 2026-12-20

### Added
- The Changes panel has one main button for the next Git step: Commit, Pull, Push or Create pull request. **Pull** only fast-forwards: it never merges or rebases, and says why when it cannot.
- When a Git hook stops a commit or a push, the end of its output is shown. In an agent's session, **Ask the agent to fix this** puts it in the message box, unsent.
- In a permission card, the arrow beside **No** opens a field to say why; **Decline with reason** sends it with the answer. This works with Claude Code, and with Codex sessions that run in a terminal.
- The keys 1 to 9 pick an option of a question card, while no text box is in use and no message is being written.
- Text selected in a terminal can be quoted into the chat's message box with **Add to chat**.
- A project in the sidebar can be pinned to the top or archived, from the right-click menu of its heading. Archiving deletes nothing.
- A tab of the built-in browser that makes sound shows a speaker; press it to mute that tab only.
- **Settings → General → Updates → Automatic updates** chooses between downloading automatically (as before), being told only, and off.
- A Claude session shows a bar in the last 3 days before the sign-in of its account ends, once a day. It says the date, and **Sign in** starts the usual sign-in. A Claude Code that does not name the date shows nothing.

### Changed
- In an agent's terminal, Shift+Enter is sent as Alt+Enter instead of Enter. Where the agent takes Alt+Enter as a new line, it no longer sends a half-written message. A plain shell is as before.
- On a computer with only one of Claude Code, Codex, Grok Build and Antigravity installed, the first New session page has that one chosen, and keeps it as the default for new sessions.
- An agent hidden from the usage bar is no longer asked for its usage, unless an active bot needs it for its limit.
- On macOS, shortcuts are shown with the Mac's signs (⇧⌘L), the menu bar is in the app's language and has **Settings…** and **Full Screen**, and the texts say "this Mac". By default, switching to the terminal takes Control with the backtick key, and Command with it is left to macOS.
- The notes on pull requests from a fork, on opening links in the other browser and on hidden usage say what the app does.

### Fixed
- On Linux, the .deb and the .rpm name the sound and graphics libraries the app needs, so a system that lacks them gets them at install. The AppImage is as before.
- The plus of **New session** and other buttons is drawn, so it shows on Linux systems without an East Asian font.
- When Codex cannot be reached for its usage, the last reading stays, marked as old, with the time it was read.
- In a narrow pane, the name of an agent on the New session page is no longer cut by the note beside it.
- Uninstalling on Windows no longer leaves an empty folder.

## [0.1.21] - 2026-12-20

### Added
- `oyakata file list` shows an agent which files are open in its workbench, which tab is selected and which have unsaved edits. No contents are given.

### Changed
- When a turn fails, the messages queued behind it wait: they can still be edited or taken back, and **Resume** sends them. They go by themselves once a later turn ends well or is stopped.
- A phone that is paired asks once before it pairs with the computer of another link, and stays with its own until that is done.
- A phone connected through a relay shows within 15 seconds that it is paired, or the computer lets it go. With a relay updated to this version too, a new phone gets the place of the oldest one that has not when all the places for a computer are taken.
- The packages leave out the source and the checks: about 9 MB less once installed, and 2 MB less to download.

### Fixed
- On Linux, the app starts on Ubuntu 22.04 and 24.04, where 0.1.20 did not: its terminal library asked for glibc 2.42, and no longer does.
- Without Git on the computer, the Changes panel and the Worktree button say that Git was not found and what to do, instead of "No changes".
- On Windows, **Install** for an agent opens its terminal also where Windows PowerShell comes last on PATH.

## [0.1.20] - 2026-12-20

### Changed
- `oyakata schedule pause` and `remove` follow the same permission limits as `add`, `run` and `resume`. You can pause or remove any task on the Scheduled page.
- A session's message to a bot is held to the permission modes of the bot's conversations and of its settings, as one to any other session is held to that session's.
- A paired phone's removal that could not be saved is tried again until it is, and **Settings → Phone** says so meanwhile. A request a removed phone was still sending is refused.
- Choosing **No project** for a new session keeps that row, checked, instead of adding a second one. A session started there with no message is named after its agent (Codex, Codex 2).

## [0.1.19] - 2026-12-20

### Added
- The right-click menu of a picture opened large has **Save as…**, with the copy and reveal actions a file link has.

### Changed
- When the agent's program is not installed, a new session, a terminal, a scheduled task, a bot and the phone's page do not start it and say so. What was typed is kept. Where you start it, and in a session that ended for that reason, there is **Check again**, with the setup guide for the agents Oyakata has one for.
- The first start after installing shows the window's contents sooner: the copy of the program the session host runs on no longer holds them up.
- The conversation, its notes and cards, and the message box stand in one column on a wide window. A note between messages is one grey line at the left.

### Fixed
- **Your turn** shows an answer whose last line the agent dated a few milliseconds after the end of its turn, instead of the answer before it.
- On the phone, an item or a session opened from a note just after **Mark as read** stays open.
- An approval, a question or a plan in **Your turn** offers **Show terminal** only when the session runs in a terminal.

## [0.1.18] - 2026-12-19

### Added
- A Claude Code bot can look around for work nobody asked for, at the hours set in its settings; it is off at first. What it finds is listed under **Suggested** in Items, with why and what it would do: **Do it** gives it to the bot, **Not this one** closes it. Ten failed looks in a row stop its looking around, and Your turn says so once.
- A bot's row in the sidebar says when it looks around next, or how many wakes are left today once five or fewer are.
- The model menu has a search box when an agent lists more than 12 models.
- Resting the mouse on the path of a PNG or JPEG in a chat reply shows a small picture of it, for images of up to 8 MB in the session's folder.
- Text selected in a file can be quoted into the chat's message box, with the file and its lines: **Add to chat** beside the selection, or **Quote selection in chat** in the editor's menu.
- Ctrl+Enter (Cmd+Enter) in an empty message box sends the first queued message now; the others stay queued.
- The phone's page says how far its connection last got, and one thing to check.

### Changed
- The chat glides down to each new line of a reply instead of jumping to it, except when the system asks for less motion. A long chat takes less of the processor while a reply is written.
- While the scrollbar of a chat is dragged, the conversation at the thumb's place is shown and the thumb stays under the pointer. In parts not read yet, each turn's question and last reply are shown.
- What a bot watches, and the sessions it started that report to it, are kept past a new conversation and a restart. A bot may watch 20 sessions at once, counting only those that run.
- As the app opens, the agents' programs are asked for sign-in and usage, and pull requests are looked up, once the first screen is there.
- A large Claude Code conversation that only waits for a command in the background is compacted after a long rest too, unless one of its subagents is at work.
- Codex command approvals offer only the choices Codex gives, with the reason for a second request first. A prefix rule is shown before it is saved.

### Fixed
- On Windows, quitting no longer ends in a crash now and then while a command runs out of sight, such as a usage reading or a question to another agent. Quitting waits for such commands, 2 seconds at most. A scheduled task whose check is cut short by it comes due again at the next start.
- In a session shown as a terminal, the context ring's menu offers **See what fills it** for Claude Code again.
- A bot's last work conversation is stopped when a new one takes its place, and messages to its name reach the new one.
- The last reply no longer shows under "Context cleared" after `/clear`.
- In a terminal, paths with `$`, `!` or brackets in a name open, and so do the context lines of `grep -n`.

## [0.1.17] - 2026-12-19

### Added
- Bots wake by themselves. Reports and messages other sessions send a bot are kept, and given together to a separate work conversation about ten minutes after the first (thirty once half of the day's wakes are used). A bot wakes at most 30 times a day and not while its agent's plan is used past 80%; its settings change both limits and pause it. Items that go quiet are given to it once. Three failed wakes in a row pause the bot, which shows in Your turn with **Resume** and **Keep paused**.
- An item a bot adds in its conversation with the person shows in Your turn once it is done, with how it ended, until it is marked read. The phone's page lists it too, and a phone with notes on is told.
- In a Claude Code chat without a terminal, the context ring's menu shows what fills the context, the largest shares first, with the tools loaded on demand counted apart.
- Ctrl+click and Shift+click select several sessions in the sidebar, with or without worktrees, to archive, unarchive or remove together.

### Changed
- In a session shown as a terminal, the context ring's menu no longer offers to show what fills the context; type `/context` there.

### Fixed
- A finished turn is listed in Your turn only when it answers the person's own message. Messages from other sessions, schedules, bots and restarts no longer add one; the session stays bold as unread. Unread replies from before this update leave Your turn once and stay bold.

## [0.1.16] - 2026-12-18

### Added
- Where the browser supports app badges, the phone page kept as an app shows the Your turn count on its icon. It is updated when a notification arrives or the list changes, and cleared when nothing waits. Chrome on Android shows a dot instead of a number.

## [0.1.15] - 2026-12-18

### Fixed
- An earlier unread mark no longer puts a reply to another session in Your turn, and a session started by an agent is no longer taken as one the person marked unread; it stays bold in the sidebar. A restart keeps the time each session last did something. Older unread rows that carry neither clue are still listed.

## [0.1.14] - 2026-12-18

### Added
- **Edit message** beside a sent chat message, on hover or keyboard focus, edits it in place; **Send** opens the conversation at that point and sends only the edited text. **Fork from here** opens a new conversation from that point with the text unsent, and the rewind menu uses the same label. Claude Code edits stay in the same tab; Codex edits open a new tab. Files and images are not restored.
- The phone's page lists items' questions in its Your turn, answered with a choice or the person's own words. The answer is kept on the item and typed to the session that asked, which is started if it is not running. A phone with notes on is told of each new question.
- The phone's page shows up to 120 recent lines of the terminal of a session without a chat, read again while the page is visible, and a box that sends one line and Enter to it. An older app on the computer keeps the previous note.
- On the phone's page, `/` at the start of a message lists the project and global quick commands saved on the computer; tapping one puts it in the draft.

### Changed
- A bot's conversations get the bot's folders: added directories for Claude Code, writable roots for Codex. A Claude Code bot's conversation runs `oyakata item`, `oyakata session list` and `oyakata session read` without asking.

## [0.1.13] - 2026-12-18

### Added
- Bots: a session that keeps a role, and what it learns, from one conversation to the next. **Create a bot** on the New session page, or the **＋** of the Bots group, asks for its name, role, folders, and agent (Claude Code or Codex) with a model, effort and permission mode. Each bot has a folder in the data folder where Oyakata writes its role (`AGENTS.md`, `CLAUDE.md`) and it keeps its memory (`MEMORY.md`). Bots are kept in `bots.json`.
- The **Bots** group in the sidebar, once there is a bot: its colour, name, open items and what it is doing, with the sessions it started listed under it. Its menu (right-click, or Shift+F10) starts a new conversation, opens its settings, or removes it; a removed bot's folder is kept.
- Items: work kept by the app with a title, a goal, one of six states, links, a log and at most one open question with choices. Agents use `oyakata item`, and `oyakata session new --item <n>` links the session it starts. Items are kept in `items.json`; closed items beyond the newest 200 move to `items-closed.jsonl`.
- An item's open question is listed in **Your turn** and counted in the sidebar; the answer goes to the session that asked.
- **Items** in the sidebar opens a tab with every item grouped by state, with a filter by bot. An open question can be answered there too.
- A session linked to an item moves the item to in progress when it starts a turn.
- OpenCode can be started as a chat over ACP, reopens its conversation after a restart, and opens a copy of it for **Continue in terminal**. Sign-in instructions show when authentication fails. OpenCode 1.19.6 is told to update or to use the terminal.
- The model menu's first line is **Update <agent>** while a newer release of Claude Code, Codex or Antigravity is out.
- The phone's page opens with no network. When it is out of reach, the list is faint, a band says when it was last seen, and sending and answering wait.
- The phone's page shows the name of the computer it is connected to.

### Changed
- `oyakata guide` says when to keep an item and to ask on it with choices.

## [0.1.12] - 2026-12-18

### Added
- A pane above or below another can be collapsed to its header row with the arrow in its header. The others in the column take the room; pressing the header or the arrow opens it again at the size it had. Collapsed panes are saved.
- **Maximize** in a pane's header makes it fill the workbench while the others keep running; **Restore** shows the layout as it was. It is per workbench and not saved.
- A pane that fails to draw has **Close** next to **Retry**.

### Changed
- An update keeps the background process that keeps terminals running, unless the new version says it must be replaced. Updating from 0.1.11 keeps it, so builds, test runs and plain terminals go on. Updating from 0.1.10 or earlier still replaces it once.
- A permission prompt, question or plan asked in a Claude Code or Grok Build chat waits until it is answered, taken back, or its turn or process ends, instead of nine minutes. One that ends with no answer is not allowed, and the agent is told that nobody answered rather than that it was declined.
- A question from a Claude Code subagent running in the background stays open after the session's turn ends, and the session shows **Needs you** until it is answered.
- "Your turn" keeps showing the answer to the person's own message while it is unread, even after the session answers another session.

### Fixed
- A second approval request in a chat while one was open answered the first as declined.
- A chat's open permission prompt vanished when the app restarted and left its sessions running. It is shown again, for Claude Code and Codex chats.
- Holding a chat's scrollbar could make the chat draw its rows again without end, or show no rows near the top.
- A message held for a Codex chat could wait up to 20 seconds more after a quick turn.
- The app's own folders were deleted in a way that could go through a junction on Windows. Of a link, only the link is deleted now.

## [0.1.11] - 2026-12-17

### Added
- A session's tab can have a window of its own: drag it out of the window, or choose **Move to new window** in its menu. It goes back when dragged into another window, with **Move back to main window**, or when its window is closed. The session runs on meanwhile.
- `/btw` in an Antigravity chat asks a side question without disturbing the chat. Text selected in a reply can be asked about the same way.
- **Mark as read** on a finished turn in the phone's "Your turn".

### Changed
- Updating to this version restarts the background process that keeps terminals running: agent sessions resume from their conversations, but anything else running in a plain terminal ends.
- An answer of your own to an agent's question can have several lines: Shift+Enter starts one, Enter sends.
- The Japanese command list describes `/btw` and `/fork` in Japanese.

### Fixed
- On Windows, removing a worktree that had a junction to a folder outside it also deleted what was in that folder, at any depth and without a word when git ignores the link. All versions up to 0.1.10 are affected. Now only the link goes; when one cannot be taken away, nothing is deleted and the app says which. The cleanup of archived worktrees leaves a worktree with such a link alone. The question before deleting names the links, and says that what they lead to stays.
- An error while drawing one part could leave the whole window blank. Each pane and sidebar now fails by itself, with **Retry**, and the app's log says where it failed, without words of a conversation.
- A chat whose rows never settled could keep drawing itself until the window went blank. It now stops in time.
- On Windows, two terminals whose programs ended at about the same moment could end the app, or leave it unable to close.
- **Continue in terminal** on a Grok Build or Antigravity chat opened an empty conversation. The terminal now has a copy of the chat's.
- Starting a session in Plan mode made Plan mode what the next session was offered.
- A terminal shown in one window after another could have its first line missing, or be empty.
- "No response requested.", a line Claude Code writes itself when a session cut off in a reply is resumed, was shown as the agent's words.
- A workbench row in the sidebar grew taller, with a tall red block, while one of its sessions waited for approval.

## [0.1.10] - 2026-12-17

### Added
- **Mark as read** beside **Open** takes a finished turn off "Your turn" without opening its session.
- A message from the phone starts a session that is not running, continuing its conversation. A session started on the phone shows its first message at once.
- The phone's page has settings behind a gear: notifications, installing the page as an app, the phone's name, the computer it is connected to, and unpairing. A line above the list offers notifications until it is answered.
- A phone can keep its notifications from saying which session they are about. Those already dealt with are taken away.
- Paired phones are listed by their model where the browser tells it, can be renamed, and show which are connected.
- An Antigravity chat can be copied into a new tab with `/fork` or **Fork conversation** in the session's menu.
- Grok Build and Antigravity chats say when `/compact` is done, and how much of the context is used after `/context`.

### Changed
- Updating to this version restarts the background process that keeps terminals running: agent sessions resume from their conversations, but anything else running in a plain terminal ends.
- A permission mode picked in a running session is remembered for that folder and agent, and offered for the next new session there. Plan mode is not.
- On the Latest channel, Oyakata looks for a new version every hour. On both channels it also looks after the computer wakes, and sooner again after a check that failed.
- The phone's page offers only what the version on the computer can do, and says when that version is older.

### Fixed
- On Windows, a large picture or a video opened over the app could not be closed with its button, which was under the window's own buttons.
- A turn that started by itself when work left running by another agent's request ended was listed in "Your turn" and notified.
- On the Latest channel, a check made while a new version was still being built failed. The newest version that is ready is now found, and the settings say which one is being prepared.
- Typing in the message box, and conversations that grow, took more of the processor since 0.1.8.
- A long branch name at the lower left of a pane was cut off in the middle of a letter. It now ends with an ellipsis.
- Through a relay, a phone could stay blank after the page had been replaced, as it remembered that a file was not there.

## [0.1.9] - 2026-12-16

### Added
- The phone's message box offers commands and skills at `/` and files at `@`, as the computer's does.
- The phone's page can be kept on the home screen as an app, and offers it.

### Changed
- The settings are larger in a large window, and every row has the same shape: the name and what it does on the left, the control on the right.
- **Settings** is at the foot of the sidebar instead of in the top bar. The menu and Ctrl+, open it as before.

### Fixed
- Opening a long conversation on the phone sent all of it and flickered for seconds. The phone now gets its latest part and shows it at once; scrolling up brings the part before.
- On Windows, closing a terminal could end an unrelated program that had been given the process number of the shell that ran in it.
- A command the agent does not have, such as `/rewind` in a Grok Build or Antigravity chat, was sent to the model as plain text. It now stays in the box, and a line above says the agent has no such command.

## [0.1.8] - 2026-12-16

### Added
- Photos from the phone: up to four in a message, taken or chosen on the phone and made smaller there, for Claude Code and Codex.
- The phone shows what a session changed in its folder: the files, and the diff of the one you open. It is for reading only.
- **Undo** beside "Context cleared" in a Claude Code chat goes back to the conversation from before `/clear`, until the next message.
- `oyakata terminal read` prints the latest lines of a session's terminal, so an agent can read the one next to it.
- A Grok Build chat can start in Plan mode, and switch between Plan and asking while it works.

### Changed
- The message box grows to half the height of its pane.
- In the chat that takes over a task, the message that handed it over is shown as a card.
- Ctrl+Z (Cmd+Z) takes back the last mark on an image. The marks on a web page have the same red as those on an image.
- The Japanese screens name the app Oyakata.
- The usage of Antigravity is asked in a chat that is open and at rest, when there is one, instead of starting its CLI for it.

### Fixed
- The phone's page notices a lost connection, such as after the computer slept or the network changed, and connects again by itself. Meanwhile it shows what it had and says why nothing new comes. A message that did not reach the computer goes back to the message box.

## [0.1.7] - 2026-12-16

### Added
- The usage bar shows the limits of each account added in Settings → Agents, beside the agent's usual one. An account that is not signed in says so.
- A tool call that Claude Code's auto mode did not let run says **Blocked by auto mode** with the reason, instead of showing as failed.

### Changed
- The update channel setting says what each choice gives, and marks **Stable** as recommended.
- The search box of the new tab menu says what it finds: sessions, tabs, files and URLs.

### Fixed
- With Claude Code's buddy (`/buddy`) beside its input box in a wide terminal, a message from another session was held and never went in, and the permission mode was not read.
- In a folded run of tool calls with a failure, the marks of the finished calls were red too.

### Security
- `semver` is updated to 7.8.6 (GHSA-rfgr-cjwv-66j6).

## [0.1.6] - 2026-12-16

### Added
- More than one account of the same agent, for Claude Code and Codex: add an account in Settings → Agents with a name and a folder of its own, and choose it on the New session page. The agent's CLI does its own sign-in and keeps it in that folder; Oyakata never reads, copies or swaps a sign-in. The usage bar, scheduled tasks and sessions started from the phone use the usual account.

### Fixed
- A background command that Claude Code had stopped, or that was refused a start, still counted as running, and its session stayed on **Working in background**.
- A stop that was refused no longer counts the command as stopped.

## [0.1.5] - 2026-12-16

### Added
- An image in a chat can be dragged onto a message box, in the same session or another. It is attached as the path of its file, marked **Path**, so the picture does not take up the conversation twice.
- The chips at the lower left of a pane can start a new session in the same folder, or pick another branch and ask the agent to switch to it.

### Changed
- Two or more finished subagents of a session take one line in the sidebar, **2 done**. Click it to open them.
- A message already handed to the agent reads **Waiting to be read**, and **Queued** is kept for messages Oyakata still holds, which you can edit, move or cancel.
- **Your turn** leaves out turns another agent asked for, on the computer and on the phone. A question or an approval is still listed, whoever asked.

### Fixed
- In a Claude Code session that is chat-only, an image that could not be read was left out without a word when another kind of file was attached before it.

## [0.1.4] - 2026-12-16

The first release of Oyakata, a desktop app to arrange your coding agents by job. Windows first, with an experimental Linux build; macOS is planned.

### Added

**Sessions and agents**
- Run Claude Code, Codex, Grok Build and Antigravity sessions, or a plain shell, each as a tab marked with its agent. Other well-known agent CLIs found on the computer are offered too, and each agent can be given environment variables in Settings.
- **New session** opens a page in a pane to choose the agent and the folder, optionally type a first message with images or files attached, and start it as a chat or in the terminal. The page shows whether each agent is installed and signed in, and says what to do next when it is not.
- Start a session in a new git worktree of its repository (on a new branch, a branch that is there, or the branch of a pull request), or in a worktree that already exists. A worktree made for a session is removed with it, after asking about changes not yet committed. A project can have a setup command that runs in each new worktree.
- A session whose folder is gone (moved, renamed, on a drive that is not connected) does not start somewhere else: it starts by itself when the folder is back, or you point it at the folder's new place and its conversation goes on.
- Choose the model, effort and permission mode per session, and change them later from the chips at the bottom right of the pane. The chips name what the agent will actually run with, and follow changes made inside the agent.
- Resume: Claude Code and Codex sessions pick their conversation up again after a restart, and one cut short mid-turn is asked to carry on.
- Hand off a Claude Code or Codex conversation to another vendor's agent in the same folder. It opens in an empty pane, or in a new tab next to the first, titled `<title> → <agent>`, and gets the conversation so far as its first message.
- Agents can use the `oyakata` command from any session's terminal to work with the other sessions: list them, message them, read what they answered, be told when one finishes, start a new one beside their own, say what they are doing, or ask another vendor's agent a question. It never lets a session do more than it may already do.

**Status at a glance**
- Each session shows whether it is working, needs your approval or is waiting for you, in words as well as color, on its tab, in its message box and per workbench.
- When an agent finishes or waits for you while you look elsewhere, you get a system notification, the session turns bold as unread, and the taskbar button counts the unread ones.
- A bar along the bottom shows how much of each subscription limit has been used and when it resets, where the vendor provides a way to read it. It can keep the computer awake while agents work (off by default).
- Subagents an agent runs are listed under its session while they work.

**Chat view**
- Run Claude Code and Codex sessions as a chat or in a terminal, and continue either in the other. The chat has Markdown tables, images and Mermaid diagrams. Grok Build and Antigravity sessions can be started as a chat too, one with no terminal.
- Answer permission prompts, questions and plan approvals in the chat.
- Attach images and files, pick commands, skills and files with `/` and `@`, send a queued message right away, quote part of a reply, and open a file path or image from a reply in the app.
- A run of tool calls folds into one row, a finished turn keeps just its answer, the agent's to-do list sits above the message box, and the files a turn changed are listed with line counts and diffs you can step through.

**Workbench**
- Split the window freely (drag borders, drop sessions on pane edges), make the panes the same size at once, and switch between workbenches without stopping anything.
- Sessions run in a separate host process, so an update can be installed while they keep going.
- Closing the window leaves the app running in the notification area; **Quit completely** ends it. Quitting while an agent works asks first.
- A jump palette (Ctrl+J) goes to any session, those waiting for you first, and keyboard shortcuts cover the common actions (Ctrl+/ lists them).
- Pin sessions to the top of the list, rename them from their tab, and archive them (stopped and put away, conversation kept). Sessions with no exchange for a week are kept behind **Show more**.
- Open a workbench in a window of its own, or put one you are done with for a while to sleep, which stops its sessions and keeps their conversations.

**Files, editor and browser**
- A right sidebar has the files of the pane's folder, its changes, and past Claude Code and Codex conversations to search and resume.
- Files open as tabs in an editor, with a preview for Markdown, HTML, tables and notebooks, and PDFs open in the app. Ctrl+P finds a file and Ctrl+Shift+F finds text in the project's files.
- A web page can be a tab beside your sessions. Parts of a page can be picked, noted and sent to an agent.

**Scheduled tasks and the phone**
- **Scheduled** starts an agent at set times, with a prompt, in a folder, while the app runs. A short check command can skip a run when there is nothing to do.
- With **Settings → Phone** turned on, a paired phone shows your sessions in its browser, to read a chat, send a message and answer prompts. It is reached through Tailscale, in your own tailnet only.

**Git and GitHub**
- A pane shows the branch its folder has checked out. A pane working in a worktree shows its changes as `+N −M` in its header, and opens a Changes panel beside it with what is not committed and what the branch has committed since the main line, each file's diff in place.
- A session on a branch with a GitHub pull request shows its number in the color of its state. Its menu opens the pull request or changes its open or closed state after confirmation, and lists the repository's issues. These actions use the GitHub CLI.
- Stage, unstage or discard changes, commit, push and open a pull request from the Changes panel. A merge conflict is shown there and can be handed to the agent to resolve, and notes written on the lines of a diff are sent to an agent together, as one message.
- Beside a session's open pull request, a mark says how its checks went, and **Fix failing checks** puts what failed in the session's message box for you to read and send.

**Terminal**
- Search the output with Ctrl+F, and Ctrl+click a web address or a file name (a file that could run is only shown in its folder).

**Settings, language and updates**
- A grouped, searchable settings screen: light or dark theme and accent color, fonts and terminal colors (themes can be imported), notifications, and defaults for new sessions. English and Japanese, following the system by default.
- **Help → Save diagnostic bundle…** collects what is useful for a problem report.
- Installs on Windows for your user only, with no administrator rights, or runs as an AppImage on Linux (experimental), and updates itself: new versions download in the background, and nothing restarts until you choose to.
- Opening, closing and resizing keep the window where you left it.

### Security and privacy
- Agents are run as the vendor's own, unmodified CLIs, signed in the way the vendor provides. Oyakata never handles their sign-in and never edits their user-wide settings; hooks and status lines go only to the sessions it starts.
- The git commands the app runs to look at a repository do not run commands that repository's settings name (such as a file system monitor or a diff converter).
- Usage counts can be turned off in Settings, and are limited to documented, allowlisted daily totals with a random installation ID (see `docs/telemetry.md`).

### Known limitations
- The Windows installer is not code-signed yet, so SmartScreen asks the first time.
- In a terminal, status for Antigravity and other agent CLIs without a way to report it is estimated from their output.
- On Linux, some setups run the app without the Chromium sandbox, without saying so (see `docs/install-and-update.md`), and closing the window quits Oyakata and stops its agents.
