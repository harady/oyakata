# Privacy

Oyakata runs on your computer. It has no account and no server of its own. This page lists everything the app sends over the network, and what stays on your computer.

## What Oyakata sends

- **Usage data.** By default, a release sends which features and settings you use, how often something fails, and how fast the app runs. Never your conversations or files. [Usage data](telemetry.md) lists every field.
  - How many times the app started, a workbench was created, an agent started (counted by agent: Claude Code, Codex, Grok Build, Antigravity or other, and whether it ran as a chat only) and a message between sessions was delivered.
  - How many times a few features were used (such as hand off, the Changes panel or the browser), and how many times something failed (an agent's start, a message's delivery, a crash).
  - Each as one of a few fixed words: how a few settings are set, how far setup has come, and how fast the app started and how much memory it used, in broad bands.
  - One record at the first start of a new installation, saying only that it was installed. A new installation also says, as it happens, when an agent program is found, an agent session is started and a conversation is begun: once each. In a clock hour in which you did something in the app or an agent worked, it also says once that it is in use.
  - With each record, the day, the app's version, the OS family and a random ID made for this installation.

  It never includes your prompts, replies, terminal output, files, paths, error messages, account or machine identifiers, or the names of your repositories, branches, sessions or workbenches.

  It goes to PostHog Cloud in the US. When it sends, PostHog receives the connection's IP address and works out an approximate location from it (country, region, city and the like).

  Turn it off in **Settings → General → Privacy**, which also deletes the local counts and the random ID, or start Oyakata with `DO_NOT_TRACK=1`. Builds made without the token for usage data, such as development builds, send none.
- **Update checks.** The installed app asks GitHub Releases for a new version at launch, after the computer wakes, and every four hours (every hour on the Latest channel, and sooner after a check that failed), and downloads it from there. GitHub sees these requests as it sees any download. You can point the app at a folder instead, in **Settings → General → Updates**.
- **Antigravity update checks.** When you choose Antigravity on the New session page and Oyakata can read the installed CLI version, it checks the release information that Antigravity's installer uses on Google Cloud. Google sees your IP address and which OS and processor architecture the request is for. The installed version stays on your computer, and the request includes no sign-in token or installation ID. Oyakata reuses a successful result for 30 minutes.
- **Claude Code and Codex update checks.** When Settings → Agents or the New session page shows Claude Code or Codex and Oyakata can read the installed version, it asks npm's public registry for the newest release of that program's package (for Claude Code on its stable channel, the stable release, read from the channel setting in its own settings files, which Oyakata only reads). npm sees your IP address and the package name. The installed version stays on your computer, and the request includes no sign-in token or installation ID. Oyakata reuses a successful result for six hours, and asks nothing at launch or on a timer.
- **Grok Build's usage.** To show how much of Grok Build's limits you have used, Oyakata reads the token Grok Build saved when you signed in, and sends it only to Grok's own billing endpoint, the one Grok Build itself asks. The token is never stored, logged or shown. The other agents' usage is read through their own CLIs.
- **Subscription usage.** The bar skips sign-in and usage checks for agents hidden in **Settings → Appearance → Subscription usage**. An active bot still checks its usual account's usage for its wake limit. Pausing or removing the last such bot stops those checks too. Running sessions can still report usage.
- **GitHub, through the GitHub CLI.** For sessions in a GitHub repository, the state of their pull requests, their reviews and the repository's issues are read with your own `gh`, signed in as you. When `gh` has more than one account on github.com and the active one cannot see a repository, Oyakata tries the others and reads that repository with the one that can. For that, it asks `gh` for that account's token, hands it to `gh`, and asks for it again after a minute. The token stays in memory, until the app closes at the latest; it is never written to disk or logged, and the active account of `gh` stays as it is. When you merge a pull request and choose to delete its branch on GitHub, `git` deletes it: Oyakata hands `git` the token of the account the window names, which goes only to github.com and is not written to disk or logged either.
- **Node.js for another machine.** When you agree to put Oyakata's parts on a machine over SSH or in WSL, it downloads Node.js from nodejs.org, which sees your IP address and which build was asked for. The machine itself is reached with your own `ssh`, or WSL.
- **A spelling dictionary, on Linux.** To underline misspelled words, Chromium downloads the dictionary of your system's language from Google (`redirector.gvt1.com` and the server it names). Google sees your IP address and the language. Turn off **Settings → General → Spell check** and none is downloaded.
- **Pages you open.** The browser pane loads the pages you open in it, as any browser does.

Oyakata sends nothing else of its own: no crash reports or logs, and none of your prompts, code or files.

## What your agents send

The agents are their vendors' own CLIs, run as you installed and signed in to them. What they send to their vendors is covered by each vendor's terms and privacy policy, as when you run them in any terminal.

## The phone page

It is off until you turn it on in **Settings → Phone**. When it is on, Oyakata serves the page from this computer only, and your phone reaches it through Tailscale, in your own tailnet; nothing passes through a server of ours. The phone's browser needs HTTPS, so Tailscale's HTTPS certificates must be on, and this computer's name then appears in public certificate logs for good. If the name holds your real name or anything else private, change it under **Machines** in Tailscale's admin console before you turn them on.

A photo you add to a message on the phone is made smaller on the phone (to at most 640 KiB), sent to this computer, and saved in the `attachments` folder of Oyakata's data folder, as a picture pasted into the chat is; the agent reads it from there, and saved pictures are removed after a week.

