# Settings

This page lists what each setting of Oyakata changes, and its default. Open the settings with **⚙ Settings** at the foot of the sidebar, **Ctrl+,** (Cmd+, on macOS) or **☰ → File → Settings…**. Settings save automatically. For text fields such as **Branch prefix** and **Environment variables**, leave the field to save your changes. The search box at the top finds a setting by its name, its group, or a word that belongs with it, and takes you to it.

Names are as the screen shows them in English; with Japanese chosen, the screen shows the Japanese names. "Default" is the value you get until you change it.

## General

| Setting | What it changes | Default |
| --- | --- | --- |
| **Insert final newline on save** | Adds a line end at the end of a file when saving, if it has none. | Off |
| **Format on save** | Formats JSON, CSS, SCSS, Less, HTML, JavaScript and TypeScript files with the editor’s own formatters when you press Ctrl+S or **Save**. Auto save leaves the text as it is. Formatters of the project, such as Prettier, are not run. | Off |
| **Spell check** | Underlines misspelled words in what you write, in Oyakata and in pages of the built-in browser. On Linux, it needs [a dictionary downloaded from Google](privacy.md#what-oyakata-sends). | On |
| **Send messages with** | Turn on to send a message with Ctrl+Enter (Cmd+Enter on macOS) and use Enter for a new line. Applies to the message box, the new session page and side chats. While on, Ctrl+Alt+Enter does what Ctrl+Enter does otherwise (the other way to send while an agent works, or the other view on the new session page). | Off: Enter sends, Shift+Enter adds a new line |
| **Notifications** | What happens **when an agent finishes** and **when an agent needs you**, each one: System notification, Sound only, or Unread mark only. Nothing is sent for the session you are viewing while Oyakata is in front, unless the screen is locked or you have not touched the computer for three minutes. **Send a test notification** shows whether they arrive, and a line says so when the computer refused the last one ([what to do](troubleshooting.md#notifications-do-not-arrive)). | System notification, for both |
| **Notification sound** | The sound of a notification: your computer's own, Two tone, Ding, Blip or Bong. With one of the last four, the system notification is silent, so only that sound is heard. | System default |
| **Sound volume** | How loud the chosen sound is. Shown once you choose one of those four; your computer's own sound is not changed. At 0%, a notification makes no sound. | 100% |
| **Open at login** | Windows and macOS. Oyakata starts as you sign in to the computer, by its icon (at the bottom right on Windows, in the menu bar on macOS) and without a window, so your phone and scheduled tasks reach it after a restart; click the icon to open the window. The system keeps this setting, in its list of startup apps (Task Manager's Startup apps on Windows, Login Items on macOS): turned off there, it shows off here too. Uninstalling the app on Windows removes it from the list. Development builds do not open at login. | Off |
| **Keep computer awake** | Whether Oyakata keeps the computer from sleeping: On (while Oyakata is open), Agent (while an agent is working, not while it waits for your answer) or Off. On Windows the display stays on as well. | Off |
| **Run agents at low priority** | Agents, and everything they start (builds, tests, installs), run below normal priority: they give way to what you are doing and still use the time you leave unused. A change applies at once to agents running and what they have started; on macOS and Linux, turning it off applies to agents started next (the system lets only an administrator raise a priority again). Agents in a WSL distribution follow it too; those on a machine reached over SSH run at the usual priority. | On |
| **Keep processors free for using the computer** | Windows only. Agents, and everything they start, use three quarters of the processors, leaving the rest for you. Low priority already lets what you do go first; this keeps processors free as well, and agents get less done meanwhile. A change applies at once, to agents running and what they have started. | Off |
| **Memory usage** | A button, **Measure memory usage**, that shows the computer's free memory and what Oyakata's own windows and services use. Agents and the session host are not counted. | (A button; nothing is saved) |

### Updates

| Setting | What it changes | Default |
| --- | --- | --- |
| **Version** | Shows the version you run, and **Check for updates** (or **Restart to update** once one is downloaded). A development build does not update. | (Shows the version) |
| **Automatic updates** | **Download automatically** checks and downloads in the background; on Windows and macOS, with every window closed, it also [installs the update](install-and-update.md) once nothing is going on. **Notify only** shows a **Download update** button when a version is available. **Off** stops automatic checks. You can still check manually in any mode. | Download automatically |
| **Install a downloaded update when you quit** | Under **Automatic updates**. Turned off, an update waits until you press **Restart to update**. | On |
| **Update from** | Where updates come from: GitHub Releases, or a folder holding an installer you built yourself with its `latest.yml`, so you can try a version before it is released. A build made on this computer may come with its own folder, used until you choose another source. | GitHub Releases |
| **Update channel** | Which versions from GitHub Releases to take. **Stable (recommended)** takes each version a day after it is out, if no serious problem was found; **Latest** takes each new version as soon as it is out, when it may still have problems (published as a pre-release first; the same files become the stable release a day later if no serious problem was found). Shown only when updates come from GitHub Releases. | Stable |

### Privacy

| Setting | What it changes | Default |
| --- | --- | --- |
| **Share usage data** | Sends which features and settings you use, how often something fails, and how fast the app runs. Never your conversations or files. [Everything that is sent](telemetry.md). | On, in a release that is set up to send them |

### Settings file

| Setting | What it changes | Default |
| --- | --- | --- |
| **Export** | **Export…** saves your settings and workbenches as one JSON file where you choose, to take to another computer or keep as a copy. | (A button) |
| **Import** | **Import…** reads such a file. It lists each setting that would change, as it is and as it would be, and the workbenches it would add; nothing changes until you press **Import**. | (A button) |

- **In the file:** how the app, chats, terminals and the editor look and work; the agent, model and effort for new sessions; the branch prefix (which may be your name); notifications, updates and keyboard shortcuts; and each workbench's name, color, group and place in the list.
- **Never in the file:** environment variables, commands (those of agents, quick commands, setup and archive commands), the shell and agents you added; accounts, trusted folders and any other folder; permission modes, whether agents may run without asking, and whether programs in a terminal may copy to the clipboard; the phone's access; a model given by a server's address or a cloud account; sessions and conversations. Written into the file by hand, they are not imported either.
- Archived workbenches are not in the file.
- Importing only adds workbenches, with empty panes. One with the name of a workbench you have is not added.
- Before it imports, Oyakata saves your settings to `settings-before-import.json` in its data folder, in place of the one from the import before, and shows where it is. Import that file to put the settings back. Workbenches and terminal themes that were added stay; remove them by hand if you do not want them.
- Keyboard shortcuts are imported only on the same operating system. Settings this version does not know, or cannot use, are skipped and counted.

## Appearance

| Setting | What it changes | Default |
| --- | --- | --- |
| **Theme** | The look of the app: Match the system, Light or Dark. | Match the system |
| **Accent color** | The app's accent color: Default, Blue or Purple. | Default |
| **Diff colors** | The colors of added and removed lines, their counts and the marks on added and deleted files: Red & green, or Blue & orange for those who do not tell red from green apart. A paired phone shows the same ones. | Red & green |
| **Interface density** | The spacing of the app: Standard or Compact spacing. | Standard |
| **Language** | The language of the app's own words: Match the system, English or 日本語. Agents, terminals and conversations are never translated. | Match the system |
| **Interface font** | The font of the app's own text. Empty uses the system font. | System font |
| **Editor font** | The font of the file editor. Empty follows the terminal font. | Follow terminal font |
| **Editor minimap** | Shows the small overview along the side of the editor. | Off |
| **Chat text size** | The size of the text in the chat view: Standard or Large. | Standard |
| **Chat width** | How wide the chat's messages and message box grow in a large window: Standard, Wide, or Full. | Standard |
| **Subscription usage** | Hiding an agent stops usage checks for its accounts, except for the usual account while an active bot needs it for its wake limit. Show the agent again to refresh. Click the bar and choose **Used** (% used) or **Left** (% left). | All shown, Used |
| **Show Bots in the sidebar** | Shows the Bots group with no bot made yet too, with a **New bot** line to start one. Turn it off to hide the group until you make a bot; a group with bots in it stays. | On |

## New sessions

How new sessions start. Agents that only support a terminal always use it.

| Setting | What it changes | Default |
| --- | --- | --- |
| **Agent** | The agent the New session page offers first. If Oyakata detects just one of Claude Code, Codex, Grok Build and Antigravity on first launch, it selects that agent. | Claude otherwise |
| **Start sessions in** | Whether a new session opens as a Chat or in a Terminal. Under **Agents**, each agent with a chat view can have its own choice instead. | Chat |
| **Each agent's Model, Effort and Permissions** | One block per agent (Claude, Codex, Grok Build, Antigravity): the model, the effort and the permission mode a new session starts with. Choose Default to leave each to the agent's own configuration. The choices are the ones the agent itself offers. The model, effort and permission mode you start a session with on the New session page are saved here for the agent's next new session (a change made in a running session is not); a permission mode remembered for the folder comes first, and turning the worktree on is remembered for the folder too. | Default |

### Worktrees

| Setting | What it changes | Default |
| --- | --- | --- |
| **Location** | Where the worktrees of new sessions are created: inside the repository (`.claude/worktrees`), or in a folder you choose, with one subfolder for each repository. For a repository over SSH or in WSL it is always inside the repository, on that machine. | Inside the repository |
| **Branch prefix** | What the branch of a new worktree starts with. A new worktree's branch is the prefix followed by its name. Existing worktrees stay as they are. | `worktree-` |
| **Archive when the pull request is finished** | Archives a session that waits for a prompt once the pull request of its branch is merged or closed. A session whose worktree has changes not committed stays; the files are kept. | Off |
| **Hide detached worktrees** | Leaves the sessions in worktrees with no branch checked out out of the sidebar list. | Off |
| **GitHub API budget** | **Check budget** shows how many GitHub requests (REST, GraphQL, search) remain and when they reset. Needs the GitHub CLI. | (A button; nothing is saved) |

### Setup command for new worktrees

For each project that has a session, a command that runs in a terminal in each new worktree of that project, for example to install dependencies. The command receives `OYAKATA_ROOT_PATH` (the main checkout), `OYAKATA_WORKTREE_PATH` (the new checkout) and `OYAKATA_WORKTREE_NAME` (its folder name).

| Setting | What it changes | Default |
| --- | --- | --- |
| **The command** | The command to run. | Empty (no command) |
| **Start the agent after setup** | Waits for the command to finish before the agent starts. Off, the agent starts right away and may run tests before the setup has finished. Needs a command. | Off |

An agent that waits for the command still waits after Oyakata was closed or restarted. If the command ran on meanwhile, the agent starts as it ends. If it was closed too, the pane says so: run it again, or start the agent anyway.

A repository can carry the command itself, so everyone who works in it shares it. Put an `oyakata.yaml` at the top of the repository:

```yaml
scripts:
  setup: |
    pnpm install
```

The command is used only when no command is set here for the project. Because it comes from the repository, not from you, the first time it would run, and whenever its text changes, the session shows the command and waits: **Run it** allows exactly that text (kept in the app's data folder), **Don't run it** starts the agent without it. The agent waits for an allowed command to finish. It receives the same variables as above.

Claude Code's `WorktreeCreate` and `WorktreeRemove` hooks do not run for the worktrees Oyakata makes: put what they do in `scripts: setup:` and `scripts: archive:` instead.

### Archive command

For each project that has a session, a command that runs in a worktree the app made before that worktree is deleted: when its session is removed, and when archived worktrees are cleaned up. Use it to stop a database or a container started for the worktree, or to keep a copy of something in it. It receives the same variables as the setup command. It does not run when a session is only archived (its files stay), nor in a worktree that was there before its session.

| Setting | What it changes | Default |
| --- | --- | --- |
| **The command** | The command to run. | Empty (no command) |

If the command ends with an error or has not ended after 2 minutes, the worktree is kept and its output is shown: **Run it again**, **Delete anyway** or **Keep the worktree**. With several commands, the shell reports how the last one ended.

A repository can carry this one too, as `scripts: archive:` in its `oyakata.yaml`. It is used only when no command is set here, and it is shown before it first runs and whenever its text changes: **Run it** allows exactly that text, **Delete without running it** deletes the worktree without it, **Cancel** leaves the session as it is.

### Repository preferences

Shown for the projects that have a session. Right-click a project in the sidebar and choose **Project settings** to open this page at that project, or pick the **Project** here, then:

| Setting | What it changes | Default |
| --- | --- | --- |
| **Create worktrees from** | The branch new worktrees of that repository start from. | Use the repository default |
| **Other folders** | Folders beside the project's own that its agents can read and change too. | None |
| **Sidebar badge** | A mark shown beside the project in the sidebar: a Circle, Square or Diamond of a color, or Letters (up to two letters on that color, or one emoji). | None |
| **Default agent** | The agent a new session in that project starts with. | Use the general default |
| **Model, Effort and Permissions** | For the project's default agent, what new sessions there start with. A field left at Default follows the general default. | General default |

The order is: the permission mode last used in that folder, then the project's own, then the general default in **New sessions**. In a project with its own model or effort, the model and effort you start a session with are saved to that project, so they are offered there next time.

#### Other folders of a project

For work that spans repositories, such as a website and its server, add the other folders to the project you start from.

![Repository preferences, with Other folders and its Add folder button](images/project-other-folders.png)

1. Open **Settings** (Ctrl+,) and choose **New sessions**. Scroll to **Repository preferences**.
2. Next to **Project**, choose the project you start from.
3. Under **Other folders**, choose **Add folder…** and pick each folder.
4. Start a session in that project. Its agent can read and change the other folders too.

A session still starts in the project's own folder; each agent is given the others by its own option when it starts, so a change here applies the next time a session starts or restarts.

- Oyakata asks once whether you trust a folder before adding it. A folder that is not trusted, or not there, is not given to an agent; the lower left of the pane shows how many were given and how many were not.
- A new worktree is made in another folder's repository only when you trust the repository itself, not just one folder in it. Otherwise the agent works in the folder where it is, and Oyakata says so.
- To see an added folder's files and changes, and to commit, push or open a pull request there, choose it at the top of the sidebar at the right. **All folders** shows the changes of all of them together.
- A folder that holds repositories and is in none itself, such as `shop` with `web` and `api` in it, needs nothing added: the Changes tab shows those of each repository in it (up to 20, at most two folders down), and each can be chosen there. A new worktree is made only when you start in one of those repositories.
- In the sidebar, a session with a worktree in several repositories shows how many of them have a pull request for its branch, such as 1/2. Auto-fix and the notices about checks follow the pull request of the project's own repository.
- A session started in a new worktree on a new branch gets one in each other repository too, with the same name and branch; if one cannot be made, none is. This also holds for a repository, or a project, opened through a link. They are removed with the session, after the same questions about changes. A setup command runs only in the session's own. Another session started in that worktree works in the same ones, and takes none of them away when it is removed.
- When the repositories are all in one folder, such as `dev` with `web` and `api` in it, their worktrees are put side by side in `dev/.worktrees/<name>`, so `../api` works from inside them too; with **Location** set, they go in that folder instead. The new session page says where.
- Folders that are in no repository, or whose repository has no commit yet, are changed where they are. So are all the others when the worktree is on an existing branch or a pull request's.
- Claude Code also reads the `CLAUDE.md` of these folders. Codex can write in them in the Workspace permission mode, besides the `writable_roots` in your own Codex settings.
- Grok Build can be given them in a terminal, not in a chat. OpenCode and other agents get them in a chat if they say they support it.

## Agents

The command each agent starts with, as you would type it in a terminal, with any arguments (such as `--model`). Leave it empty for the default.

| Setting | What it changes | Default |
| --- | --- | --- |
| **Allow agents to run without asking** | When off, the modes that never ask (Bypass permissions, Full access) are not offered, and a session started by another session cannot use them. Sessions already running in one keep their mode. | On |
| **Agent status hooks** | Lets Claude Code and Codex report whether they are working, need approval or are waiting for you. When off, status is estimated from terminal activity. Applies to terminals started after the change. | On |
| **Messages sent while an agent works** | What Enter does with a message typed while an agent works. **After the turn** keeps it until the turn ends, and you can edit, move or cancel it until then. **Into the turn** hands it to the agent now, to read in the turn under way: Claude Code reads it after its current step, and Codex adds it to the turn. **Per agent** keeps each agent's own way: Claude Code's messages wait, and Codex's go into the turn. Ctrl+Enter does the other for that message. Agents that take one turn at a time (Grok Build, Antigravity and the like) always wait, and Ctrl+Enter stops their turn to send. A message never goes into a terminal asking for your answer. | Into the turn |
| **Compact idle Claude conversations** | Compacts a Claude Code conversation over 200,000 tokens that has waited nearly an hour, before its cache expires, so the next turn does not read it all again. | On |
| **Continue chats when the usage limit resets** | When a usage limit stops a Claude Code or Codex chat, asks its agent to carry on once the limit is lifted, one chat at a time, without choosing it in each chat. Applies to chats stopped after you turn it on; for one already stopped, choose **Continue when it resets** in the chat. After continuing three times in a row without a message from you, a chat waits for you. | Off |
| **Continue interrupted work after a restart** | After Oyakata or the computer restarts, asks each agent that was in the middle of a turn to carry on, one at a time. An agent that had ended its turn and was waiting for work it left in the background (a command, a subagent) is told that this work stopped, so that it can start again what it still needs; one that was only watching for something (a monitor) is not. This counts toward your plan, as any message does. When off, no agent is asked or told, those still waiting for their turn included, and the sessions that were cut off are marked unread. An agent that worked on through the restart, as when Oyakata restarts to update, is not asked, and its background work goes on too. | On |
| **Suggest the next message in Claude Code chats** | Shows the message Claude Code predicts you may send next, faintly in the empty message box; Tab or → puts it in the box. It asks for a short extra request after each reply, which counts toward your plan. Applies when a chat starts. | On |

For each agent (Claude Code, Codex, Grok Build, Antigravity) there is a row with:

- **the command it starts with.** Empty uses the agent's usual command (shown in the box).
- **Check again**, which looks again at whether the agent is installed and signed in.
- A note when a newer release of Claude Code, Codex or Antigravity is out, with the command to type in a terminal (`<command> update`) and a button that copies it. The same note, with an **Update** button that opens a terminal with the command typed, shows when you choose the agent on the New session page. Nothing is updated unless you press Enter in that terminal.
- **Show on the New session page**, to leave out an agent you do not use.
- **Accounts** (Claude Code and Codex), to run sessions with another account beside the usual one: a name, and the full path of a folder of its own (`~/` is your home folder), made if it is not there. The CLI keeps that account's sign-in, settings and conversations there. Sign in once, with the CLI's own command: **Sign in** on the account's line, or on the New session page with the account chosen, types it in a terminal for that account and leaves Enter to you. Choose the account on the New session page. Each project remembers the account you last chose for the agent, and offers it again. A scheduled task has an **Account** list of its own, and so does the New session page on [your phone](phone.md). The usage bar shows its limits beside the usual account's. **Remove** takes it off the list; its folder and conversations stay, and sessions started with it go on using it. The MCP servers shown under **Project tools** are the usual account's.
- **Environment variables**, one `NAME=value` a line, that new sessions of that agent start with. They are saved as plain text: keep secrets such as API keys out. Lines pasted from a `.env` file lose `export`, the quotes around a value and a comment after it (`#` with a space before it); a value of several lines is left out. Typed by hand, a value is taken as it is, quotes too. The box names the lines it does not use, and keeps at most 64 lines. Sessions on another machine do not get them: see [Environment variables there](another-machine.md#environment-variables-there).

**Shell** has a row of its own, with only the shell and arguments that Shell sessions run and, on Windows, **Shell preset** (System default, Windows PowerShell, Command Prompt, and WSL and Git Bash when found). Agents keep starting in the default shell. Shell is always shown on the New session page.

**Other agents** (folded away) lists other well-known agent CLIs: the command each starts with, and whether it is found on this computer. Once found, they appear on the New session page. Many run only in a terminal. One that can also chat, such as GitHub Copilot or OpenCode, has **Start sessions in** too once found, with **Chat** or **Terminal**. **Add your own** adds a program of your own, with a name and the command it starts with (up to 12); **Remove** takes it away again. For one that speaks the Agent Client Protocol, **Chat command (ACP, beta)** in its row takes the command line that starts it so (such as `mytool acp`); it can then also start as a chat. See [Supported agents](agents.md#an-agent-that-is-not-listed).

Under **Project tools**, choose a **Session folder** and select **Show project tools** to see the MCP servers (`.mcp.json`), skills and plugins the folder declares. The agent decides which entries it loads. For Claude Code, **Check servers** starts the servers to check their status and shows actions such as **Sign in** and **Remove** where available. Use **Add a server** to set up another one, for chats you start after that.

For Codex, **Show servers** lists its servers without starting them. **Turn off**, **Remove** and **Add a server** ask Codex itself to change your own settings (`config.toml`), so a change holds in every folder, from the next session you start or resume. Give only the names of environment variables: Codex reads their values when it runs. A server set up in the project's `.codex/config.toml` has **Open file** instead.

Each account of an agent has its own servers. Once you have added one, **Account** chooses whose servers are shown and changed: at first, those of the account a new session in the folder would use. Before you add a server, the line above **Add server** names the account that gets it; one for everyone on the project is for every account.

Below them, the folder's instruction files are listed to open:

- `AGENTS.md`, `CLAUDE.md`, `CLAUDE.local.md` and `GEMINI.md` in the project (a missing `AGENTS.md` or `CLAUDE.md` has **Create**, which makes an empty file);
- the files for every project in your home folder (`~/.claude/CLAUDE.md`, `~/.codex/AGENTS.md`, `~/.gemini/AGENTS.md`);
- the `MEMORY.md` Claude Code keeps for the folder.

A file of the project opens in Oyakata's own editor when a session of that folder is open; the others open as a link to a file does.

## Phone

**Open Oyakata on the phone** serves your sessions to the phone's browser, which can keep it on its home screen. It is served on this computer only, and the phone reaches it through Tailscale in your own tailnet; nothing is served while it is off (default: off). The page shows whether Tailscale is installed and running, and **Serve over Tailscale** / **Stop serving**; it needs HTTPS certificates turned on in Tailscale's admin console. **Show a pairing code** gives a QR code, valid once for 10 minutes, to scan with the phone's camera, and **Copy link** under it copies the same as a link, to [open it on another computer](phone.md#open-it-on-another-computer) of yours; **Paired devices** lists what is paired and lets you remove one. While Tailscale cannot serve the page, a link leads to the guide, and coming back to the window looks at it again. While the phone page is open, **Keep computer awake** (the same setting as under **General**) is here too: a computer asleep cannot be reached from the phone.

Where a relay is set up on this computer (a `relay.json` in the app's data folder, with the relay's address and an invitation it takes), **Reach it through the relay too** lets a phone reach the page from anywhere, without Tailscale (default: off; nothing is shown where no relay is set up). While the page is open, the app keeps one connection open to the relay, and the page says whether it is connected, how many phones are through it, and why the relay refused if it did. What passes is encrypted between the phone and this computer, and the relay cannot read it. While the relay is connected, **Show a pairing code** gives a QR code for the relay's page instead of the Tailscale address.

## Terminal

| Setting | What it changes | Default |
| --- | --- | --- |
| **Terminal URL clicks** | What a click on a web address in a terminal does: Show link actions, Open directly, or Require Ctrl or Command. | Show link actions |
| **Terminal text size** | The size of the text in terminals, from 10 to 22 px. | 13 px |
| **Terminal color theme** | The colors of terminals: Match the app theme, Light, Dark, Midnight blue, or a theme you import (**Import theme…** takes a Ghostty theme file or a Warp YAML theme; **Remove theme** deletes an imported one). | Match the app theme |
| **Terminal font** | The font of terminals, a list of fonts of which the first one found is used. | Cascadia Mono, Consolas, Menlo, monospace |
| **Terminal line spacing** | The height of a terminal line as a multiple of its text, from 1.0 to 2.0 in steps of 0.1. | 1.0 |
| **Terminal padding** | The space around a terminal's text, from 0 to 24 px in steps of 4. | 0 px |
| **Terminal cursor** | The shape of the terminal cursor (Block, Bar or Underline), and whether it blinks (**Blink**). | Block, blinking |
| **Bold text in bright colors** | Use brighter versions of the eight base ANSI colors for bold text. | On |
| **Terminal scrollback** | How many lines each terminal keeps to scroll back to: 5,000, 10,000, 25,000 or 50,000. More lines use more memory. | 5,000 lines |
| **Terminal clipboard** | Lets programs in a terminal copy to the clipboard (OSC 52). Editors, tmux and agents copy this way. They can never read the clipboard. | On |
| **Japanese yen key** | macOS only. Sends a backslash when the yen key is pressed in a terminal. | Off |

## Browser

| Setting | What it changes | Default |
| --- | --- | --- |
| **Open web links in** | Where a link from a chat or a terminal opens: the System browser or the Built-in browser. Until you choose one here, the first press on a web link in a chat asks which. To use the other one for one link, Shift+click it in a chat, or Ctrl+Shift+click it in a terminal (Command+Shift+click on macOS). | System browser |
| **Browser user agent** | How the built-in browser names itself to sites: Native, or Chromium. | Native |
| **Default zoom** | The zoom pages open at, from 25% to 500%. A page you zoom keeps its own, and Ctrl and `0` brings it back to this. | 100% |
| **Memory Saver** | Free memory after a tab has been out of view for 1, 2, 4, 8, 12 or 24 hours, or choose Off. Tabs stay loaded if they have edits, data in session storage (`sessionStorage`), audio or video playing or paused partway through, downloads, an agent, developer tools or back and forward history. | 4 hours |
| **Browser profiles** | Extra profiles for the built-in browser, each with its own cookies and site data (to sign in to a site as two people). **Add profile** names one; **Remove** deletes it and what it kept. **Profile for new tabs** is the one new tabs, and the tabs agents open, use. A tab's profile can be changed from its **⋯** menu. With none added, the browser works as before. | No extra profiles |
| **Browsing data** | **Clear browsing data…** lets you remove recent local page suggestions across workbenches by last visit (last hour, 24 hours, 7 days or all time). **All time** also includes undated suggestions and lets you select cookies, cached images and files, or site data across all built-in browser profiles. Clearing cookies or site data may sign you out. | All time, nothing selected |
