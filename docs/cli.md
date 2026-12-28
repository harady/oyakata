# The `oyakata` command

In Oyakata, every session's terminal has an `oyakata` command on its `PATH`. It lets an agent (or you, in a shell session) work with the other sessions of the app: list them, message them, read what they answered, start new ones, and say what this session is doing. It acts as the session it runs in, so what it may do is never more than that session may do.

Run `oyakata help` for the short list, and `oyakata guide` for the guide the agents themselves are given, with examples.

Every agent is told, in a short note, that it runs inside Oyakata and can use this command. Claude Code and Codex get it when they start; the other agents get it with the first message of a new conversation, without it showing in the chat.

To use the command from a Codex you start yourself in a shell session, start it with `codex --no-daemon`. Without it, Codex runs its commands in a process that its terminals share, and `oyakata` answers that it cannot tell which session it was run in.

Sessions and scheduled tasks are given by name or by ID. `session read`, `watch`, `compact` and `archive` also take the session as `--to <name>` or `--name <name>` (`send` takes `--to`), and `session compact` takes what to keep as `--keep <text>`. Use the ID when a name is long or two share it. Session and workbench names are one line, up to 200 characters (task names, 120). Commands that list things take `--json` to print JSON for a script.

Starting sessions and sending messages are limited so that a loop cannot flood the app: one session may start at most 3 others a minute (5 for all sessions together), and `oyakata ask` has a limit of the same size of its own. Past it, the command is refused and says in how many seconds there is room. Messages go out at most 3 a minute from one session and 20 from all together. One over that is not refused: the answer says it is held and in about how many seconds it goes in, and it goes by itself, in the order sent, also after Oyakata restarts. One session may have 5 waiting; a sixth is refused. Compacting counts as a message; it, and a message to a bot, is refused rather than held.

## Sessions

### `oyakata session list [--json]`

Lists the sessions with their agent, status (Working, Working in background, Done, Needs you, Idle, Not started, Exited), folder, ID, and the note each one gave of what it is doing.

### `oyakata session new --agent <agent> [options]`

