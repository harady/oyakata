# Getting started

Oyakata is a desktop app that runs the coding agents you already use, such as Claude Code and Codex, side by side in one window. This page takes you from the installer to your first conversation with an agent. It assumes Windows; on Linux, install as in [Install and update](install-and-update.md#linux), then go on from step 2.

## 1. Install Oyakata

Run `Oyakata-Setup-<version>.exe`. It installs for your user only, so it asks for no administrator rights, and adds Start menu and desktop shortcuts.

The installer is not code-signed yet, so Windows SmartScreen may show a blue window the first time: **Windows protected your PC**. Choose **More info**, then **Run anyway**. This appears once per installer you download.

Oyakata updates itself. When a new version is ready, **Update x.y.z ready · Restart** appears in the top bar; with a window open, nothing restarts until you press it or quit completely. See [Install and update](install-and-update.md).

## 2. Install an agent and sign in

Oyakata does not bundle the agents. It starts the official command-line program you installed, as it is, and never asks for a key. Install at least one, then sign in from a normal terminal:

| Agent | Install | Sign in |
| --- | --- | --- |
| Claude (Claude Code) | [Setup](https://code.claude.com/docs/en/setup) | run `claude` |
| Codex | [Codex CLI](https://learn.chatgpt.com/docs/codex/cli) | run `codex login` |
| Grok Build | [Overview](https://docs.grok.com/build/overview) | run `grok` |
| Antigravity | [Get started](https://antigravity.google/docs/getting-started?tab=cli) | run `agy` |

[Agents](agents.md) lists the others and what Oyakata can show for each. Check that the command runs in a terminal (for example `claude --version`) before you come back. If Oyakata was open while you installed, select **Check again** in **Settings → Agents**. If the program is still not found, choose **Quit completely** (closing the window is not enough) and start Oyakata again.

## 3. Open a new session

The first time Oyakata starts, it opens the **New session** page for you. Later, press **＋ New session** (or Ctrl+N). On macOS, use Command where this page says Ctrl.

![The New session page, with the agents listed and Codex chosen](images/getting-started-new-session.png)

**Agent.** Each row says what Oyakata could find out about the program:

| Shown beside the agent | Meaning |
| --- | --- |
| nothing | Claude, Codex and Grok Build: installed and signed in. Antigravity: installed; its sign-in is looked at only once you choose it. An agent under **Settings → Agents → Other agents**: its command was found, and nothing more was checked. (*Default* only marks the agent chosen first, and can stand beside any of the others.) |
| **Not signed in** | Installed, but its sign-in is missing. |
| **Not installed** | The command was not found on this computer. |
| **Could not check** | The program did not answer, or its answer is not one Oyakata knows. Select **Check again** below the list to retry. You can still try starting it. |

When you choose an agent that cannot start yet, a line under the list says what to do, for example **Run codex login in a terminal to sign in.**, with a **Setup guide** link. **Sign in** or **Install** opens a terminal with the command already typed; you press Enter. Oyakata never signs in for you. When you come back to the window it checks again by itself; if the mark is still there, select **Check again** in **Settings → Agents**. [Troubleshooting](troubleshooting.md) has the steps for an agent that is not signed in and for one that is not found.

**Folder.** The list holds the folders you used before, and the folders your Claude Code and Codex conversations were last in, if there are any. Temporary folders from those conversations are left out. **No project** creates a folder just for this session. **Choose a folder…** opens a folder picker. **Clone from URL…** starts from a repository that is not on this computer yet: enter an https or ssh address and where to put it, and Oyakata clones it and chooses the new folder. **Folder over SSH or in WSL…** (beta) picks a folder on [another machine](another-machine.md). The agent works in this folder.

## 4. Send your first message

Type what you want done in the box at the bottom, then press **Start chat** (Enter with the default settings). For an agent without a chat in Oyakata, the button says **Start** and opens its terminal. You can leave the box empty and talk once the session opens.

The first time, Oyakata opens with one pane. Once your first session has started, an empty pane appears beside it, where the next session can go side by side.

The first time a chat starts in a folder you have not trusted yet, it asks **Do you trust the files in this folder?** and your message waits until you answer. The same is asked:

- before a new worktree is made;
- before a terminal of Qwen Code, OpenCode, Kilo, Goose, Crush, Aider, Junie, Auggie, Amp, MiniMax Code or an agent you added starts;
- again for a folder opened through a link (a junction or a symbolic link), if the link later leads somewhere else.

**Start in the terminal** (Ctrl+Enter) opens the agent's own terminal instead of the chat; [Using the chat](chat.md#move-between-chat-and-terminal) says how to move between the two later.

If the agent starts in **Terminal** by default, the two shortcuts swap. Check **Start sessions in** for that agent under **Settings → Agents**. **Use global setting** follows **Settings → New sessions → Start sessions in**.

With **Settings → General → Send messages with** turned on, Ctrl+Enter starts the default view and Ctrl+Alt+Enter starts the other. Enter adds a new line. The buttons show the keys that apply to your session.

The chips at the bottom right of the pane show the model, effort and permission mode the agent runs with. Select one to change it.

A session stays running when you close its tab or the window. The icon in the notification area (on macOS, in the menu bar) keeps Oyakata alive; **Quit completely** ends it. (On Linux, closing the last window ends Oyakata and leaves its sessions running; **Quit completely** in the **☰** menu, under **File**, stops them.)

## 5. What to read next

- [Agents](agents.md): what each agent shows in Oyakata, and how to add one that is not listed.
- [Workbenches](workbenches.md): keep several sets of sessions apart and switch between them.
- [Command line](cli.md): what the `oyakata` command can do from any session's terminal.
- [Keyboard shortcuts](keyboard-shortcuts.md): Ctrl+/ lists them in the app.
- [Troubleshooting](troubleshooting.md): a slow app, an agent that is not signed in or not found, and how to prepare a problem report.
