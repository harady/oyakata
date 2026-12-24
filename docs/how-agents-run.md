# How agents are run

Your agents, your subscriptions. Oyakata starts the official CLIs you installed and signed in to (Claude Code, Codex and others), as they are. Your sign-in stays with each CLI, and Oyakata never asks for an API key.

Claude Code and Codex can run in a terminal or as a chat, and either can continue in the other. What follows about hooks is for sessions in a terminal; a chat is told its status, and asks for permission, through the agent itself.

## Status hooks

To know whether a Claude Code session is working, needs approval or is waiting for you, Oyakata starts it as `claude --settings <file>`, where the file is generated for that session only. It adds HTTP hooks that post Claude Code's hook events to a local endpoint inside the app (127.0.0.1 only, random port, secret path). Your own `~/.claude/settings.json` is never changed, your own hooks keep running, and the file is deleted when the session ends. The `PermissionRequest` hook is how the chat view answers permission prompts: the app holds that request open until you click, while the same prompt stays in the terminal.

Codex terminals get the same status through Codex's own hooks. Codex only runs command hooks, so Oyakata writes a small relay script for each session that posts the hook's JSON to the same local endpoint with `curl`. The hooks, and Codex's trust record for exactly these hooks, are passed as `-c` options on the command line. Nothing is written to `~/.codex`, and your own and your projects' hooks are still checked by Codex as usual. Codex prints a startup note that `-c` options make it run without its shared background server; the session itself works as usual.

Grok Build's status in a terminal is read from the record it keeps of the conversation, under `~/.grok/sessions` (or `$GROK_HOME/sessions`). Nothing is placed in Grok's own settings, and nothing runs inside Grok. Earlier versions of Oyakata installed `oyakata-*` hook files in `~/.grok/hooks`; the installed app removes them when it starts.

Antigravity's status in a terminal is estimated from the terminal itself: **Working** after you press Enter, and **Done** once the output has stopped for a few seconds. An estimated **Done** only means the agent went quiet: it may have finished, or be asking you something. Grok Build sessions use the same estimate until their record says more.

## Resume

Claude Code, Codex and Grok Build sessions remember their conversation ID and resume it the next time the app starts (`claude --resume <id>`, `codex resume <id>`, `grok --resume <id>`). For Codex, the ID is read from the session file Codex writes under `~/.codex/sessions` (or `$CODEX_HOME/sessions`). Antigravity resumes by ID too (`agy --conversation <id>`) when the ID is known, and otherwise continues the latest conversation of the folder (`agy --continue`) in the session that worked there last. Other agents start fresh. **New conversation in this session**, in the tab's right-click menu, starts over in the same folder.

Claude Code deletes old conversations, after 30 days unless `cleanupPeriodDays` in its settings says otherwise, and neither it nor Codex keeps one that never got a message. When Claude Code or Codex ends because it found no record of the conversation, and Oyakata finds none either, a bar over the pane says so and **New conversation** starts over in the same tab. The bar stays away when a record is there but could not be read, or when one of the folders it may be in cannot be opened.

To open a local Claude Code conversation from your shell, close the conversation in that terminal, then run the Oyakata executable with `--resume-claude <conversation-id>`. Get the ID from Claude Code's `/status`. A conversation that is already open in Oyakata is shown in its existing tab.

## Open a folder from outside

Give the Oyakata program a folder, and the **New session** page opens with that folder chosen. If Oyakata is already running, its window comes to the front and the page opens there. For example:

    "%LOCALAPPDATA%\Programs\Oyakata\Oyakata.exe" "C:\code\my app"
    /Applications/Oyakata.app/Contents/MacOS/Oyakata ~/code/my-app

- Nothing starts until you send a message on the page. If the folder is not trusted yet, you are asked then, as for any other folder.
- A page you were writing on for another folder stays as it is. If one is already open for this folder, it is shown again.
- The folder must be on this computer. For a folder in WSL, on a network share or on another machine, choose it on the page itself.
- Oyakata adds nothing to the right-click menu of Explorer or Finder.

Inside a session, `oyakata open <folder>` does the same: see [The `oyakata` command](cli.md#files-and-checkouts).
