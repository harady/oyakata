# Searching past conversations

**History** lists the conversations you have had with Claude Code, Codex, Grok Build and Antigravity, and searches inside what was said, not only the titles. Those of [OpenCode and Kimi Code](#opencode-and-kimi-code) are listed too, with less to do on them.

![The History tab with a search for "onboarding" and the match with the words around it](images/history-search.png)

1. Choose **History** in the right sidebar. If the sidebar is hidden, press **Ctrl+Shift+L** (**Cmd+Shift+L** on macOS) to open it.
2. Type in **Search conversations**. Each result shows the conversation's title (or the name you gave its session; both are found), its folder and branch, the account it was had with when that is not the default one, and the words around the match.
3. Above the results, choose **Workbench**, **Project** or **All** to widen or narrow where it looks. When nothing is found, **Search all** under the list looks in all of them once, leaving your choice as it was.
4. Click a title to see its details, then choose **Resume**. For a conversation marked **In the app**, choose **Show** to go to its session. One marked **Archived** is held by an archived session: **Resume** brings that session back. You can also double-click the title to open it directly.

For a local Claude Code or Codex conversation, select the underlined excerpt to open **Find in chat** at that message. If the transcript moved or the message is no longer there, the search opens with your words at the latest messages. Use the arrows to step through any matches.

The search looks in the newest 5,000 conversations, however few are listed, and says when it stopped before it had read all of their text.

An agent can search them too, with [`oyakata search`](cli.md#oyakata-search-words-options).

A Claude Code or Codex conversation that no session holds can also be removed from here: Claude Code conversations go to the Trash, Codex conversations are deleted permanently. Those of other agents cannot be removed here.

## OpenCode and Kimi Code

Their conversations are listed once you have started a session of that agent in Oyakata. They can be resumed and found by their title, but not searched by what was said, previewed or removed. Which ones each agent lists is in [Supported agents](agents.md#the-agents). The conversations of other agents are not listed.

## Conversations on another machine

When you remove a session in a folder in WSL or on another machine, its conversation stays there, and **History** goes on listing it with the machine's name. While that machine is connected, **History** also lists the conversations you had there without Oyakata, such as those of Claude Code in a WSL terminal.

- Resuming it connects to that machine. Showing the list or searching connects to nothing, so these conversations are found by title and folder, not by what was said.
- When the agent has no record of it there any more, the session says so as it is resumed.
- Right-click it and choose **Remove from history** to take it off the list. Its record on that machine stays, so this is offered only for one that the connected machine does not list itself.
- The newest 200 of each machine are listed. The machine reads its own records for the list and sends only their titles, folders, branches and times.
- Conversations had there without Oyakata show once the machine is connected: start or open a session there, then press **↻**. They stay on the list until you quit Oyakata. The phone and `oyakata search` do not list them.

## Conversations started in other apps

Conversations started in a terminal are listed too, and so are those of other programs that run the same agents, when they are kept on this computer. Conversations that are only on the web are not.

Go on with a conversation in one place at a time:

- **Claude Code** lets two programs write to one conversation, and [messages from one of them can then go missing](https://code.claude.com/docs/en/sessions#branch-a-session). When Oyakata finds that another program has it open, it asks first. **Continue in a copy** keeps both: the copy has everything said so far, and the original stays as it is.
- **Codex** lets only one program write to a conversation. The chat says that it is open somewhere else: close it there and click **Restart**, or choose **Continue in a copy**.

## Going on without Oyakata

Claude Code and Codex keep these conversations themselves, in their own folders, so you can go on with one in a terminal, also after uninstalling Oyakata. End its session in Oyakata first, then open a terminal in the conversation's folder:

- **Codex**: `codex resume` lists them all, those started in Oyakata too.
- **Claude Code**: `claude --resume` lists those started in a terminal. It leaves out a conversation started as a chat in Oyakata, as it does [every one started with `claude -p`](https://code.claude.com/docs/en/sessions), so give its ID: `claude --resume <id>`. To get that command, right-click the conversation in **History** and choose **Copy resume command**. Without Oyakata, the ID is the name of the conversation's file in `~/.claude/projects`, in the folder named after yours.

Claude Code deletes old conversations, after 30 days unless `cleanupPeriodDays` in its settings says otherwise.
