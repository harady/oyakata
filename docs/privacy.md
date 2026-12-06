# Privacy

Oyakata runs on your computer. It has no account and no server of its own. This page lists everything the app sends over the network, and what stays on your computer.

## What Oyakata sends

- **Usage counts.** Release builds share a few anonymous daily counts by default, such as how many times the app and the agents started, and how many times something failed (an agent's start, a message's delivery, a crash). They never include your prompts, replies, terminal output, files, paths, or the names of your repositories, branches, sessions or workbenches. They go to PostHog Cloud in the EU. Turn them off in **Settings → General → Privacy**, or with `DO_NOT_TRACK=1`. [Usage counts](telemetry.md) lists every field.
- **Update checks.** The installed app asks GitHub Releases for a new version at launch and every few hours, and downloads it from there. GitHub sees these requests as it sees any download. You can point the app at a folder instead; see [Install and update](install-and-update.md).
- **Grok Build's usage.** To show how much of Grok Build's limits you have used, Oyakata reads the token Grok Build saved when you signed in, and sends it only to Grok's own billing endpoint, the one Grok Build itself asks. The token is never stored, logged or shown. The other agents' usage is read through their own CLIs.
- **GitHub, through the GitHub CLI.** For sessions in a GitHub repository, the state of their pull requests, their reviews and the repository's issues are read with your own `gh`, signed in as you.
- **Pages you open.** The browser pane loads the pages you open in it, as any browser does.

Oyakata sends nothing else of its own: no crash reports or logs, and none of your prompts, code or files.

## What your agents send

The agents are their vendors' own CLIs, run as you installed and signed in to them. What they send to their vendors is covered by each vendor's terms and privacy policy, as when you run them in any terminal.

## The phone page

It is off until you turn it on in **Settings → Phone**. When it is on, Oyakata serves the page from this computer only, and your phone reaches it through Tailscale, in your own tailnet; nothing passes through a server of ours. The phone's browser needs HTTPS, so Tailscale's HTTPS certificates must be on, and this computer's name then appears in public certificate logs.

## What stays on your computer

Your sessions, workbenches, settings and logs stay in Oyakata's data folder (`%APPDATA%\Oyakata` on Windows). Uninstalling the app keeps the folder; delete it to remove them.

A problem report (**Help → Copy problem report template**) is only copied to your clipboard. You choose what to share, and where.
