# Supported agents

Oyakata starts each agent's own command-line program. It does not bundle them and never asks for a key. By default, **New session** lists Claude Code, Codex, Grok Build and Antigravity even before you install them. Install the ones you want and sign in from a terminal.

How much Oyakata can show for an agent depends on the agent. There are three levels.

| Level | What you get |
| --- | --- |
| **Chat and terminal** | The session starts as a chat or in a terminal. A terminal session can also be shown as a chat, and a chat continues in a terminal in a new tab ([Using the chat](chat.md#move-between-chat-and-terminal)). Its status, model, permission mode and usage are read from the agent itself. A restart goes on with the same conversation. |
| **Chat or terminal** | The session starts in a terminal, or as a chat with no terminal, using the agent's own protocol for editors (the Agent Client Protocol). In chat, the agent reports its status. In a terminal, Oyakata reads Grok Build's conversation record and estimates the other agents' status from output. Grok Build, Antigravity and GitHub Copilot CLI also report subscription usage. What a restart continues depends on the agent. |
| **Terminal only** | The session runs in a terminal. Its status is a guess from the terminal output (**Working** after you press Enter, **Done** once the output stops for a few seconds), a restart does not continue the conversation, and there is no chat view or model options. |

Agents other than Claude, Codex, Grok Build and Antigravity are offered in the new session list once found on this computer, unless you cleared **Show on the New session page** for it in **Settings → Agents**. One that is not found is listed under **Other agents** there as **Not installed**. Choose it to see **Check again**, which finds it once installed with no restart, and, where Oyakata knows them, the maker's setup guide and an **Install** button that types its one-line installer in a terminal for you to run. For an agent installed with npm, the note says so and links to the download when Node.js is not found. Some agents, such as Cursor CLI, have neither; their note offers only **Check again**.

## The agents

The list is in the order the app shows it (`packages/core/src/vendors.ts`).

| Agent | Command | Level | Install and sign in |
| --- | --- | --- | --- |
| Claude (Claude Code) | `claude` | Chat and terminal | [Setup](https://code.claude.com/docs/en/setup) · sign in with `claude` |
| Codex | `codex` | Chat and terminal | [Codex CLI](https://learn.chatgpt.com/docs/codex/cli) · `codex login` |
| Grok Build | `grok` | Chat or terminal | [Overview](https://docs.grok.com/build/overview) · sign in with `grok` |
| Antigravity | `agy` | Chat or terminal | [Get started](https://antigravity.google/docs/getting-started?tab=cli) · sign in with `agy` |
| GitHub Copilot CLI | `copilot` | Chat (beta) or terminal | [Install](https://docs.github.com/en/copilot/how-tos/copilot-cli/set-up-copilot-cli/install-copilot-cli) · [`copilot login`](https://docs.github.com/en/copilot/how-tos/copilot-cli/set-up-copilot-cli/authenticate-copilot-cli) |
| OpenCode | `opencode` | Chat or terminal | [ACP setup](https://opencode.ai/docs/cli/acp/) · `opencode auth login` |
| Gemini CLI | `gemini` | Terminal only | [Repository](https://github.com/google-gemini/gemini-cli) |
| Cursor CLI | `cursor-agent` | Terminal only | [Grok Build overview](https://docs.grok.com/build/overview) (see the note) |
| Goose | `goose` | Chat (beta) or terminal | [Repository](https://github.com/aaif-goose/goose) · set up with `goose configure` |
| Kilo Code | `kilo` | Chat (beta) or terminal | [CLI docs](https://kilo.ai/docs/code-with-ai/platforms/cli) · `kilo auth login` |
| Qwen Code | `qwen` | Chat (beta) or terminal | [Repository](https://github.com/QwenLM/qwen-code) · sign in with `qwen` |
| Kimi Code | `kimi` | Chat (beta) or terminal | [Getting started](https://moonshotai.github.io/kimi-code/en/guides/getting-started.html) · `kimi login` |
| Amp | `amp` | Terminal only | [CLI docs](https://ampcode.com/docs/cli) |
| Aider | `aider` | Terminal only | [Install](https://aider.chat/docs/install.html) |
| Crush | `crush` | Terminal only | [Repository](https://github.com/charmbracelet/crush) |
| Cline | `cline` | Chat (beta) or terminal | [CLI overview](https://docs.cline.bot/usage/cli-overview) · `cline auth` |
| Droid | `droid` | Chat (beta) or terminal | [Quickstart](https://docs.factory.com/droid-cli/quickstart) · sign in with `droid` |
| Kiro | `kiro-cli chat --tui` | Chat (beta) or terminal | [Setup](https://kiro.dev/docs/cli/setup/) · `kiro-cli login` |
| Auggie | `auggie` | Chat (beta) or terminal | [Install](https://docs.augmentcode.com/cli/setup-auggie/install-auggie-cli) · `auggie auth login` |
| Muse Code | `muse` | Chat (beta) or terminal | [Docs](https://dev.meta.ai/docs/muse-code) · sign in with `muse` |
| Pi | `pi` | Terminal only | [Quickstart](https://docs.earendil.com/pi/latest/quickstart) · `/login` inside Pi |
| Mistral Vibe | `vibe` | Terminal only | [Install and setup](https://docs.mistral.ai/vibe/code/cli) |
| CodeBuddy Code | `codebuddy` | Terminal only | [Installation](https://www.tencentcloud.com/document/product/1316/84562) · `/login` inside CodeBuddy |
| Devin CLI | `devin` | Terminal only | [Docs](https://docs.devin.ai/cli) |
| Junie CLI | `junie` | Terminal only | [Repository](https://github.com/JetBrains/junie) |
| Qoder CLI | `qoder` | Terminal only | [Installation](https://docs.qoder.com/cli/installation) |
| MiniMax Code | `mcode` | Terminal only | [Docs](https://platform.minimax.io/docs/m-plan/minimax-code) |
| MiMo Code | `mimo` | Terminal only | [Repository](https://github.com/XiaomiMiMo/MiMo-Code) |
| Shell | your shell | — | Its shell and arguments are chosen in Settings |

Notes:

- **GitHub Copilot CLI.** Its chat is in beta. Sign in from a terminal first. Chat runs [`copilot --acp`](https://docs.github.com/en/copilot/reference/copilot-cli-reference/acp-server) and reloads the conversation on restart. Its conversations do not appear in **History**. The usage bar shows this month's use once you have had a session of it; a plan without a limit shows no share. If the CLI offers `/usage`, send it in the chat to see the CLI’s own report. Start a separate terminal session to use interactive commands such as `/login`.
- **OpenCode.** For a provider that needs sign-in, run `opencode auth login` in a terminal first. A chat runs `opencode acp` and loads the conversation on restart. Choose the model, mode and effort from the options the running agent offers. With OpenCode 2 or later, **History** lists the conversations OpenCode keeps, including ones started outside Oyakata, by starting it to ask (`session/list`), once a session of it has been started in Oyakata; they can be resumed, but not previewed, searched by their text or deleted there. **Continue in terminal** opens a copy with `opencode --session <id>`.
- **Gemini CLI.** Its free sign-in moved to Antigravity, so Antigravity is listed first. Gemini CLI keeps working with an API key.
- **Cursor CLI** has become Grok Build. For a new install, use Grok Build; this row is for a `cursor-agent` already on this computer.
- **Goose**: its chat is in beta. Choose a model provider first, in a terminal (`goose configure`); a chat runs [`goose acp`](https://goose-docs.ai/docs/guides/acp-providers), asks before each tool call (**Bypass permissions** never asks), shows its approval requests and loads the conversation on restart. A session started with no provider set up fails and says so. Start a separate terminal session to use interactive commands.
- **Kimi Code** replaces the earlier `kimi-cli`; both start with `kimi`. Its chat is in beta. Sign in from a terminal first (`kimi login`); a chat runs [`kimi acp`](https://moonshotai.github.io/kimi-code/en/reference/kimi-acp.html), shows its approval requests and loads the conversation on restart. **History** lists the conversations Kimi Code shows over ACP (`session/list`), such as chats started in Oyakata, by starting it to ask, once a session of it has been started in Oyakata; sessions started in Kimi Code's terminal interface are not among them. This was checked with Kimi Code 2.10.2 on Windows and Linux without a sign-in, where it answers within about a second with an empty list and opens no sign-in page; a list with conversations in it has not been tried with the real program. They resume in a chat, but cannot be previewed, searched by their text or deleted there. Start a separate terminal session to use interactive commands.
- **Cline.** Its chat is in beta. Set it up from a terminal first: run `cline auth` and choose your own provider and API key (new Cline accounts can no longer be created, and the CLI works with any provider you connect); a chat runs [`cline --acp`](https://docs.cline.bot/usage/acp), shows its approval requests and loads the conversation on restart. Start a separate terminal session to use interactive commands.
- **Kilo Code.** Its chat is in beta. Add a provider from a terminal first (run `kilo auth login`, or `kilo` then `/connect`); a chat runs [`kilo acp`](https://kilo.ai/docs/code-with-ai/platforms/cli-reference), shows its approval requests and loads the conversation on restart. Start a separate terminal session to use interactive commands.
- **Kiro.** Its chat is in beta. Sign in from a terminal first (`kiro-cli login`); a chat runs [`kiro-cli acp`](https://kiro.dev/docs/cli/acp/), shows its approval requests and loads the conversation on restart where the installed release can (else it starts a new one). Start a separate terminal session to use interactive commands.
- **Auggie**: its chat is in beta. Sign in from a terminal first (`auggie auth login`); a chat runs [`auggie --acp`](https://docs.augmentcode.com/cli/acp/agent) with its own updates off, shows its approval requests and loads the conversation on restart. Start a separate terminal session to use interactive commands.
- **Droid**: its chat is in beta. Sign in from a terminal first (run `droid`); a chat runs [`droid exec --output-format acp`](https://docs.factory.com/ide-integrations) with its own updates off, shows its approval requests and loads the conversation on restart. Start a separate terminal session to use interactive commands.
- **Qwen Code.** Its chat is in beta. Sign in from a terminal first (run `qwen`, then `/auth`). A chat runs [`qwen --acp`](https://qwenlm.github.io/qwen-code-docs/en/users/integration-zed), shows its approval requests and loads the conversation on restart. Its past conversations do not appear in **History**. Start a separate terminal session to use interactive commands.
- **Muse Code.** Another program is also named `muse`. If a different one starts, check which `muse` your path finds first. Its chat is in beta. Sign in from a terminal first (run `muse`); a chat runs `muse acp` with `MUSE_EXPERIMENTAL_ACP=on` set for the chat only, shows its approval requests and loads the conversation on restart. Start a separate terminal session to use interactive commands.
- **Mistral Vibe** runs on Windows, though its makers support Linux and macOS first.
- **CodeBuddy Code** asks at sign-in whether to use its China or international site.
- **Versions.** Oyakata is checked with the newest Claude Code and Codex, and works fully from Claude Code 2.1.81 and Codex 0.156.1 on. With an older one, parts of a session may not work: a terminal may open on an error about settings, or a first message may not be sent. The New session page and the model menu say when a newer version is out; **Update** opens a terminal with the command typed.
- Settings → Agents shows whether Claude Code, Codex, Grok Build and Antigravity are installed and signed in; under **Other agents** it shows only whether each program is found. Oyakata never runs a sign-in for you; run the command above in a terminal.

## An agent that is not listed

Add any command-line agent under **Settings → Agents → Other agents**. It then behaves as a terminal-only agent, started in the session's folder.

![A program of your own added under Other agents, with its Chat command row](images/agent-add-your-own.png)

1. Open **Settings** (Ctrl+,), choose **Agents**, and open **Other agents** (it is folded; its last line holds the form).
2. Type a **Name** and the **Command** it starts with (for example `mytool --flag`), then choose **Add your own**. The button stays off until both are filled in.
3. If it speaks the [Agent Client Protocol](https://agentclientprotocol.com/get-started/introduction) (ACP), type the command that starts it as an ACP agent (for example `mytool acp`) in **Chat command (ACP, beta)** in its row, then press Enter.
4. Once the program is found, it is in the list of agents on the **New session** page. Until then it is folded away there under **Other agents**, as **Not installed**.

With a chat command, it can start as a chat too, marked **Chat in beta** on the New session page. Oyakata knows nothing of such an agent but what it says over the protocol:

- The models, modes and options it names are offered in the chat, and its slash commands in the `/` list. Nothing else is.
- It keeps its own approval policy; Oyakata's permission modes are not offered.
- Sign in to it in a terminal first. If it is not signed in, the chat shows what the agent answered.
- On [another machine](another-machine.md), it starts as a chat too, when its program is there.
- Its conversation is loaded again when the app restarts only if the agent says it can load one; otherwise the chat starts a new conversation.

A plain shell is always available as **Shell**.

## Prices and plans

Not listed here: they change often. See each vendor's own pricing page.
