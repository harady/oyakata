# Working on another machine

An Oyakata session can run in a folder on a computer you reach over SSH, or in a WSL distribution on this one. The agent and its commands run there, and you follow it here like any other session.

> **Beta.** Checked so far: terminals, and Claude Code and Codex chats, on Linux (over SSH and in WSL), and on Windows and macOS (over SSH); and chats of an agent that speaks the Agent Client Protocol (ACP), in the same places. The chats were checked with programs that stand in for the agents, once with a real OpenCode, on Linux over SSH and in WSL, and once with a real Claude Code signed in on a Windows machine over SSH; not yet with a real Claude Code on Linux, on macOS or in WSL, nor with a real Codex signed in there. What cannot be done there yet is in [What does not work there yet](#what-does-not-work-there-yet).

To see the sessions the Oyakata on another computer already has, open that computer in a tab instead: see [Open it on another computer](phone.md#open-it-on-another-computer).

## What you need

- Linux, macOS or Windows on the other machine (x64 or arm64).
- For SSH: a connection that works in a terminal of yours, as `ssh name`. Oyakata uses your own `ssh` and its settings, and never asks for, keeps or sees a password or a key.
- For a Mac: Remote Login turned on, as in [For a Mac](#for-a-mac) below.
- For a Windows machine: its OpenSSH server, set up as in [For a Windows machine](#for-a-windows-machine) below.
- For WSL: a WSL 2 distribution whose first setup is done.
- Your agent (`claude`, `codex` and so on) installed and signed in on that machine. Its account and settings there are used. The command, variables and account set for it in Oyakata's settings are for this computer, and are not sent there.

## Choose a folder there

1. On the **New session** page, open the folder list and choose **Folder over SSH or in WSL…**.
2. Choose a name. The list shows the hosts in your `~/.ssh/config` and your WSL distributions, each marked **Running** or **Stopped** when WSL says so. A stopped one starts when you connect to it, which takes some seconds. You can also type an address, as `user@host`. For a port, a key or a jump host, give the computer a name in `~/.ssh/config`.
3. The first time, Oyakata says what it puts on that machine. Nothing is put there until you agree.
4. Open folders until you are in the right one, or type its path, and choose **Use this folder**. On a Windows machine, **Up one folder** from a drive lists the drives.

A folder in WSL can also be given by its path as Windows writes it, such as `\\wsl.localhost\Ubuntu\home\me\app`: choose it with **Choose a folder…** on the New session page, or type it where the SSH address or the folder's path goes. Oyakata does not start a stopped distribution for that until you press **Connect**. One that WSL does not have, or that is of WSL 1, is refused.

The folder is in the list of recent ones the next time, with the machine's name.

The agents that run as a chat on this computer run there as a chat too, or in a terminal; the others start in a terminal there. On a Windows machine, a chat runs an agent installed with npm, with pnpm or with its own installer; one started by a command file that does more than start it (written by hand, say) starts in a terminal there. Before a chat starts in a folder there for the first time, Oyakata asks whether you trust it.

An agent you added in Settings runs there by the same command, or by its **Chat command** as a chat, so its program has to be on that machine. The environment variables set for an agent in Settings stay on this computer: set those it needs on that machine. A command in which Oyakata recognizes an API key is not sent, and the session says so.

Files and pictures you attach to a message, or drop on the terminal, are sent to that machine first, and the agent is given the path they have there. A file can be up to 100 MB; a folder of this computer cannot be sent, and the box says so when you drop one.

If the agent is not installed or not signed in there, the page says so and offers a terminal on that machine with the command typed. You press Enter.

### Clone a repository there

Open the folder the repository should go in, as above, then choose **Clone from URL…** beside **Use this folder**, and enter its https or ssh address. For WSL, you can also choose **Clone from URL…** in the folder list and give the folder by its path as Windows writes it.

The Git installed on that machine makes the clone, with its own sign-in to the repository; nothing of a sign-in on this computer is used. Git never asks a question there: when it cannot sign in, its own message is shown, and you sign in on that machine first. **Cancel** takes away what was cloned so far, and so does a lost connection.

### Environment variables there

What a session there needs, such as the address of a proxy or the folder of an SDK, is set on that machine:

- **On Linux and in WSL**, in the file your login shell reads, as `export NAME=value`: `~/.profile` for bash (`~/.bash_profile` when there is one), `~/.zprofile` for zsh. bash reads `~/.bashrc` for this only where that file runs it, as Ubuntu's does.
- **On Windows**, for your user, with Windows' own **Edit environment variables for your account**.

A terminal on Linux or in WSL reads that file each time, so the next session has a change. For chats, and for every session on a Windows machine, Oyakata reads the variables each time it connects to that machine: quit Oyakata and open it again after a change, and what you start from then on has it. A chat that kept running there has it once you restart that chat. A connection that was lost and made again does the same, unless your shell there takes more than five seconds to start: then the variables from before are used.

## Work in a worktree there

For a folder in a Git repository there, the worktree menu of the New session page lists the repository's worktrees on that machine, and **New worktree** makes one with that machine's git, on a new branch, on one that is there, or on that of a pull request. It asks first whether you trust the repository, and for a pull request from a fork, whether you trust that too.

What you trust counts for that machine. When another one answers to the same name after Oyakata has started again, such as one set up anew, Oyakata asks about its folders again, and about the commands its repositories carry.

The setup command of the project, from the settings or the repository's `oyakata.yaml`, runs in the new worktree in your own shell on that machine, and the archive command runs there before the worktree is deleted. One that the repository carries is shown and asked about first, as here.

Removing the session deletes the worktree made for it, with the same questions as here about what would be lost. When Oyakata cannot connect to that machine, you can remove the session alone; the worktree stays there, and Oyakata says where. It also stays when another session there works in it, by any path to it, or when that cannot be told.

When the worktree of a session is no longer there, its pane says so instead of starting elsewhere. **Recreate it** makes the worktree again on that machine, on its branch.

**Clean up archived worktrees** lists the ones Oyakata made there too, each with its machine, and keeps them for the same reasons as those here. For a machine that is not connected it says how many are there, and **Connect** lists them. When the connection is lost on the way, it names those that may be left.

## Run a scheduled task there

Choose a folder there in the task's folder list: those your sessions used are listed under their machine, and **Folder over SSH or in WSL…** picks another. You are asked whether you trust the folder as you save the task. Where the task has no permission mode of its own, its agent is told the one the list names as the default.

When the time comes, Oyakata connects by itself. While the machine cannot be reached, the run waits: a notification says so once, and the task shows it with a **Connect** button. It is tried again every five minutes for an hour, then every half hour, and it starts once the machine is reached. If the next time comes first, only the later run waits. A run past the task's catch-up time is skipped: a notification says that it did not run, once for a whole night of them, and the history says why. News of a pull request the task waits for is kept in the same way: all that came meanwhile goes in one run.

## Move a chat to another machine

A Claude Code or Codex chat you began on this computer can go on over SSH or in WSL. The repository has to be there already, with a session of yours in it, so that Oyakata knows the folder.

1. Right-click the chat's tab and choose **Change working location…**.
2. Under **A new worktree on another machine**, choose the project there.
3. Read what is sent and what is not, and choose **Send and move**.

What is sent:

- The conversation: of Claude Code its record, of Codex [what was said and run in it](#a-codex-chat-there). It also holds what the agent read in files and what commands printed, so send it only to a machine you trust.
- The commits that are not there yet, pushed or not, with every file in them. The list shows their titles, so look at one you never pushed before you send it.
- Your uncommitted changes, new files included. They are uncommitted there too, and none of them is staged.

What is not sent: files Git ignores, such as `.env` (one that was committed once and is ignored now goes as deleted), repositories inside this one, and any sign-in. The agent there uses its own. The files a `.worktreeinclude` names are copied from the repository there.

A move that fails takes back what it made and sent there, and the chat goes on here. When the connection is cut at that moment, that machine takes away the worktree itself (in WSL it may be left), and what was sent is removed there after a later start of Oyakata that reaches it.

The chat goes on in a new worktree there, on the branch of the same name. When a folder there has that branch checked out, it gets one with a number after it. The tab, the title and the row in the sidebar stay, and the row names the machine, as that of every session on another machine does. Nothing here is changed: the folder, its changes and the conversation's record stay as they are.

It is not moved, and Oyakata says why, when:

- the branch of the same name there has commits that are not here;
- a merge or a rebase is under way here;
- a submodule, or a file kept with Git LFS, has changes that are not there;
- the conversation or the changes are larger than 100 MB;
- the agent is not installed or not signed in there, or Codex there is too old to be given a conversation.

After the move, the chat cannot be taken back to before a message sent here together with its files, and the records of its subagents are not there. The original conversation is still in the history here.

### A Codex chat there

Codex cannot open the record of a conversation from another machine. So Oyakata begins a new conversation with the Codex there and gives it what was said and run in this one: your messages with their pictures, the replies, and the commands with their output. It reads there that all of it arrived before the chat moves; if not, the chat stays here and what was begun there is deleted.

- What the model thought is not given: only the account and the model it came from can read it. Neither are the pictures Codex made.
- Of a conversation that was compacted, only the messages from before that are given, the latest ones when there are many. The dialog says so.
- No model is asked anything until you send a message there. When the model there refuses it, the chat shows why in Codex's own words, and a line above the message box leads back: choose another model, or [move the chat back](#move-it-back-to-this-computer). The original conversation is still in the history here too.
- Moved back, it goes the same way: the Codex here begins a conversation and is given what was said and run, there and before.

### Move it back to this computer

A chat you moved there can come back, with what was done there. One you began there stays there.

1. Right-click the chat's tab and choose **Change working location…**. The project it left is chosen already; you can choose another folder of the same repository.
2. Read what is fetched and what is not, and choose **Fetch and move**.

It always comes back to a new worktree. The folder it once left is not touched, even when nothing changed in it since, and the one on the other machine stays as it is too: Oyakata says where both are once the chat is back. When a folder here has the chat's branch checked out, or that branch has commits of its own here, the new worktree gets one with a number after it, such as `fix-login-2`.

The commits that are not here yet come along, and so do the uncommitted changes, still uncommitted. Files Git ignores there do not. The same limits hold as on the way there, with the merge, the submodule and the Git LFS file looked for there. A move that fails takes back what it made here, and the chat goes on there.

When its agent has [more than one account](features.md#accounts-and-defaults), the chat goes on with the one it had before it left. Where that is no longer in the settings, it is the one last chosen in the project. The dialog names it.

When you no longer need the folders it was in, tidy them up yourself, after a look at whether something was changed there since:

- The worktree on the other machine: run `git worktree remove <folder>` in the repository there. Git refuses while it has uncommitted changes; `--force` deletes them with it.
- The folder here, when it is a worktree: the same, in the repository here. When it is the project's own folder, keep it, and discard the old changes in the **Changes** panel.
- A branch left over: `git branch -d <branch>` deletes it only when nothing in it would be lost.

A Claude Code chat is shown whole, from before it first left; a Codex chat shows what [went along](#a-codex-chat-there). To show a Claude Code chat whole, Oyakata keeps the record it came back with, at most 100 MB, in its own data on this computer. Once you removed the session, it stays another 30 days and is then removed when Oyakata starts.

## See the files there

The **Files** panel lists the files of a session's folder there, with what git there says of each, and follows what the agent changes. A file opens in the editor and a picture in the viewer, from the list, or from a link in the chat or the terminal. They are read on that machine, only inside the session's folder and only while it is connected.

Edit a text file as you would one here: it is saved on that machine, by itself or with Ctrl+S. If the agent changed the file meanwhile, nothing is written until you choose which text to keep. If the connection is lost, your edits stay in the editor; once that machine is connected again, Oyakata looks at the file there before it saves them.

Right-click the list to make, rename or delete a file or folder, as here. What you delete there is gone for good: it does not go to a trash, and Oyakata says so before it asks. Files cannot be dropped into the list there, nor images into a Markdown file. PDF, sound and video files, and previews of web pages, are not shown.

`@` in a message, **Ctrl+P** and **Ctrl+Shift+F** look for files there too, while that machine is connected.

To have a file on this computer, right-click it and choose **Download…**, or use the button its tab shows when it cannot be opened, and pick where it goes. How it goes on shows below the list, up to three files at once from one machine. It gets its name only once it is whole: if you cancel it, the connection is lost or you quit Oyakata, nothing of it is left. Files are downloaded one by one, not a folder as a whole.

To work on the folder in an editor of this computer, right-click the session and choose **Open in**, then VS Code, VS Code Insiders or Cursor. The editor connects to the machine by itself, with its own extension for SSH or WSL, and asks for that when it is missing. A folder in WSL also opens in **File Explorer**. For one file, right-click it in **Files**, or where a chat or terminal names it, and choose **Open in VS Code** (or the others): it opens at the line named. **Attach to chat** there puts the file's path in the message, for the agent to read it where it is.

## See what changed there

The **Changes** panel shows what changed in a session's folder there, as it does for one here: the files, their diffs and images, and the comparison with a branch or a commit. A note on a line goes to the agent there. The changes are read on that machine, with the git installed there, and only while it is connected.

Stage, discard, commit, push, pull and switch branches from the panel too. They are done on that machine, with its git, its hooks and the sign-in that git has there. If the connection is lost before the answer comes, Oyakata says so and does not repeat it: look at the changes again first.

**Create pull request** is made on GitHub from this computer, with the `gh` you signed in to here; push the branch first. The dialog names the repository it goes to, and it is made in no other. Its description starts empty there, also when the repository has a template.

Publishing a new repository to GitHub and drafts of a message by an agent are not in the panel for a folder there yet.

## See its pull requests

A session in a worktree there shows the pull request of its branch, with its checks and comments, as one here does. You can merge or close it, review it, and link another one to the session. All of this is done from this computer, with the `gh` you signed in to here: that machine is only asked which repository its folder is of, and needs neither `gh` nor a sign-in to GitHub.

**Fix failing checks** and **Auto-fix** give the agent there what GitHub says of the pull request, and a session that starts from one tells that machine its branch. The first time, Oyakata names the repository and asks whether that may go to that machine. It asks again when the folder there turns out to be of another repository, and sends nothing until you answer.

## Open a page served there

When a session there starts a server and names its address, such as `http://localhost:3000`, open the link in its terminal or chat as you would any other. Oyakata leads a port of this computer to that one, over SSH, and opens the page here. Nothing is led here until you open such a link.

- The port here has the same number when it is free, and another one when it is not. It answers to this computer only.
- It stays open until you quit Oyakata, or remove the last session on that machine. After that, a page still open in a tab needs its link opened again.
- When no server answers at that port there, Oyakata says so instead of opening the page.
- A command there that signs you in may end at a page of its own: its link names `http://localhost` or `http://127.0.0.1` and a port as where the browser goes back to, as `codex login` does. Open that link in its terminal, and the browser gets back to the command there. The same port here leads there until you are signed in, for 10 minutes at most. When another program here uses that port, Oyakata says so and does not open the page.
- That connection also makes the forwards your `~/.ssh/config` names for the machine, such as `LocalForward`. One that is already in use does not get in the way.
- If the page does not open and Oyakata names `AllowTcpForwarding`, that machine's SSH server is set to let no port through. Only its administrator can change this.

## For a Windows machine

Windows has an SSH server of its own, which is off until you turn it on. An administrator of that machine does this once:

1. Install **OpenSSH Server** and start its service, as in [Microsoft's guide](https://learn.microsoft.com/windows-server/administration/openssh/openssh_install_firstuse). Set the service to start automatically, or it is off after a restart.
2. Put your public key there. For an ordinary user it goes in `.ssh\authorized_keys` in their home folder. For an administrator it goes in `C:\ProgramData\ssh\administrators_authorized_keys` instead; see [Microsoft's guide to keys](https://learn.microsoft.com/windows-server/administration/openssh/openssh_keymanagement).
3. From this computer, run `ssh user@host` once in a terminal. When it opens without asking for a password, Oyakata can connect too.

The machine has to be awake: a computer that goes to sleep cannot be reached, and its sessions stand still until it wakes.

## For a Mac

A Mac has an SSH server of its own, which is off until you turn it on. On that Mac:

1. Turn on **Remote Login** in System Settings, under **General** > **Sharing**, and let your user in. See [Apple's guide](https://support.apple.com/guide/mac-help/mchlp1066/mac).
2. Put your public key in `~/.ssh/authorized_keys` there.
3. From this computer, run `ssh user@host` once in a terminal. When it opens without asking for a password, Oyakata can connect too.

The Mac has to be awake: one that goes to sleep cannot be reached, and its sessions stand still until it wakes.

A program started over SSH cannot read what the Mac's Keychain keeps, and [Claude Code keeps its sign-in there](https://code.claude.com/docs/en/authentication). So an agent you signed in to on the Mac's own screen may be said not to be signed in. Sign in again in the terminal the page offers. Oyakata does not read the Keychain.

macOS may keep some folders, such as Documents, from programs started over SSH. **Allow full disk access for remote users**, in the settings of Remote Login, lets them in.

This was checked on macOS 26 with Apple silicon, with programs that stand in for the agents. A Mac with an Intel processor and a real sign-in there are not checked yet.

## The `oyakata` command there

A session there can use a few `oyakata` commands, and they reach only the sessions on the same machine:

- `oyakata session rename` and `oyakata session note`, for the session itself;
- `oyakata status` and `oyakata session list`;
- `oyakata session send`, with the message in the command.

The sessions on this computer and on other machines are not listed there, and cannot be sent to from there: the name of one is answered as a name no session has. Any other command is refused there. Run `oyakata help` there to see what it can do.

On Linux, macOS and in WSL, the agent a terminal runs has the command, and the commands it runs. On Windows, PowerShell in the terminal has it, and so does Git Bash, which Claude Code runs its commands in.

## What does not work there yet

- **Continue in terminal** for Antigravity and OpenCode. It uses a copy of the conversation made on this computer.
- A session there cannot read a conversation: `oyakata session read` and `oyakata session send --wait` are refused there.
- Of the chats there, Claude Code has the `oyakata` command, and Codex has it on Linux, macOS and in WSL. On Linux, macOS and in WSL, a shell started on its own there does not have it, and on Windows, a program a PowerShell starts (as Codex runs its commands) does not find it. Where the profile sets `PATH` anew (as Debian's does), a login shell there finds it as `"$OYAKATA_CLI_BIN/oyakata"`.
- Only Claude Code and Codex report their status through hooks there: Claude Code in a chat or a terminal, Codex in a terminal. For other agents in a terminal there, the status comes from what they do and print.
- `oyakata session new` starts a session there when a session on this computer runs it (see [cli.md](cli.md)). Bots start sessions on this computer only. So a folder in WSL chosen for one is refused, as it is for a session whose folder is gone.
- A scheduled task there has no check before each run, and a shell command there is not run in the background: both are for folders on this computer.
- A phone starts a session only in a folder there that you trusted and used before, and not in a new worktree. If the computer cannot be reached then, nothing is started and the phone says so.
- On a phone, and in the tab of [another computer](phone.md#open-it-on-another-computer), the changes and files of a session there can be read while that machine is connected. Its pull request is not shown there, and nothing can be committed: use the computer Oyakata runs on.
- The model menu lists what Codex there offers, once that machine is connected. For Claude Code it has the newest model of each family; for the others, type a model's ID under **Other model**.
- The Changes panel does not open a file there, so **Compare and resolve** is not offered for a merge conflict. **Ask agent to resolve conflicts** is there. To open a file, use the **Files** panel.
- **Inline Git blame** in the editor.
- A chat waiting for a usage limit goes on at the reset time. When the limit is lifted sooner, only chats on this computer go on early.
- **Usage by session** counts what sessions there used only while that machine is connected: opening the breakdown does not connect to it. Until it is connected again, what was counted last is shown, with the time.
- Files dragged from this computer cannot be dropped into the Files panel there.
- On a Windows machine where you are not an administrator, sessions left running there by Oyakata 0.2.7 or earlier keep that version's way of ending: an agent can run on after you stop or remove its session. Once Oyakata connects while no session runs there, or that machine restarts, this no longer applies.
- A new worktree there goes in the repository's `.claude/worktrees` folder, whatever folder the settings name.
- The list that `#` opens in a message, of a repository's issues and pull requests, is for folders on this computer.

## When it cannot connect

The page shows what `ssh` answered. **Try it in a terminal** opens a terminal with the `ssh` command typed, where it can ask you what it needs, such as a password or whether you trust a new computer. Oyakata itself connects without asking anything, so a computer that wants a password each time needs a key, or a key kept by an SSH agent.

## When the connection is lost

Over SSH, Oyakata connects again by itself. Meanwhile the session says **Reconnecting…**, on your phone too, and does not count as ended. Once the machine is back, what still runs there goes on where it is: a terminal, or a chat with Claude Code or Codex in the middle of its turn. What you type in a terminal meanwhile reaches it once it is back; when that takes more than 30 seconds, it is not sent, and a line over the terminal says so.

- It tries after 1, 2, 5, 10 and 30 seconds, then every minute, and stops after 10 minutes. **Restart** tries at once.
- It also tries at once when the computer wakes or has a network again, even after it stopped at 10 minutes. After a sleep it can take a minute until ssh notices that a connection is gone.
- It starts no agent and sends no message again. A session that ended there meanwhile shows **Restart**. So does a chat with any other agent: that agent may still work there, and is ended when you press **Restart**, or when the next run of its scheduled task starts.
- It stops at once when the machine turns it away, such as for a key it does not take. The session then says what to put right before you press **Restart**. When the machine's host key has changed, neither Oyakata nor **Restart** connects until you have updated the old key in `known_hosts`.

These are not connected again by themselves, as connecting could ask you something, or start what you stopped. **Restart** in one session connects, and the others there come back with it:

- a machine whose SSH settings use `ProxyCommand` or a jump host (`ProxyJump`);
- a machine you sign in to with a key on a device, such as a security key;
- a machine whose SSH settings name an `IdentityAgent`, as password managers have you do: it may ask you before it lends a key;
- a distribution of WSL.

A session you remove meanwhile ends there the next time Oyakata connects to that machine.

A connection can also be held up for a while before it counts as lost. A message sent then says that it is not known yet whether it arrived. It goes on its way when the connection does; if it does not show in the chat within a minute and a half, or the connection is lost first, you can put it back in the box and send it again. Sent again after a minute and a half with the connection still held up, it can arrive twice.

## When sessions there end with the connection

Sessions run on when the connection is cut, except on a machine set to end all a person's programs when they sign out. macOS, Windows and most Linux distributions are not set so. To see it on Linux, run this there:

```bash
busctl get-property org.freedesktop.login1 /org/freedesktop/login1 org.freedesktop.login1.Manager KillUserProcesses
```

`b true` means that it is. Only an administrator of that machine can change it, with `KillUserProcesses=no` in `/etc/systemd/logind.conf` and a restart of the machine.

## What Oyakata puts there

It makes one folder, `.oyakata` in your home folder, of about 130 MB (95 MB on Windows). It holds Node.js, the program that runs the sessions, and what belongs to those sessions, such as the files you attached. What belongs to a session goes some time after you remove the session in Oyakata. It installs no service and needs no administrator rights. Node.js is downloaded to this computer from nodejs.org, checked, and sent over the same connection: about 60 MB the first time, which takes some four minutes on a line of 2 Mbit/s. An update of Oyakata sends its new parts, and those nothing has used for a month are removed.

To remove it:

1. End the sessions on that machine, by removing them in Oyakata. The folder holds the program they run in, so do this first.
2. Quit Oyakata.
3. Delete `~/.oyakata` on that machine. Your projects, and the agents' own settings and conversations, are not in it.