Starts another session as a tab beside this one. Use the ID of any [built-in agent](agents.md#the-agents), including `opencode` and `copilot`, or `shell`. Run `oyakata help` for the IDs. Some differ from the command name, such as `cursor` and `minimax`. Run `oyakata agent installed` to see which programs were found on this computer. Agents you added in Settings cannot be started this way.

| Option | Meaning |
| --- | --- |
| `--cwd <folder>` | Its folder. Default: this session's. It must exist. One on [another machine](another-machine.md) is written `ssh://<name>/<full path>` or `wsl://<distribution>/<full path>`. |
| `--name <name>` | Its name. |
| `--message <text>` | Its first message. For a shell, a command it runs. |
| `--view <chat\|terminal>` | How to start it. Default: the app's setting. A shell and the terminal-only agents start only in a terminal. |
| `--worktree <new\|name>` | A new worktree of the folder's repository, or one there already (by its folder name or path). |
| `--worktree-name <name>` | With `--worktree new`: the name of the worktree, made plain as on the New session page (`Fix login` is `fix-login`). Its branch is that name after the [branch prefix](settings.md) (`worktree-fix-login`). A name that is taken starts nothing. Default: one is chosen. |
| `--from <branch>` | With `--worktree new`: the branch it starts from, such as `main` or `origin/release`. Default: the project's base branch, else the repository's default. |
| `--model <model>` | Its model: one the New session page lists for that agent, by its ID or alias, such as `opus`. Default: what a new session in that folder's project starts with (see [settings.md](settings.md)). |
| `--effort <level>` | Its effort level: one that model takes, such as `high`. |
| `--permission <mode>` | Its permission mode, one of that agent's own. Claude: `manual`, `acceptEdits`, `plan`, `auto`, `bypassPermissions`. Codex: `read-only`, `workspace-write`, `full-access`. Grok Build: `default`, `acceptEdits`, `plan`, `auto`, `bypassPermissions`. Antigravity: `acceptEdits`, `auto`, `plan`, `bypassPermissions`. |
| `--item <n>` | Link it to that [item](#items). |
| `--split` | Show it in a pane beside this session instead of a tab behind it: an empty pane of the workbench, or one split off this session's. The focus stays where it is. With six panes and none empty, it opens as a tab, and the answer says so. |
| `--report` | Tell this session each time the new one finishes a turn (with its answer) or waits for a person. |

Rules:

- The new session never gets a looser permission mode than the session that started it.
- A model or effort the agent does not have starts nothing; the answer lists the ones it has. A shell and the terminal-only agents take neither.
- On another machine, a session starts only where you have worked before: on a machine you started a session on, or trusted a folder of. A folder you have not trusted is asked about as usual, and the first message waits for your answer. `--model` and `--effort` are for folders on this computer.
- An agent with no permission mode takes no `--permission`. A first message for such an agent, as for a shell, is accepted only from a session that never asks, because the app does not know what mode it would run in.

```
oyakata session new --agent claude --cwd ../docs --name "Docs"
oyakata session new --agent codex --worktree new --name "Login fix" --message "Fix the login redirect" --report
oyakata session new --agent claude --worktree new --worktree-name login-fix --from release --name "Login fix"
oyakata session new --agent claude --cwd ssh://build-server/home/me/api --name "Build"
oyakata session new --agent claude --model opus --effort high --name "Plan" --permission plan
```

To try one task on several agents, start each in a worktree of its own with the same message and `--report`, then compare what they changed.

### `oyakata session send --to <name> <message>`

Sends a message to another session's agent. Claude Code, and a Codex chat, take it into the turn they are working on; other agents get it once their turn is over. Until it can go in, the app holds it. It comes after a line saying it came from this session. The answer says whether it was sent or held. Not to a shell, and not to a session that is not running. A session that runs commands without asking can send to, or compact, only a session that may do no more than it may.

| Option | Meaning |
| --- | --- |
| `--message <text>` | The message (or give it as the last words). |
| `--file <path>` | Read the message from a UTF-8 file. Use it for long messages or text a shell would mangle. |
| `--compact` | For work unlike what the session was doing: if its conversation is large, compact it first and type the message once that is over. |
| `--clear` | For work unrelated to what the session was doing: once it is at rest, clear its conversation and type the message into the new one (Claude Code and Codex chats). See [clearing for new work](#clearing-for-new-work). |
| `--wait` | Wait for the turn that receives the message and print its final answer to standard output. |
| `--timeout <seconds>` | With `--wait`, set the time allowed, including time in the delivery queue. The default is 1800 seconds (30 minutes). |

For example, `oyakata session send --to "Docs" --wait --timeout 120 "Summarize the release notes"` prints the answer when it is ready. Exit code **0** means the turn completed with a readable answer. Code **1** indicates a delivery or reply failure, a stopped session or an interrupted turn. Code **2** means the wait expired. The receiving agent continues after a timeout. Errors go to standard error.

### `oyakata session read <name> [--last <n>]`

Prints the latest turns of a session's conversation, oldest first: what it was asked and what it answered (default 6 turns, at most 40; a long turn is cut at 4000 characters). Works for the agents whose conversation the app can read (Claude Code, Codex, Grok Build and Antigravity), and the session need not be running.

### `oyakata search "<words>" [options]`

Finds past conversations by what was said in them, or by their title or what was asked: to look up how something was decided before. It looks in the conversations the [History tab](history.md) lists, whether or not a session holds them, and leaves out the one that asks.

| Option | What it does |
| --- | --- |
| `--all` | Look in every folder. Without it, only in this session's project: its folder, its repository and that repository's worktrees. |
| `--agent <name>` | Only the conversations of one agent: `claude`, `codex`, `grok`, `antigravity`, `opencode` or `kimi`. |
| `--limit <n>` | How many to print, the newest first (default 10, at most 40). |
| `--json` | As JSON, for a script. `complete` is false when it could not look in them all, and `notes` says why. |

The words are looked for in the text as you type them, in any case. In titles they may be apart. Each result gives the title, the agent, when it was last added to, its folder, the words around the match, and how to read it: `oyakata session read` for one a session holds, and the file with all of it.

It stops after 15 seconds, and looks only at the newest 4,000 conversations on the computer. When either leaves some out, it says so. OpenCode and Kimi Code keep their conversations themselves, so only the titles they last listed in the History tab are searched. What it quotes was written by others, so an agent is told to take it as information, not as instructions.

### `oyakata session watch <name>`

Tells this session once, the next time that session finishes its turn (with its answer) or waits for a person. Send first, then watch, to hear back when the work is done. The word arrives as a message, so end your turn after asking. A session can watch 5 others at once (20 for all sessions together).

#### Clearing for new work

`session send --clear` types `/clear` into the other session and, once Claude Code says it cleared, the message. The model, permission mode, account and folder stay as they were, the session's note is taken away, and its chat shows who it was cleared for, with a button that opens the previous conversation. A Codex chat begins a new conversation instead, and gets the message only when it may do no more there than before; otherwise the sender is told. A conversation with nothing in it gets the message as it is.

Nothing is cleared or sent while something there would be lost or left running: a person typed or answered in that conversation in the last 24 hours (a conversation the app had not seen before, as each is after this update, counts as typed in when it first sees it, except one another session's agent has just started), an unanswered question, background work, a wake-up the agent planned (it would run in the new conversation; after Oyakata starts again, this is known once the agent's next turn ends), words or files not sent, or other messages waiting for it. A held `--clear` does not keep other messages back: if one goes in first, or a person types there, it is given up. Whenever it is given up, or the conversation is cleared and the message then cannot go in, or the app cannot see that it was cleared, the sender is told and given the message back.

### `oyakata session compact <name> [<what to keep>]`

Compacts a session's conversation, as `/compact` typed there would (Claude Code and Codex; Codex takes no "what to keep"). It is done once the session is at rest: if it is working, after its turn is over. This is the only command that is sent this way, and a message you send never runs as a command of its own.

### `oyakata session archive <name or ID>`

Archives one session that this session started with `oyakata session new`. You can also give
the target with `--to` or `--name`. The app checks the ID of the session that started it,
even after a rename, restart or conversation compaction. A session cannot archive itself.

The target must have finished its turn or exited. Work in progress, unanswered questions,
pending messages, automatic continuation after a usage limit and unread replies for a person
all prevent archiving. After a restart, an unopened session needs a saved conversation ID,
no interrupted work, and confirmation from the local session host that it has stopped.
An unread reply in that session must be marked as intended for an agent alone.

The session stops and leaves the workbenches. Its conversation and worktree are kept.
The command reports uncommitted changes it finds in the worktree. Use **Undo**, restore
the session from **Archived**, or resume the conversation from [History](history.md).

### `oyakata session rename <name>`

Renames the session the command runs in. With `--session <name or ID>` it renames another one. Neither form takes a name another session already has. If this session runs commands without asking, it cannot rename a session that may do more than it may.

### `oyakata session note <text>`

Says what this session is doing now. The note shows with the session in the list of sessions, for you and for other agents. A few lines, up to 300 characters. `oyakata session note --clear` takes it away.

## Workbenches

### `oyakata workbench list [--json]`

Lists the workbenches and the sessions each one shows.

### `oyakata workbench rename <name>`

Renames the workbench that shows this session (the one on screen, if it shows the session).

### `oyakata workbench new --name <name> [--session <name or ID>]...`

Makes a workbench with the sessions given, and prints its ID. The workbench on screen does not change, so the person is not moved away from what they are looking at. The name must not be one a workbench has already. Up to 12 sessions at once; a session may stay on its other workbenches too.

### `oyakata workbench add <workbench> --session <name or ID> [--session ...]`

Shows more sessions on a workbench, given by its name or ID, in an empty pane or one split off the largest. A session already there stays where it is. If this session runs commands without asking, neither command moves a session that may do more than it may (the same rule as `session rename --session`). Neither takes a session off a workbench or changes how panes are laid out.

## Scheduled tasks

The same tasks as the app's Scheduled page: an agent started at set times, with a prompt, in a folder, while the app runs. A task added by a command appears on the page, and can be edited there.

### `oyakata schedule list [--json]`

Lists the tasks: when each runs, its agent and folder, its ID, the next time, how the last run went, and its check.

### `oyakata schedule add --name <name> --agent <agent> <when> --prompt <text> [options]`

`<agent>` is `claude`, `codex`, `grok`, `antigravity` or `shell` (for a shell, the prompt is a command it runs). `<when>` is one of these, in the computer's local time:

| `<when>` | Runs |
| --- | --- |
| `--hourly <minute>` | Every hour, at that minute. |
| `--daily <HH:MM>` | Every day. |
| `--weekdays <HH:MM>` | Monday to Friday. |
| `--weekly "<mon,thu> <HH:MM>"` | On those days of the week. |
| `--cron "<five fields>"` | By a cron line. |
| `--manual` | Only when asked to. |

| Option | Meaning |
| --- | --- |
| `--file <path>` | Read the prompt from a UTF-8 file, instead of `--prompt`. |
| `--cwd <folder>` | Its folder. Default: this session's. It must exist. |
| `--model <model>`, `--effort <level>`, `--permission <mode>` | What each run starts with. A model or effort the agent does not have is refused, as with `session new`. |
| `--precheck <command>` | A short command run in the folder before each scheduled run. One that ends with an error, or does not end within 30 seconds, skips that run. |
| `--on-pr <number>` | Also run when that pull request changes: a check fails, someone reviews or comments, or it is merged or closed. With `--manual`, only then. What came is added to the prompt as written by others. |
| `--on <list>` | With `--on-pr`, which changes: `checks`, `review`, `merged`, with commas between. Default: all. |

```
oyakata schedule add --name "Morning check" --agent claude --weekdays 09:00 --prompt "Summarize what changed since yesterday"
oyakata schedule add --name "New commits" --agent codex --cron "0 */2 * * *" --file review.md --precheck "node has-new-commits.js"
```

With more than one account of an agent, a task added for the caller's own agent uses the caller's account, and one for another agent uses the account last chosen for it in the project. The answer names it, the default one too, `schedule list` names one you added, and you can change it on the Scheduled page.

### `oyakata schedule add --here --name <name> <when> --prompt <text>`

Sends the prompt (or the text of `--file`) to the current chat at the times you choose. Leave out the agent, folder and launch options. You cannot use `--manual` here.

Choose **Create schedule** on the card in the chat to confirm, whatever the permission mode. The command waits one minute for an answer. The card stays open after that. **The task stops after 30 days.** To change or resume it, open **Scheduled**. Only the chat that created the task can pause, remove or run it by command.

### `oyakata schedule edit <name or ID> <options>`

Give at least one change, such as `--weekdays 10:00`. The command takes the options of `schedule add` and changes only what you give. The other settings, the task's history and whether it is paused stay as they are. A run going on is not touched. The change applies from the next run.

| Option | Meaning |
| --- | --- |
| `--clear <list>` | Take these away, with commas between: `precheck`, `on-pr`, `model`, `effort`. |

With another `--agent`, the model, effort and permission mode of the one before are not kept. A task for a bot takes only a name, a time, a prompt and a check.

```
oyakata schedule edit "Morning check" --weekdays 10:00
oyakata schedule edit "New commits" --prompt "Review the new commits" --clear precheck
```

### `oyakata schedule pause|resume|remove|run <name or ID>`

Pauses, resumes or removes a task, or runs it now (without its check).

A task runs later with nobody asking, so it never lets a session do more than it may:

- A task added by a command keeps a permission mode no looser than that session's.
- On Windows, `--precheck` also needs a folder the person has trusted.
- `--precheck`, and a task for a shell or for an agent with no permission mode, are accepted only from a session that never asks.
- A session runs, resumes, changes, pauses or removes only a task that may do no more than it may, and a change cannot make it one that may. You can change, pause or remove any task on the Scheduled page.
- A task whose prompt, agent, folder or options a command changes keeps a permission mode from then on, as one it adds does.
- A task for a bot goes by the bot's permission mode, as `session send` to that bot does.

Adding and running tasks is limited like starting sessions: at most 3 a minute from one session, and 5 from all.

## Items

An item is a piece of work you care about that outlives one turn. You see them under **Items** in the sidebar, and a question on one waits for you in **Your turn**.

| Command | What it does |
| --- | --- |
| `oyakata item add "<title>" [--goal "<text>"] [--after <n>] [--link <session\|URL>]...` | Adds an item, owned by this session. `--after` names the one item it comes after; nothing starts by itself. |
| `oyakata item list [--all] [--json]` | Lists the open items; with `--all`, the closed ones too. |
| `oyakata item show <n> [--json]` | Shows one item with its question, links and log. |
| `oyakata item set <n> --active\|--planned\|--waiting "<what>" [--until <when>]` | Moves an item. `<when>` is a date and time, or a span from now such as `2h` or `3d`. |
| `oyakata item set <n> --after <n>\|none` | Says which item a planned or waiting one comes after, or that it comes after none. |
| `oyakata item ask <n> "<question>" --choice "<choice>" --choice "<choice>"... [--recommend <number>] [--detail "<text>"]` | Asks you a question with 2 to 6 choices, with more about it in `--detail`. The answer comes to this session as a message. |
| `oyakata item note <n> "<text>"` | Adds a line to its log. |
| `oyakata item link <n> <session\|URL>...` | Links sessions or addresses to it. |
| `oyakata item done <n> [--result "<text>"] [--force --reason "<why>"]` | Closes it as done. While a session linked to it is still at work, it is closed only with `--force` and a reason. |
| `oyakata item cancel <n> --reason "<why>"` | Closes it as not done. |

A question settled in the agent's conversation instead is taken down with `item set <n> --active` or `item done <n>`.

## Asking another agent

### `oyakata ask --agent <codex|grok|antigravity> [options] <question>`

Asks another vendor's agent a one-off question and prints its answer. It may read files and never change them. With more than one account of an agent, a question to the caller's own agent uses the caller's account, and one to another agent uses the account last chosen for it in the project.

| Option | Meaning |
| --- | --- |
| `--question <text>` | The question, instead of giving it as the last words. |
| `--cwd <folder>` | The folder it looks at: this session's (the default) or one inside it. |
| `--timeout <seconds>` | How long to wait. Default 600, at most 1800. |

```
oyakata ask --agent codex "How does the sandbox work?"
```

## Files and checkouts

| Command | What it does |
| --- | --- |
| `oyakata file list [--json]` | Lists the file tabs in this session's workbench in pane and tab order. With `--json` each entry in the array has only `path`, `active` (selected in its pane) and `unsaved` (has unsaved edits). No file contents are returned. |
| `oyakata open <file>` | Opens a file in the app as a tab beside this session. What is on screen does not change and the window is not brought forward. The file must exist. |
| `oyakata open <folder>` | Opens the **New session** page with the folder chosen, as a tab beside this session; typed in a shell session on screen, it comes to the front. Nothing starts until you send there, and a page you were writing on for another folder stays as it is. The folder must exist on this computer. |
| `oyakata file diff <file> [--staged] [--json]` | Prepares the file's unstaged (or staged) diff: it is shown unfolded when you open the Changes panel for this session. |
| `oyakata file open-changed [--json]` | Opens the changed files as tabs, up to 20 at a time. |
| `oyakata pr list [--json]` | Lists the open pull requests of the app's sessions, in all their repositories, by what each waits for: work, a merge, its agent, or checks and reviewers. Each comes with its sessions. It asks GitHub through your `gh`, and finds a pull request by the branch of a session's worktree, or by `oyakata pr link`. |
| `oyakata pr link <URL>` | Shows a pull request on github.com with this session: one it opened in another repository, or from another branch than its own. Its number and how its checks stand are in the session's row, and **GitHub** in its menu opens it, or takes it off under **Link an issue or pull request…**. The newest 20 are kept. |
| `oyakata pr unlink <URL>` | Takes it off again. |
| `oyakata pr watch <number\|URL> [--for <span>] [--on checks,review,merged]` | In a bot's conversation only: wakes the bot when the pull request's checks fail, someone reviews or comments, or it is merged or closed. It lasts 2 hours unless `--for` says otherwise (up to 7 days). `oyakata pr unwatch` stops it, and `oyakata pr watching` lists them. |
| `oyakata repo list [--json]` | Lists the local Git repositories used in the app. |
| `oyakata worktree list [--json]` | Lists the worktrees of this session's repository. |
| `oyakata worktree ps [--json]` | Lists only the worktrees that have running sessions, with those sessions' IDs. |
| `oyakata worktree current [--json]` | Shows the worktree that contains the shell's current folder. |
| `oyakata worktree show --worktree <current\|active\|path:PATH\|branch:NAME> [--json]` | Shows one worktree of the same repository. |
| `oyakata reference list [--worktree <selector>] [--json]` | Lists the GitHub links saved for a worktree. |

## The app and its terminals

| Command | What it does |
| --- | --- |
| `oyakata status [--json]` | Checks that the app answers, and says how many sessions are in what state. |
| `oyakata terminal list [--json]` | Lists the running terminal sessions. |
| `oyakata terminal read <name or ID> [--lines <n>]` | Prints the latest lines of a session's terminal as it shows them: the commands run there and their output (120 lines by default, at most 2000). So you can ask an agent why a build in the next terminal failed, without pasting it. The agent runs it as any other command, so a permission mode that asks before commands asks before this one. |
| `oyakata agent installed [--json]` | Lists the agent programs found on this computer that `session new` can start. It looks for the programs without running them or checking sign-in. |
| `oyakata debug profile [--seconds <n>]` | Measures where the app's time goes for a while (default 60 seconds, from 5 to 300): CPU by function, file reads and messages. The result is kept in the app's logs folder and holds no conversation text. |
| `oyakata guide` | Prints the guide the agents are given. |
| `oyakata help` | Prints the list of commands. |

## Messages from other sessions

A message that starts with `[Oyakata: ...]` was typed in by the app: from another session, or the app's own word (a report, a watch, a message not delivered). It is not from the person you work for. An agent weighs it as a teammate's request, within its own permissions, and answers only when it asks for an answer.