The page keeps some things in the storage of the phone's browser, for the computer it is paired with: the key it was given when it paired, the list of sessions it last saw, what you have written and not sent, messages the agent has not read yet, and the text of a reply that was cut short. They go when you choose **Unpair this phone** on the phone or **Pair with the other computer**. After you remove the phone on the computer, they stay on the phone until its page is next open and reaches the computer. Clearing the site's data in the phone's browser removes them too. The past conversations you look through in **History**, and what you search for there, are not among them: they are shown while that page is open and not saved on the phone.

Another computer can [open the same page in a tab](phone.md#open-it-on-another-computer) of its Oyakata. That computer keeps the address and name of the one it opened, and, in storage apart from the built-in browser's, the key it was given when it paired and the list of sessions it last saw. **Forget** removes them all.

A phone can also ask to be told when an agent needs you while its page is closed. Oyakata then sends each note to the push service of the phone's browser (Google's for Chrome, Mozilla's for Firefox, Apple's for Safari, Microsoft's for Edge), which delivers it. The note (the session's name, the agent and the folder's name, or its whole path when you are asked to trust it) is encrypted for that browser alone, so the push service cannot read it, but it sees that a note was sent, when, and from this computer's internet address. Oyakata sends to those services only. To stop, turn notifications off on the phone or remove the phone in Settings.

## What stays on your computer

Your sessions, workbenches, settings and logs stay in Oyakata's data folder (`%APPDATA%\Oyakata` on Windows). Uninstalling the app keeps the folder; delete it to remove them. Messages you queued in a chat, or a first message still waiting for its agent, are kept there too, in `queued-messages.json`, until they are sent or cancelled or their session is removed; copies of the files attached to them are removed after a week, or, if that is later, once the message no longer waits.

What each terminal printed is kept there too, in `terminal-history`, up to its scrollback, so that it is still shown after a restart. It is removed with the session. If a command printed a secret, it is in that file until then.

Before Oyakata has a chat's code put back to before a message, undoes the changes of a turn, or discards changes you chose in the Changes panel, it keeps what those files hold on this computer for up to 7 days, so that you can undo it: in `files-before` in `%LOCALAPPDATA%\Oyakata` on Windows, and in the data folder on macOS and Linux. Closing the note that offers it, or undoing, deletes the copies at once; those older than 7 days are deleted while Oyakata runs, so uninstalling it can leave some: delete the folder then. They are not encrypted, and nothing of them is sent anywhere.

The browser pane's cookies (your sign-ins to sites) are kept there too, encrypted with a key your system keeps for you: Windows's data protection for your account, the keychain on macOS, and the desktop's store of secrets on Linux when it has one. Versions from before this encryption cannot read them, so going back to one signs you out of those sites.

**Usage by session** reads the conversation records Claude Code, Codex and Antigravity keep on your computer, only while it is open, and keeps just what it counted from them (each conversation's ID and folder, and its tokens by model and hour; never what was said) in `usage-by-session.json` in Oyakata's data folder, readable by your account alone. Counts older than 90 days are dropped. For sessions in WSL or on a machine over SSH, the same is counted there, in `usage-by-session.json` in that machine's `~/.oyakata/data`, and only those counts come to this computer, where they are kept in `usage-elsewhere.json` until none of your sessions is on that machine. Nothing of it is sent anywhere else.

A problem report (**Help → Copy problem report template**) is only copied to your clipboard. **Help → Report a problem…** opens a new issue of the public repository in your browser with the version, build and agent versions filled into its form; nothing is posted until you submit it. You choose what to share, and where.

**Generate with AI** (in the Changes panel, or on the phone for a pull request, in a Claude Code or Codex session) runs your own Claude Code once with no tools, or your own Codex once in its read-only sandbox, and gives it the changes you are about to commit or send as a pull request, so that it can write a message for them. Those changes go to the same place a conversation in that session goes, under your own sign-in. The draft is text for you to read and edit: nothing is committed or posted until you do it.

When a Claude Code session started by Oyakata needs a secret that only you can give (a token, a password, a PIN), it can ask for it with a private card in the chat instead of in the conversation. What you type goes straight from the card to a file that only your account can read, in Oyakata's data folder, and the agent is told only the file's path, so the value is not in the conversation, its record, the usage data or the logs. The file is removed when the session ends, or after a day. The agent can read the file and use the value in its commands, as it could if you had typed it into the chat, so give it only what you would give that agent. Oyakata adds its tools (this one, and the browser tab below) to the session's own settings and leaves your Claude Code settings and your own tool servers as they are.

When a Claude Code chat started by Oyakata asks to use a browser tab, a card in the chat names the site and asks you first:

- **Allow in this chat** lets the agent read, click and type on that site until the chat ends. Pages running on this computer (`localhost`) are asked about once, whatever their port.
- **Allow once** holds until the tab loads another page, or the same one again.
- Each other site is asked about on its own, before the agent opens it, or, when a link leads there, before the agent reads or does anything on it. A subdomain is another site (except `www.`), and so is another port, or `http` instead of `https`.
- A chat with full access (Claude Code's **Bypass permissions**) is asked once, and may then use any site.
- Where the chat's mode asks before each tool, this card is that question for the browser tools, so what you allowed for a site is not asked again for each click. Plan mode, and a rule of your Claude Code settings that says to ask for a tool, still ask each time.

The agent is signed in as you are in the browser pane's other tabs, and the card says when the browser holds cookies of the site. It stops when you use the tab yourself, and it never fills a password field, nor one the page marks as a payment card's number, expiry date or security code, or a one-time code: you fill those in the tab yourself. A page may not mark such a field, so look before you let an agent work on a page where you pay. What it reads on a page (its text and the errors it printed), and any picture it takes of the page (which shows what you typed there), goes to the same place a conversation in that session goes, under your own sign-in. Pictures are PNG files in Oyakata's data folder that only your account can read; they are removed when the session ends, or when the app next starts if it was not open then.
