# Supported agents

Oyakata starts the official command-line program of each agent, as you installed it and signed in to it. It does not bundle them and never asks for a key. Install the ones you want, sign in from a normal terminal once, and they show up in **＋ New session**.

How much Oyakata can show for an agent depends on the agent. There are three levels.

| Level | What you get |
| --- | --- |
| **Chat and terminal** | The session starts as a chat or in a terminal. A terminal session can also be shown as a chat, and a chat continues in a terminal in a new tab ([Using the chat](chat.md#move-between-chat-and-terminal)). Its status, model, permission mode and usage are read from the agent itself. A restart goes on with the same conversation. |
| **Chat or terminal** | The session starts in a terminal, or as a chat with no terminal, using the agent's own protocol for editors (the Agent Client Protocol). Its status is shown (a chat is told by the agent; in a terminal, Grok Build's is read from its conversation record and Antigravity's and OpenCode's are estimated). Grok Build and Antigravity also report subscription usage. What a restart continues depends on the agent. |
| **Terminal only** | The session runs in a terminal. Its status is a guess from the terminal output (**Working** after you press Enter, **Done** once the output stops for a few seconds), a restart does not continue the conversation, and there is no chat view or model options. |

OpenCode or a program in the third level is offered in the new session list once it is found on this computer, unless you cleared **Show on the New session page** for it in **Settings → Agents**. One that is not found is listed under **Other agents** there as **Not installed**.

## The agents

The list is in the order the app shows it (`packages/core/src/vendors.ts`).

| Agent | Command | Level | Install and sign in |
| --- | --- | --- | --- |
| Claude (Claude Code) | `claude` | Chat and terminal | [Setup](https://code.claude.com/docs/en/setup) · sign in with `claude` |
| Codex | `codex` | Chat and terminal | [Codex CLI](https://learn.chatgpt.com/docs/codex/cli) · `codex login` |
| Grok Build | `grok` | Chat or terminal | [Overview](https://docs.grok.com/build/overview) · sign in with `grok` |
| Antigravity | `agy` | Chat or terminal | [Get started](https://antigravity.google/docs/getting-started?tab=cli) · sign in with `agy` |
| GitHub Copilot | `copilot` | Terminal only | [Install](https://docs.github.com/en/copilot/how-tos/copilot-cli/set-up-copilot-cli/install-copilot-cli) |
| OpenCode | `opencode` | Chat or terminal | [ACP setup](https://opencode.ai/docs/cli/acp/) · `opencode auth login` |
| Gemini CLI | `gemini` | Terminal only | [Repository](https://github.com/google-gemini/gemini-cli) |
| Cursor CLI | `cursor-agent` | Terminal only | [Grok Build overview](https://docs.grok.com/build/overview) (see the note) |
| Goose | `goose` | Terminal only | [Repository](https://github.com/aaif-goose/goose) |
| Kilo Code | `kilo` | Terminal only | [CLI docs](https://kilo.ai/docs/code-with-ai/platforms/cli) |
| Qwen Code | `qwen` | Terminal only | [Repository](https://github.com/QwenLM/qwen-code) |
| Kimi Code | `kimi` | Terminal only | [Getting started](https://moonshotai.github.io/kimi-code/en/guides/getting-started.html) |
| Amp | `amp` | Terminal only | [CLI docs](https://ampcode.com/docs/cli) |
| Aider | `aider` | Terminal only | [Install](https://aider.chat/docs/install.html) |
| Crush | `crush` | Terminal only | [Repository](https://github.com/charmbracelet/crush) |
| Cline | `cline` | Terminal only | [CLI overview](https://docs.cline.bot/usage/cli-overview) |
| Droid | `droid` | Terminal only | [Quickstart](https://docs.factory.com/droid-cli/quickstart) |
| Kiro | `kiro-cli chat --tui` | Terminal only | [Setup](https://kiro.dev/docs/cli/setup/) |
| Auggie | `auggie` | Terminal only | [Install](https://docs.augmentcode.com/cli/setup-auggie/install-auggie-cli) |
| Muse Code | `muse` | Terminal only | [Docs](https://dev.meta.ai/docs/muse-code) |
| Pi | `pi` | Terminal only | [Quickstart](https://pi.dev/docs/latest/quickstart) · `/login` inside Pi |
| Mistral Vibe | `vibe` | Terminal only | [Install and setup](https://docs.mistral.ai/vibe/code/cli/install-setup) |
| CodeBuddy Code | `codebuddy` | Terminal only | [Installation](https://www.tencentcloud.com/document/product/1256/77266) · `/login` inside CodeBuddy |
| Devin CLI | `devin` | Terminal only | [Docs](https://docs.devin.ai/cli) |
| Junie CLI | `junie` | Terminal only | [Repository](https://github.com/JetBrains/junie) |
| Qoder CLI | `qoder` | Terminal only | [Installation](https://docs.qoder.com/cli/installation) |
| MiniMax Code | `mcode` | Terminal only | [Docs](https://platform.minimax.io/docs/m-plan/minimax-code) |
| MiMo Code | `mimo` | Terminal only | [Repository](https://github.com/XiaomiMiMo/MiMo-Code) |
| Shell | your shell | — | Its shell and arguments are chosen in Settings |

Notes:

- **OpenCode.** For a provider that needs sign-in, run `opencode auth login` in a terminal first. A chat runs `opencode acp` and loads the conversation on restart. Choose the model, mode and effort from the options the running agent offers. **Continue in terminal** opens a copy with `opencode --session <id>`.
- **Gemini CLI.** Its free sign-in moved to Antigravity, so Antigravity is listed first. Gemini CLI keeps working with an API key.
- **Cursor CLI** has become Grok Build. For a new install, use Grok Build; this row is for a `cursor-agent` already on this computer.
- **Kimi Code** replaces the earlier `kimi-cli`; both start with `kimi`.
- **Muse Code.** Another program is also named `muse`. If a different one starts, check which `muse` your path finds first.
- **Mistral Vibe** runs on Windows, though its makers support Linux and macOS first.
- **CodeBuddy Code** asks at sign-in whether to use its China or international site.
- Settings → Agents shows whether Claude Code, Codex, Grok Build and Antigravity are installed and signed in; under **Other agents** it shows only whether each program is found. Oyakata never runs a sign-in for you; run the command above in a terminal.

## An agent that is not listed

Add any command-line agent under **Settings → Agents → Other agents**: a name and the command line it starts with. It then behaves as a terminal-only agent, started in the session's folder.

If it speaks the [Agent Client Protocol](https://agentclientprotocol.com) (ACP), also fill in **Chat command (ACP, experimental)** in its row: the command line that starts it as an ACP agent, such as `mytool acp`. It can then start as a chat too, marked **Experimental** on the New session page. Oyakata knows nothing of such an agent but what it says over the protocol:

- The models, modes and options it names are offered in the chat, and its slash commands in the `/` list. Nothing else is.
- It keeps its own approval policy; Oyakata's permission modes are not offered.
- Sign in to it in a terminal first. If it is not signed in, the chat shows what the agent answered.
- Its conversation is loaded again when the app restarts only if the agent says it can load one; otherwise the chat starts a new conversation.

A plain shell is always available as **Shell**.

## Prices and plans

Not listed here: they change often. See each vendor's own pricing page.
