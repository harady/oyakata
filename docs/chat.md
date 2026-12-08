# Using the chat

A Claude Code or Codex session can be shown as a **chat** or as its **terminal**. Both are views of the same running agent, so you can move between them at any time without losing anything. Grok Build and Antigravity sessions start as one or the other. This page covers the chat. For which agents have a chat, see [Supported agents](agents.md); for every key, see [Keyboard shortcuts](keyboard-shortcuts.md).

## Send a message

Type in the box at the bottom and press **Enter**. **Shift+Enter** starts a new line. **Esc** stops the agent's current step.

- An empty box recalls your previous message with the **Up arrow**.
- When the box suggests a next prompt (shown in grey), **Tab** or the **Right arrow** accepts it.
- Type `/` to list the agent's commands and skills, and `@` to mention a file in the session's folder. Arrows move, **Enter** or **Tab** picks, **Esc** closes the list. In a Claude chat with no terminal, the list also has the skills Claude Code says it takes when it starts: its bundled ones, and those of its plugins and MCP servers.
- The **＋** menu in the box attaches files or photos, opens either list, and asks a side question that does not enter the main conversation.
- Hover over a message to see the exact date and time it was sent.

## Send while the agent is working

You do not have to wait for a turn to finish. What happens to a message sent in the middle of a turn depends on the agent (see the table below). For Claude Code:

- The message appears in a list above the box as **Queued**, and the agent reads it after its current step.
- Select **×** to cancel a queued message before it is sent. Its text goes back into the box, in front of anything you have typed, so you can change it and send it again. **Up** on the first line of the box does the same with the last queued message. **Copy** puts a message's text on the clipboard.
- Select **Send now** (or press **Ctrl+Shift+Enter**) to stop the current step so the agent reads the queued messages right away. **Ctrl+Enter** sends the message in the box and does the same.
- A message the conversation never shows is marked **Not delivered?**. Select **Put back in the box** to send it again, or **×** to drop it.

![A queued message above the box, with copy, cancel and Send now buttons](images/chat-queued.png)

## Attach files and images

- Drop files or images anywhere on the chat, or paste them into the box. Choose **＋ › Add files or photos…** to pick them from a dialog.
- Attached files wait in the box with your draft until you send. They are kept if you switch to another session and back.
- Pasting 32 KB or more of text attaches it as a file (`pasted.txt`) instead of filling the box. Press **Ctrl+Shift+V** to paste it as ordinary text instead.

![A pasted file attached above the text in the box](images/chat-attachment.png)

## Reply to part of an answer

Select text in the agent's reply and choose **Add to chat** (or press **Alt+K**). The selection is quoted in the box, so you can answer that part. Only the agent's replies can be quoted, not tool calls or your own messages.

Code blocks have a **Copy code** button. The text of a message you sent has a **Copy** button as well.

## Choose the model, effort and permission mode

These sit at the bottom right of the box. Select one to open its menu. **Alt+M**, **Ctrl+Shift+E** and **Ctrl+Shift+M** open the model, effort and permission menus from the keyboard. What is offered comes from the agent itself.

## Move between chat and terminal

Open the session's tab menu and pick **Chat** or **Terminal** under **Show as**, or press **Ctrl+Shift+F11**. Where the chat asks you to approve something, **Show terminal** opens the same prompt in the terminal.

## What differs between agents

| | Claude Code | Codex | Grok Build, Antigravity |
| --- | --- | --- | --- |
| Chat and terminal views | Both | Both | A session starts as one or the other (see [Supported agents](agents.md)) |
| A message sent mid-turn | Queued in the app, with **×** and **Send now** | Sent to the running turn; **Queue** holds it for the next turn | Follows the agent's own handling |
| Stop | **Esc** | **Esc** | **Esc** |

When something looks different from this page, check the level of the agent in [Supported agents](agents.md). Terminal-only agents have no chat.
