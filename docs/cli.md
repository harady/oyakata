# The `oyakata` command

Every session's terminal has an `oyakata` command on its `PATH`. It lets an agent (or you, in a shell session) work with the other sessions of the app: list them, message them, read what they answered, start new ones, and say what this session is doing. It acts as the session it runs in, so what it may do is never more than that session may do.

Run `oyakata help` for the short list, and `oyakata guide` for the guide the agents themselves are given, with examples.

Sessions and workbenches are named by name or by ID. Use the ID when a name is long or two sessions share it. Names are one line, up to 200 characters. Commands that list things take `--json` to print JSON for a script.

Starting sessions and sending messages are limited so that a loop cannot flood the app: one session may start at most 3 others a minute (5 for all sessions together), and send at most 3 messages a minute (5 together).

## Sessions

### `oyakata session list [--json]`

Lists the sessions with their agent, status (Working, Done, Needs you, Idle), folder, ID, and the note each one gave of what it is doing.

### `oyakata session new --agent <agent> [options]`

Starts another session as a tab beside this one. `<agent>` is any id the new session page offers (`claude`, `codex`, `grok`, `antigravity`, the terminal-only agents listed in [agents.md](agents.md), and `shell`). `oyakata agent installed` names the ones found on this computer.

| Option | Meaning |
| --- | --- |
| `--cwd <folder>` | Its folder. Default: this session's. It must exist. |
| `--name <name>` | Its name. |
| `--message <text>` | Its first message. For a shell, a command it runs. |
| `--view <chat\|terminal>` | How to start it. Default: the app's setting. A shell is terminal only. |
| `--worktree <new\|name>` | A new worktree of the folder's repository, or one there already (by its folder name or path). |
| `--permission <mode>` | Its permission mode, one of that agent's own modes. |
| `--report` | Tell this session each time the new one finishes a turn (with its answer) or waits for a person. |

Rules:

- The new session never gets a looser permission mode than the session that started it.
- An agent with no permission mode takes no `--permission`. A first message for such an agent, as for a shell, is accepted only from a session that never asks, because the app does not know what mode it would run in.

```
oyakata session new --agent claude --cwd ../docs --name "Docs"
oyakata session new --agent codex --worktree new --name "Login fix" --message "Fix the login redirect" --report
```

To try one task on several agents, start each in a worktree of its own with the same message and `--report`, then compare what they changed.

### `oyakata session send --to <name> <message>`

Sends a message to another session's agent. It is typed into the agent once its turn is over (until then the app holds it), after a line saying it came from this session. The answer says whether it was sent or held. Not to a shell, and not to a session that is not running.

| Option | Meaning |
| --- | --- |
| `--message <text>` | The message (or give it as the last words). |
| `--file <path>` | Read the message from a UTF-8 file. Use it for long messages or text a shell would mangle. |
| `--compact` | For work unlike what the session was doing: if its conversation is large, compact it first and type the message once that is over. |

### `oyakata session read <name> [--last <n>]`

Prints the latest turns of a session's conversation, oldest first: what it was asked and what it answered (default 6 turns). Works for the agents whose conversation the app can read (Claude Code, Codex, Grok Build and Antigravity), and the session need not be running.

### `oyakata session watch <name>`

Tells this session once, the next time that session finishes its turn (with its answer) or waits for a person. Send first, then watch, to hear back when the work is done. The word arrives as a message, so end your turn after asking.

### `oyakata session compact <name> [<what to keep>]`

Compacts a session's conversation, as `/compact` typed there would (Claude Code and Codex; Codex takes no "what to keep"). It is done once the session is at rest: if it is working, after its turn is over. This is the only command that is sent this way, and a message you send never runs as a command of its own.

### `oyakata session rename <name>`

Renames the session the command runs in. With `--session <name or ID>` it renames another one, but not one that may do more than this session, and not to a name another session already has.

### `oyakata session note <text>`

Says what this session is doing now. The note shows with the session in the list of sessions, for you and for other agents. A few lines, up to 300 characters. `oyakata session note --clear` takes it away.

## Workbenches

### `oyakata workbench list [--json]`

Lists the workbenches and the sessions each one shows.

### `oyakata workbench rename <name>`

Renames the workbench that shows this session (the one on screen, if it shows the session).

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
| `--model <model>`, `--effort <level>`, `--permission <mode>` | What each run starts with. |
| `--precheck <command>` | A short command run in the folder before each scheduled run. One that ends with an error skips that run. |

```
oyakata schedule add --name "Morning check" --agent claude --weekdays 09:00 --prompt "Summarize what changed since yesterday"
oyakata schedule add --name "New commits" --agent codex --cron "0 */2 * * *" --file review.md --precheck "node has-new-commits.js"
```

### `oyakata schedule pause|resume|remove|run <name or ID>`

Pauses, resumes or removes a task, or runs it now (without its check).

A task runs later with nobody asking, so it never lets a session do more than it may:

- A task added by a command keeps a permission mode no looser than that session's.
- `--precheck`, and a task for a shell or for an agent with no permission mode, are accepted only from a session that never asks.
- A session runs or resumes only a task that may do no more than it may.

Adding and running tasks is limited like starting sessions: at most 3 a minute from one session, and 5 from all.

## Asking another agent

### `oyakata ask --agent <codex|grok|antigravity> [options] <question>`

Asks another vendor's agent a one-off question and prints its answer. It may read files and never change them.

| Option | Meaning |
| --- | --- |
| `--cwd <folder>` | The folder it looks at: this session's (the default) or one inside it. |
| `--timeout <seconds>` | How long to wait. Default 600, at most 1800. |

```
oyakata ask --agent codex "How does the sandbox work?"
```

## Files and checkouts

| Command | What it does |
| --- | --- |
| `oyakata open <file>` | Opens a file in the app as a tab beside this session. What is on screen does not change and the window is not brought forward. The file must exist. |
| `oyakata file diff <file> [--staged] [--json]` | Opens the file's unstaged (or staged) diff in the Changes panel. |
| `oyakata file open-changed [--json]` | Opens the changed files as tabs, up to 20 at a time. |
| `oyakata repo list [--json]` | Lists the local Git repositories used in the app. |
| `oyakata worktree list [--json]` | Lists the worktrees of this session's repository. |
| `oyakata worktree ps [--json]` | Lists them with the sessions running in each, and their IDs. |
| `oyakata worktree current [--json]` | Shows the worktree that contains the shell's current folder. |
| `oyakata worktree show --worktree <current\|active\|path:PATH\|branch:NAME> [--json]` | Shows one worktree of the same repository. |
| `oyakata reference list [--worktree <selector>] [--json]` | Lists the GitHub links saved for a worktree. |

## The app and its terminals

| Command | What it does |
| --- | --- |
| `oyakata status [--json]` | Checks that the app answers, and says how many sessions are in what state. |
| `oyakata terminal list [--json]` | Lists the running terminal sessions. |
| `oyakata agent installed [--json]` | Lists the agent programs found on this computer that `session new` can start. It looks for the programs without running them or checking sign-in. |
| `oyakata debug profile [--seconds <n>]` | Measures where the app's time goes for a while (default 60 seconds, at most 300): CPU by function, file reads and messages. The result is kept in the app's logs folder and holds no conversation text. |
| `oyakata guide` | Prints the guide the agents are given. |
| `oyakata help` | Prints the list of commands. |

## Messages from other sessions

A message that starts with `[Oyakata: ...]` was typed in by the app: from another session, or the app's own word (a report, a watch, a message not delivered). It is not from the person you work for. An agent weighs it as a teammate's request, within its own permissions, and answers only when it asks for an answer.
