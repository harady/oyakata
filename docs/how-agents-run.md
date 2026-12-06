# How agents are run

Your agents, your subscriptions. Oyakata starts the official CLIs you installed and signed in to (Claude Code, Codex and others), as they are. Your sign-in stays with each CLI, and Oyakata never asks for an API key.

Claude Code and Codex can run in a terminal or as a chat, and either can continue in the other.

## Status hooks

To know whether a Claude Code session is working, needs approval or is waiting for you, Oyakata starts it as `claude --settings <file>`, where the file is generated for that session only. It adds HTTP hooks that post Claude Code's hook events to a local endpoint inside the app (127.0.0.1 only, random port, secret path). Your own `~/.claude/settings.json` is never changed, your own hooks keep running, and the file is deleted when the session ends. The `PermissionRequest` hook is how the chat view answers permission prompts: the app holds that request open until you click, while the same prompt stays in the terminal.

Codex sessions get the same status through Codex's own hooks. Codex only runs command hooks, so Oyakata writes a small relay script for each session that posts the hook's JSON to the same local endpoint with `curl`. The hooks, and Codex's trust record for exactly these hooks, are passed as `-c` options on the command line. Nothing is written to `~/.codex`, and your own and your projects' hooks are still checked by Codex as usual. Codex prints a startup note that `-c` options make it run without its shared background server; the session itself works as usual.

Grok Build reads hooks only from files, so the first time you start a Grok Build session, Oyakata installs `oyakata-status.json` and a relay script (`oyakata-status-relay.cmd` or `.sh`) in `~/.grok/hooks` (or `$GROK_HOME/hooks`). The relay posts to Oyakata only while the app runs: each running Oyakata writes its local endpoint to its own `oyakata-endpoint-<tag>.txt` beside it and deletes that file when it quits, and the relay posts each event to every such file. Without one, the relay exits at once and Grok carries on. Grok runs your own hooks only in folders you have trusted, and while you have such a hook it asks about folder trust in each new folder. To remove the hooks, delete the `oyakata-*` files there.

Antigravity has not been checked yet, so its status is estimated from the terminal: **Working** after you press Enter, and **Quiet** once the output has stopped for a few seconds. Quiet means the agent stopped; it may be done or asking you something. Grok Build sessions use the same estimate until their first hook arrives.

## Resume

Each session remembers its vendor's conversation ID and resumes it the next time the app starts (`claude --resume <id>`, `codex resume <id>`, `grok --resume <id>`). For Codex, the ID is read from the session file Codex writes under `~/.codex/sessions` (or `$CODEX_HOME/sessions`). **New conversation** in the pane header starts over in the same folder.

To open a local Claude Code conversation from your shell, close the conversation in that terminal, then run the Oyakata executable with `--resume-claude <conversation-id>`. Get the ID from Claude Code's `/status`. A conversation that is already open in Oyakata is shown in its existing tab.
