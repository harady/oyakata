# Using the chat

In Oyakata, a Claude Code or Codex session starts as a **chat** or in a **terminal**. One started in a terminal can be shown as a chat or as its terminal, both views of the same running agent; one started as a chat continues in a terminal in a new tab. Grok Build, Antigravity, OpenCode and GitHub Copilot CLI sessions start as one or the other. This page covers the chat. For which agents have a chat, see [Supported agents](agents.md); for the keys, see [Keyboard shortcuts](keyboard-shortcuts.md). On macOS, use Cmd where this page says Ctrl.

## Send a message

Type in the box at the bottom and press **Enter**. **Shift+Enter** starts a new line. With **Settings → General → Send messages with** turned on, **Ctrl+Enter** (**Cmd+Enter** on a Mac) sends instead, and Enter starts a new line. **Esc** stops the agent's current step.

- In an empty box with no attachments or queued messages, the **Up arrow** recalls your previous message; press it again to go further back, and **Down** to come forward.
- When the box suggests a next prompt (shown in grey), **Tab** or the **Right arrow** accepts it.
- Type `/` to list the agent's commands and skills, and `@` to mention a file in the session's folder (in Claude Code, a folder too). Arrows move, **Enter** or **Tab** picks, **Esc** closes the list. In a Claude chat with no terminal, the list also has the skills Claude Code says it takes: its bundled ones, and those of its plugins and MCP servers. A skill or command you have just written is there the next time you type `/`. In a Codex chat it has the skills Codex lists for the folder: the project's, your own, its bundled ones and those of plugins. A pick writes `$` and the name, as Codex runs them, and typing `$` lists the skills alone.
- The **＋** menu in the box attaches files or photos and opens either list. In a running Claude Code or Codex session it also adds a working folder (for Claude Code in a terminal, while the box is empty), as it does for another agent that says it takes more folders. [Features](features.md#while-the-agent-works) says when the agent gets it.
- To have the agent plan first, type `/plan` and your request, in a Claude Code, Codex, Antigravity or Grok Build chat with no terminal on this computer. The request goes once the agent is in plan mode; if the switch fails, it stays in the box. When Claude Code shows its plan, approve it with edits accepted automatically, approve it and be asked about each edit, or keep planning. If the chat was in **Auto** or **Bypass permissions** before planning, the first choice goes back to that mode, unless the settings no longer allow it.
- To ask in a **side chat**, which does not enter the main conversation, type `/btw` and the question (in Codex, `/side` also works). A copy of the conversation answers, and goes on answering: ask a follow-up, and it knows what was said in the side chat before.
  - For Codex, and for Claude Code in a session started as a chat, the copy is temporary. Antigravity answers in plan mode and keeps the copy in its conversation history. For a session on [another machine](another-machine.md), the copy is made and answers there.
  - In these chats, **Ctrl+;** (**Cmd+;** on a Mac) opens the side chat in the **Side chat** tab at the right (over the message box when the window is too narrow for that), and **Ask in side chat** beside text selected in a reply opens it with that text quoted.
  - For Claude Code running in a terminal, use `/btw` to get the answer on its own screen.
  - Each answer can be copied, and **Put in the message box** adds the question and its answer to the box to read over and send. With an agent that has no side chat, the shortcut says so.
  - The side chat knows the conversation as it was when it started; **Start over** begins again from the conversation as it is now. What was said stays until the app closes, while you close the tab or look at other sessions.
  - A copy not asked anything for 10 minutes is ended to free its memory, and the next question goes to a new one that is told what was said.
- In a Claude chat with no terminal, `/mcp` opens a panel above the box that shows how each of its MCP servers stands (connected, sign-in needed, failed, off) and turns one off or on, connects it again, or signs in to it (through Claude Code's own `claude mcp login`, for the account the chat runs with, after which the chat connects it again). Adding and removing servers is in Settings → Agents → Project tools. Where Claude Code runs in a terminal, `/mcp` opens its own screen.
- When what you typed or pasted looks like an API key, a line above the box says so, showing only how the key begins, and **Remove** takes it out. Nothing stops you from sending it. It knows the keys of Anthropic, OpenAI, OpenRouter, GitHub, Google, AWS (access key IDs), Stripe (live keys), npm and Slack by their form; it does not notice passwords or other keys. Examples such as `sk-xxxx…` and variables a web page shows to everyone (`VITE_…`, `NEXT_PUBLIC_…`) are passed over.
- Hover over a message you sent to see how long ago it was; point at that for the exact date and time.
- The marks at the right of a chat stand for the messages you sent. Rest the pointer on them and the message it points at shows beside it, with the start of its answer and the messages around it; move along the marks (in a long conversation a mark stands for one of several messages), or turn the wheel to step one message at a time, and press to go back to it, however far. **Find in your messages** lists them all, to filter by words (also words a message quotes). From the keyboard, Enter on the marks opens that list. A message that quotes is listed by your own words after the quote, and an answer given in **Your turn** by the answer. The marks are not shown while the chat is narrow.

## Save a conversation

In a Claude Code or Codex chat on the desktop, wait for the current turn to finish, then choose `/export` from the `/` list. Once Oyakata has read the whole conversation, choose where to save the Markdown file. If a part cannot be read, the save dialog stays closed.

The file includes messages, the senders of messages from other sessions, commands and tool names. When a tool asks a question, the file includes the question and your answer. Images, hidden instructions and other tool output are left out. Check the messages and commands for private details before sharing the file.

## Send while the agent is working

You do not have to wait for a turn to finish. What happens to a message sent in the middle of a turn depends on the agent (see the table below). For Claude Code:

- By default, **Enter** sends your message into the running turn. Claude Code or Codex reads it after its current step. Until then it shows above the box as **Waiting to be read**; hover over that to see when it is read. Press **Ctrl+Enter** to queue a message for the next turn. Queued messages show as **Queued**, keep their attachments and reach the agent in the order you sent them. If a turn fails, the queue pauses. Select **Resume** to start sending again.
- Queued messages are kept when Oyakata restarts to update, quits or has its window closed. If the session ran on meanwhile, they go when its turn ends. If it was stopped, or you archived the session and brought it back, the queue is paused: select **Resume** to send them, or they go after the next turn. If a file attached to one is gone meanwhile, the queue is paused and names it: **Resume** sends the messages without it.
- The first message of a new session, waiting for its agent to be ready (for you to trust the folder, say), is kept the same way. If its agent ran on, it goes once the agent is ready. If the agent was stopped, the message is back in the box for you to send.
- Select **Edit** to change a queued message where it waits, and **↑** or **↓** to move it. If you go to another tab before you select **Save**, the message leaves the queue, and what you wrote is in the box when you come back.
- Select **×** to cancel a queued message before it is sent. Its text and files go back into the box, in front of anything you have typed, so you can change it and send it again. **Up** on the first line of the box does the same with the last queued message. **Copy message** puts a message's text on the clipboard.
- Select **Steer** (or press **Ctrl+Shift+Enter**) to hand queued messages to Claude Code or Codex without stopping it. It reads them after its current step. To stop the step yourself, press **Esc** or select **■**. For an agent that takes one turn at a time, such as Grok Build or Antigravity, the queued action is **Interrupt & send**. It stops the current step and sends the queued messages.
- Hover over the message box to see what **Enter** and **Ctrl+Enter** do with a draft while the agent works. With **Send messages with** turned on, the two shortcuts are **Ctrl+Enter** and **Ctrl+Alt+Enter**. The actions follow your **Settings → Agents** choice and the agent's capabilities. On Mac, use **Cmd** in place of **Ctrl** and **Option** in place of **Alt**.
- A message the conversation never shows is marked **Not delivered?**. Select **Put back in the box** to return the text to your draft, then send it again when ready. Select **×** to drop it. If Oyakata closed before the agent read it, the session is marked unread as Oyakata opens again, even if its tab was closed. Oyakata does not send it again by itself.
- This also works on the computer for a message sent from a phone while Claude Code or Codex was working. For a message from another session, only the sending session gets a notice, with the time and destination. Oyakata checks the local conversation after a restart if the receiving agent stopped and its record is available.

![A queued message above the box, with actions to copy, cancel or send it](images/chat-queued.png)

## Pictures and videos in a reply

- When an agent writes a picture it made into its reply (`![description](chart.png)`), the reply shows the picture where it is written. Press it to see it larger. Only pictures in the session's folder on this computer are shown, and each is read once it comes on screen; for any other, the reply keeps its description, with the path of a file on this computer.
- When an agent writes a video it made into its reply as an image (`![description](clip.mp4)`, with the path of a file on this computer, in the session's folder or a full path), the reply shows the video where it is written: its first frame and the player's controls. It never starts by itself, and the file is read only once it is on screen. Right-click it for its path and folder. Only files on this computer play; a file that is missing or cannot be played says so. Links to a video still open it over the app, as before.
- Pause a video and choose **Annotate** under it (or in the player that opens over the app) to mark that frame: the frame opens in the same marking view as a picture, and **Add to message** puts the marked frame in the box with your notes, the video's file and the time in it (such as 0:03.2). The video itself is not sent. Add as many frames as you like.

## Attach files and images

- Drop files or images anywhere on the chat, or paste them into the box. Choose **＋ › Add files or photos…** to pick them from a dialog.
- Drop or paste a folder to tell the agent where it is. Only its location goes in the message, not what is in it, and it gives the agent no new permission: whether it may read a folder outside its own is asked or refused as usual. To let a session work in one more folder, choose **＋ › Add working folder…** instead.
- An image dragged from a chat goes as the path of its file, and the message you sent shows the picture above your words. Point at it to see the path; **Copy message** copies the message with the path, as it was sent. The same goes for any message that begins with the full path of a PNG, JPEG, GIF or WebP file on a line of its own. It is shown when the file is on this computer, in the folder of a session, your home folder, the temporary folder or where Oyakata and the agents keep their images, up to 8 MB; otherwise the message keeps the path. On the phone it is the path.
- Attached files wait in the box with your draft until you send. They are kept if you switch to another session and back.
- Press an attached file to look at it before you send: a picture opens over the app, and a text file in the session's folder opens in an editor tab. Other files open as a file the chat names does. On the New session page, only pictures open.
- Pasting 32 KB or more of text attaches it as a file (`pasted.txt`) instead of filling the box. Press **Ctrl+Shift+V** to paste it as ordinary text instead.
- What will not reach the agent as it is says so as you attach it, before you send. In a Claude Code chat with no terminal, or with Grok Build, Antigravity or OpenCode, a picture over 10 MB goes as its file path, for the agent to open, not as the picture: its chip is outlined and a line under the box names it. A pasted file over 20 MB is not attached, and the box says so: save it as a file and attach that. In a terminal, and with Codex, a large picture is sent as it is, and the agent resizes it.

![A pasted file attached above the text in the box](images/chat-attachment.png)

## Reply to part of an answer

Select text in the agent's reply and choose **Add to chat**. The selection is quoted in the box, so you can answer that part. Only the agent's replies can be selected this way, not tool calls or your own messages. To go on from a message you sent, choose **Reply** under it: a line above the box names it (× takes it off), and the next message goes with an excerpt of up to 500 characters quoted. A command (`/` or `!`) goes as typed, and the reply waits for the message after it. Text selected in a terminal can be quoted too (the same button beside the selection): it goes to the chat last used in the workbench, as plain quoted text, and nothing is offered where the workbench has no chat. A quote is cut at 20,000 characters.

In a Claude chat with no terminal, a command or subagent that has run for two seconds shows **Run in background** at the end of its row. The turn then goes on without waiting for it.

In a Claude Code or Codex chat with no terminal, on this computer, open the row of a command while it runs to see what it has written so far. More comes every two seconds, and scrolling up in it keeps your place. Once the command ends, its result takes the place of this. A closed row reads nothing.

Code blocks have a **Copy code** button. Replies and your own messages have a **Copy message** button.

## Choose the model, effort and permission mode

These sit at the bottom right of the pane, under the box. Select one to open its menu. **Alt+M**, **Ctrl+Shift+E** and **Ctrl+Shift+M** open the model, effort and permission menus from the keyboard. What is offered comes from the agent itself.

A card that asks for permission says what it is for: the host and the agent's reason when only a connection is asked for, a command that is to run outside the sandbox, the folder a command runs in when it is not the session's, its timeout and that it runs in the background when Claude Code asks for these, a plan to go ahead with, and changes as lines taken out and put in. Where an agent offers only lasting permissions, **Yes** is named after the first of them.

When a card in the chat asks for permission, **Enter** in the empty message box answers **Yes**, for this one time. **Yes** shows ↵ while it does: once the card has been in view for half a second, with nothing written or attached and no menu open. Scroll a long command, or a long reason for it, to its end first. A letter that cannot be seen shows on the card as its code, such as `<U+200B>`. This is for requests that the card holds whole: a command, a file to read, write or edit, a web page or a search, a tool of an MCP server that Claude Code asks to use, and a single action of an agent connected over ACP. All others are answered with the card's buttons, among them requests with such a code, wider permissions, plans, lists of requests, changes to several files, and file changes and MCP tools that Codex asks for in a chat with no terminal; and where **Ctrl+Enter** sends your messages, Enter in the box starts a new line as usual.

For Codex, **Workspace** and **Read only** ask you, even if your own Codex settings have Codex review requests itself. To use your own Codex settings, open the permissions menu and choose **Default**. If a mode appears in parentheses after **Default**, that mode is set in Oyakata.

With **Default**, a new Codex chat in a folder you trust starts in **Workspace**: Codex edits and runs commands in the folder, and asks you for anything beyond it. Where your own Codex settings or the folder's name a permission (`sandbox_mode`, `approval_policy`, `approvals_reviewer`, `default_permissions` or `profile`), or say that the folder or the repository it is a worktree of is not trusted, that counts instead. Chats you began earlier and scheduled tasks keep what they had. On Windows, Codex writes in the folder once [its own sandbox is set up](#set-up-codexs-sandbox-on-windows); until then the chip says **Read only**.

In a project that Claude Code itself trusts, a command on the project's list of allowed ones (`permissions.allow` in `.claude/settings.json`) runs without asking in every permission mode, as it does in Claude Code's terminal.

A Codex chat takes a model, effort, speed or permission mode chosen while it works with its next turn. The chip keeps naming what runs now, with **Next turn:** and the choice beside it. To use it at once, stop the turn.

### Set up Codex's sandbox on Windows

On Windows, Codex needs its sandbox set up once before it writes in a folder without asking each time. While it is not, a line above the message box of a **Workspace** chat says so. **Set up** has Codex do it: it adds Windows users, a group and firewall rules of its own to the computer, and Windows asks for an administrator's approval. It applies to Codex in every folder, also outside Oyakata.

Once it is set up, the open chats that waited for it go on as a workspace, each when its turn, its questions and its queued messages are done. If it could not be set up, **Try again**, or choose **Use without administrator**: that needs no approval and adds none of these, but carries greater risk if Codex meets a prompt injection. Codex's own [guide to its Windows sandbox](https://learn.chatgpt.com/docs/windows/windows-sandbox) compares the two.

To leave it as it is, close the line. It comes back when you choose **Workspace** in the permissions menu. For a chat on another machine or in WSL, and on a phone, the line does not show.

## A folder's settings in a Codex chat

A folder can have settings for Codex in `.codex/config.toml`, such as MCP servers. A chat uses them once you have said that you trust the folder, or the repository of a worktree. The permission shown on the chip stays the one chosen for the chat, or the one of your own Codex settings where none is chosen: a setting of the folder that would widen it, such as a live web search, is not used, and a line in the chat names it. Neither is one that would send the conversation elsewhere, change a server of your own, or that Oyakata does not know; where such a setting has no value of yours to go back to, the chat uses none of the folder's settings. This is so with `set` under `[shell_environment_policy]`, for example.

Commands the folder's rules (`.codex/rules`) allow run without asking and outside the sandbox, as the question about trust says. A chat you start in **Read only** in a folder with such rules uses none of the folder's settings, and says so. Where the commands of the chat's workspace can reach the network, the chip says **network on**.

## Hooks in a Codex chat

Codex does not run a hook until you have trusted it, and again after each change to it. While one waits, a line above the message box says so: a hook meant to refuse a command does not refuse it yet. **Review hooks** shows what each one runs and where it is set, and **Trust** has Codex save your answer in its own settings, as `/hooks` in its terminal does.

A hook added or changed while the chat was open runs in chats started after you trust it; the line then says so. **×** hides the line until a hook is added or changed.

## Move between chat and terminal

For a Claude Code or Codex session started in a terminal, right-click its tab and pick **Chat** or **Terminal** under **Show as**, or press **Ctrl+Shift+F11**. Where its chat asks you to approve something, **Show terminal** opens the same prompt in the terminal.

A session started as a chat has no terminal of its own. For agents that support copying, once the conversation has an ID, right-click the tab and choose **Continue in terminal** to open a new terminal tab with a copy of the conversation. The chat stays open. For GitHub Copilot CLI, start a separate terminal session. For a Claude Code or Codex terminal session, **Continue in chat** stops the terminal and continues the conversation as a chat.

## Move a chat to a worktree

To keep a Claude Code or Codex chat's work apart after it has begun, right-click its tab or its row in the sidebar and choose **Change working location…**. You can move it to a new worktree, to one that is there already, and from a worktree back to the repository's own folder. The same conversation goes on there.

- For a **New worktree**, choose what happens to changes you have not committed: copy them there, staged ones still staged, or move only the conversation. Either way they also stay in the folder the chat leaves, so you can compare the two before you discard them.
- What is copied is listed first. Files Git ignores, such as `.env`, are not, unless the repository's `.worktreeinclude` names them. The project's [setup command](settings.md#setup-command-for-new-worktrees) runs in the new worktree, as for any other.
- If the move fails, the chat goes on where it was, and the folder it was in is unchanged. The new worktree is removed again, unless something was written in it meanwhile; then you are told where it is.
- Changes cannot be copied in the middle of a merge or rebase, nor changes in a submodule or in files kept with Git LFS. The conversation can still go without them.
- For a worktree that is there already, nothing is copied between the folders. Both must be on the same commit, with no uncommitted changes.
- Wait until the agent has finished, background work included.
- A worktree that was made for the chat stays when the chat moves out of it.
- What the chat watches with `oyakata session watch`, and what watches it, goes on after the move.
- Claude Code's rewind leaves files from before the move as they are. The chat tells you when it does.

## Move a chat to another project

When a Claude Code or Codex chat was started in the wrong project, the same menu item moves it: right-click its tab or its row, choose **Change working location…**, and pick the project under **Other projects**, or **Other folder…** for a folder not in the list.

- The same conversation goes on in the folder you picked, with that folder's instructions.
- Files stay where they are, and so do changes you have not committed. A worktree made for the chat stays too.
- If you have not said that you trust the folder, you are asked first. Nothing moves until you answer.
- Wait until the agent has finished, background work included.
- The permission mode stays the same.
- To go back, move the chat again and pick the folder it was in.

To go on on another computer, see [Move a chat to another machine](another-machine.md#move-a-chat-to-another-machine).

A bot's conversations, a chat you began on another machine and a session shown in a terminal cannot be moved. A chat you moved to another machine can [come back](another-machine.md#move-it-back-to-this-computer).

## A mistake in Claude Code's settings

While a `settings.json` or `settings.local.json` has a mistake in it, none of its settings have effect, hooks and permissions included. A Claude chat with no terminal then shows a line above the message box that names the file and says what is wrong, in Claude Code's own words. Fix the file and the line goes within a few seconds, or for a chat on another machine after its next turn. **×** hides it until the file is right and has a mistake again.

## Have Codex review your changes

In a Codex chat on this computer, open the **Changes** panel and choose **Review with Codex**. Under **Review scope**, choose what it looks at: the changes not committed yet, the difference from a branch, one of the latest 50 commits, or **Write instructions** to say it in your own words. **Start review** gives the result in the same chat.

## Resolve a merge conflict

When a merge or a rebase stops at a conflict, the **Changes** panel marks the files. Choose **Ask agent to resolve conflicts** to leave it to the agent, or resolve them yourself:

1. Choose **Compare and resolve** beside the file. It opens in the editor at the first conflict, with both sides colored and named by their branches.
2. At each conflict, choose **Use current**, **Use incoming** or **Use both**, or edit the text. Each choice can be undone.
3. When none is left, choose **Mark as resolved**, which stages the file.
4. When all files are done, choose **Continue merge** or **Continue rebase** in Changes.

In a rebase, "current" is the branch your commits are put on, and "incoming" is your own. A file deleted on one side has no such choices yet.

## What differs between agents

| | Claude Code | Codex | Grok Build, Antigravity, OpenCode, GitHub Copilot CLI |
| --- | --- | --- | --- |
| Chat and terminal | Starts as either; see above | Starts as either; see above | A session starts as one or the other (see [Supported agents](agents.md)) |
| A message sent mid-turn (default settings) | Added to the running turn after the current step; **Ctrl+Enter** queues the message with its attachments | Added to the running turn after the current step; **Ctrl+Enter** queues it for the next turn | Queued until the turn ends; **Interrupt & send** stops the current step and sends it |
| Stop | **Esc** | **Esc** | **Esc** |

When something looks different from this page, check the level of the agent in [Supported agents](agents.md). Terminal-only agents have no chat.
