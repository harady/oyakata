# Using Oyakata from your phone

With Oyakata running on your computer, you can read an agent's chat, answer its permission prompts and send a message from your phone's browser, and get a note when an agent finishes or needs you. Setting it up takes a few minutes, once. Names in bold are the ones the app shows.

Your phone does not connect to a server of ours. Oyakata keeps running on your computer and serves its page to your phone through [Tailscale](https://tailscale.com), a private network between your own devices. Only devices signed in to your Tailscale account reach it, and it is never on the internet. (An optional relay can replace Tailscale where one is set up; see [Settings → Phone](settings.md#phone).)

## What you need

- Oyakata running on the computer. It is the computer that does the work; the phone only shows it.
- Tailscale on the computer and on the phone (Google Play or the App Store), both signed in with the same account.
- A look at the computer's name in Tailscale first. If it holds your real name or anything else private, change it under **Machines** in Tailscale's admin console before the next step, which puts it into public certificate logs for good. Only the name is published: nobody gets access to the computer by it.
- **HTTPS Certificates** turned on, once, in the same admin console (under **DNS**). The phone's browser needs HTTPS to open the page. See [Privacy](privacy.md#the-phone-page).

## Connect

1. On the computer, open **Settings → Phone** and turn on **Open Oyakata on the phone**. While it is off, nothing is served.
2. Choose **Serve over Tailscale**. The page shows the address Oyakata serves in your tailnet. If Tailscale is not installed, not running or missing HTTPS certificates, the page says so here.
3. Choose **Show a pairing code**. A QR code appears. It works once, and for 10 minutes; five wrong tries end it.
4. On the phone, scan it with the camera and open the page. The phone gets a token of its own and the code is taken out of the address. Your sessions are listed, the one active most recently first.

To open it on another computer of yours instead, choose **Copy link** under the QR code; see [Open it on another computer](#open-it-on-another-computer).

To use the page like an app, add it to the phone's home screen from the browser's menu (**Settings → App** in the page says how for your browser).

## Get a note when an agent needs you

In the page, open **Settings** (the gear), and turn on **Notify this phone when an agent finishes or needs you**. Allow notifications when the browser asks. A note is sent only for what the computer would notify you about while nobody is looking at it there, and tapping it opens that session. On an iPhone or iPad it appears even while the page is open: Apple ends a subscription whose pushes show nothing. With the session open in front, you count as away once the computer's screen is locked, or its mouse and keyboard have not been touched for three minutes. Turn off **Show what it is about** to keep the details off the lock screen.

On an iPhone, notes arrive only once the page is on the Home Screen; open it from there, then turn the switch on. If you refused notifications for the page, it says they are blocked: allow them in the browser's settings for this site.

Notes pass through the push service of the phone's browser, as [Privacy](privacy.md#the-phone-page) describes.

## Read, answer and start

- **Read.** Tap a session to open its chat. A project heading groups sessions once there are two or more.
- **Answer.** When an agent asks for permission, asks a question or shows a plan, the same card as on the computer appears in the chat: allow or deny, choose an option or write your own words. **Your turn** at the top lists what waits for you, and **Mark as read** clears a reply you have seen. A question from an item is answered there too, and an item that ended offers what comes next: nothing starts until you send its first message. A session that waits for you to trust its folder says so with the folder's whole path; answer that one on the computer.
- **Check changes.** A line above a chat says how many files the session's folder has changed. Open it to read the list and each file's diff before you answer.
- **Read its pull request.** When the session's branch has a pull request, its title and state are at the top of that list; for an open one, the same list shows the checks the computer has read for it: how many passed or failed, when they were read, and up to ten failed or running ones by name, linked when GitHub gives a page. A pull request without checks is there too, and when no file has changed the line above the chat names it instead. A button there reads the pull request's description, comments and reviews from the computer when you ask. Their Markdown is drawn, but a picture is only linked, not loaded, and each link says where it leads. A thread on a line says when it is resolved.
- **Comment on it.** You can add a comment, or reply to a comment on a line: it is posted to GitHub with the computer's `gh`, as the account named above the send button. If the connection drops, your words stay on the phone; send them again, and they are looked for on GitHub first.
- **Review it.** **Review…** there sends a review: a few words on the whole, and a comment, an approval or changes asked for. It is about the commit the screen shows; if new commits came meanwhile, it does not go. Like a comment, it stays on the phone until it is known to be sent. Comments on lines are written on the computer.
- **Merge it.** **Merge…** there opens a screen with the pull request read anew: its title, the branch it goes into, its newest commit, its checks, the ways its repository allows and the GitHub account it is done as. Nothing happens until you press the button. If new commits came meanwhile, it goes into another branch now, or something holds it back that the screen did not say, it is not merged and the screen says so. While GitHub holds it back for checks or reviews you can turn on auto-merge instead, where the repository allows it, and turn it off again; commits pushed after that are merged with it. If no answer comes back, the phone says that it is not known and looks again when you ask; it never asks for the merge a second time by itself. The branch is kept. Drafts and conflicts are for GitHub or the computer, as is a pull request of a session on another machine.
- **Commit.** The same list can commit all that is not committed as one commit, with words you write. If a file changed since the phone read the list, or one looks like a secret, nothing is committed: do it on the computer.
- **Push.** When the branch has commits that are not on origin, the list says how many, with **Push…**. It shows where they go, the branch and each commit first, and sends only those; it never forces a push. If the branch changed since, origin has other commits, or a file in them looks like a secret, nothing is sent. When no answer comes, **Check whether it arrived** asks origin. In a folder you have not trusted yet, a commit or a push says where on the computer to answer first.
- **Make its pull request.** Once the branch is on origin and GitHub says it has no pull request, the list offers **Create pull request…**, and so does the screen of a push that arrived. It shows the repository, the branch and the one it goes into, and the GitHub account it is done as; you write the title and the description, or choose **Generate with AI** in a Claude Code or Codex session and change what it wrote. **Create as draft** makes it a draft. If the branch, its commits, the repository or the account changed since, none is made. If one is there already, the screen shows it. What you wrote stays on the phone until the pull request is there, and if no answer comes back the phone looks on GitHub when you ask; it never asks for a second one by itself. For a session on another machine, use the computer.
- **Files.** **Files** above a chat opens the session's folder to read only: folders, text files and pictures. Secrets such as `.env` files, and anything outside the folder, are not shown. For a session on [another machine](another-machine.md), **Changes on** and **Files on** that machine read them there once you open them, while the computer is connected to it. They are to read only, and its pull request is not shown.
- **Send.** The box at the bottom sends a message. Type `/` for commands, skills and saved quick commands, or `@` for files. For Claude Code and Codex, the camera button (**Add a photo or file**) beside the box attaches photos and files (up to 640 KB each, four to a message).
- **Go on after a usage limit.** When a usage limit stops a Claude Code or Codex chat, a line above it says when the limit resets. **Continue when it resets** has the computer continue the chat then, and **Hand off…** passes the conversation to another agent on the computer, whose new session opens on the phone.
- **Start.** **New session** starts one: choose an agent, a folder you used lately and a first message. In a folder that is in a Git repository, **New worktree** starts it in a worktree of its own. For an agent with more than one account, **Account** starts at the one last chosen in the project; it is not there for a folder on another machine. **Options** has the model, effort and permissions, and the branch a new worktree starts from; what you leave alone is as on the computer. Folders you trusted and used on [another machine](another-machine.md) are listed too, with its name; there, **Options** has only the permissions. A mode that never asks is offered only if the computer's settings allow it.
- **Go on with a past conversation.** **New session → History** lists the past conversations the computer's History tab has. Search them by title, folder, prompt or text; tap one to read what was asked first and its latest turns, then **Resume** opens its chat, and your next message starts the agent. One a session has open already leads to that session. When its folder is not trusted yet, is gone, or another program has the conversation open, the phone says so and starts nothing. Conversations on [another machine](another-machine.md) are listed with its name and are read once resumed, when the computer can reach it; those of agents whose chat the phone cannot show are opened on the computer.
- **Terminal.** A session with no chat, such as a shell, shows its recent terminal output. Where the computer's Oyakata supports it, **Send** enters one line in the running terminal. A prompt an agent asks only in its terminal is best answered on the computer.

If the connection drops, the page says when it last heard from the computer and tries again.

What you write meanwhile waits in a card over the message box and is sent, in order, once the computer is reached with the page open. A card stays, says why and waits for you to tap **Send** when the message was written over 30 minutes ago, something else was sent to the session since you last saw it, the agent is waiting for your answer, or it cannot be told whether the message had arrived. You can edit or remove a waiting message, and the list of sessions says which have some. If the page is closed or reloaded first, what waited is put back in the message box and not sent. Commands, and messages with photos or files, do not wait: send them once reconnected.

## Open it on another computer

From a notebook, say, you can go on with the sessions running in the Oyakata at home: read them, send messages, answer permission prompts and start new ones. The agents, their accounts and the files stay on the computer at home, which must be on with Oyakata running.

1. On the computer at home, set the page up as in [Connect](#connect), show a pairing code and choose **Copy link**.
2. Send the link to yourself. It works once, within 10 minutes, and whoever has it can pair, so give it to nobody else.
3. In the notebook's Oyakata, choose **View → Open another computer…**, and paste the link. Check the address it shows, then choose **Connect**. (The menu of a right-click on a pane's **+** has it too.)

The notebook needs Tailscale too, signed in with the same account, unless the computer at home uses the relay.

The tab has the name of the computer at home and can sit beside your other tabs. Closing it stops nothing there. Next time, choose the computer by its name in the same place; no new link is needed. A notebook without Oyakata can open the link in its browser instead.

**What waits for you there** is counted on the tab, and on its workbench in the sidebar, as for the sessions of this computer: **!** for those that need your approval, **✓** for those done and waiting. Another workbench may be in front; as long as the tab is open, it stays connected. While that computer cannot be reached, nothing is counted; a tab loaded then says so, and loads again by itself once it can be. A closed tab or a sleeping workbench counts nothing. Both computers need a version of Oyakata that has this. Something done in a session that is in front on the computer at home counts as seen there.

**Its sessions are listed in the sidebar** too, under the name of the computer at home, above **Projects**: those that wait for you first, then the latest, ten at first and the rest under **Show more**. Click one to open its chat in the tab. Only their names, projects and states come to the notebook, and nothing of them is saved there. While that computer cannot be reached, the names stay in grey and the heading says **Reconnecting…**. If the computer at home has an older Oyakata, the heading says so, and the counts and the tab work as before.

What the tab can do is what the phone's page can do, so [the same limits](#what-it-cannot-do) apply. It stays at that computer's address, opens links in your usual browser and gives no notifications, and the agents on the notebook cannot reach it.

**If you lose the notebook,** open **Settings → Phone** on the computer at home and choose **Remove** beside it under **Paired devices**. It is cut off at once. To disconnect a notebook you still have, choose **Forget** beside the name on the notebook, and **Remove** at home too.

This is not the same as [a folder over SSH](another-machine.md): there, the Oyakata in front of you starts new sessions on the other machine. Here, you see the sessions the other computer's Oyakata already has.

## Remove a phone, or use another computer

- To end a phone's access, open **Settings → Phone** on the computer and choose **Remove** beside it under **Paired devices**; it can no longer get in at once. You can **Rename** a phone there too. On the phone, **Settings → Unpair this phone** does the same from its side.
- **If you lose the phone,** remove it there right away, as for a notebook. Until then, whoever holds it unlocked can use the page as you, so keep a screen lock on the phone. What the page keeps on the phone, such as the list of sessions, stays there after you remove it until the page is next open and reaches the computer ([what it keeps](privacy.md#the-phone-page)).
- To use the phone with another computer, set that computer up as above and scan its pairing code. The page asks first, because a link for another computer is not the one this phone is paired with: **Pair with the other computer** switches, **Stay with the current computer** keeps things as they were. Only switch for a computer you know. To come back, scan a new code on the first one.

## What it cannot do

- The computer must be on and Oyakata running. If the computer sleeps or Oyakata is quit, the phone cannot reach it. On Windows and macOS, **Open at login** (**Settings → General**) starts Oyakata in the background after a restart, and **Keep computer awake** keeps the computer from sleeping.
- It is for you alone: through Tailscale, only the person the computer belongs to is let in, so others in your tailnet are refused.
- It does not run agents itself, and it does not install or sign in to them; those are on the computer.

If the page says the phone is not paired, the code was used up or timed out: show a new pairing code on the computer and scan it. See also [Settings → Phone](settings.md#phone) and [Features](features.md#pair-a-phone).
