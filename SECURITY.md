# Security policy

## Report a vulnerability

**Do not report security vulnerabilities in public issues, pull requests or discussions.**

Report them privately through GitHub: [Security → Report a vulnerability](https://github.com/harady/oyakata/security/advisories/new). Only you and the maintainers can see the report.

Please include:

- the version of Oyakata, or the commit on `main`, and your operating system;
- steps that reproduce the problem on the latest release or `main`, as few as you can;
- the boundary it crosses: who the attacker is, what they can do to begin with, and what more the problem lets them do.

Using AI tools to find a problem is fine, as long as you have checked it yourself against a current build and write the report in your own words. A report with no working reproduction, or one about something this page counts as out of scope, may be closed without further reply.

We aim to answer within a week.

## What counts

Oyakata is a local workbench. On purpose, it runs coding agents, terminals and git as you, with your permissions. Security here is about the things that should not get those powers.

### In scope

- **The local endpoint.** The agents' hooks and the `oyakata` command report to an endpoint on 127.0.0.1 only, on a random port and a secret path. It is a vulnerability if anything that does not know the secret, such as a web page or another program, gets a request through.
- **Permission modes.** It is a vulnerability if `oyakata session new` starts a session with a looser permission mode than the agent that ran it, or, when run from a plain shell, with a looser one than asking.
- **Untrusted content.** It is a vulnerability if repository files, branch and file names, pull request and issue text, agent output, or pages in the browser pane or the HTML preview can run code in the app or reach its internal interface.
- **Credentials.** It is a vulnerability if the token Oyakata reads to show Grok Build's usage goes anywhere but Grok's own usage endpoint, or ends up in logs, usage counts or anything shown.
- **The phone page.** It is a vulnerability if the page can be reached without pairing, if a pairing code works twice or after it expires, or if a paired phone can do more than the page offers.
- **Updates.** It is a vulnerability if the app installs an update from anywhere but the release source it is set to.

### Out of scope

- Anything that needs code already running as you on the computer: reading your files, running the `oyakata` command from your own terminal, or an agent doing what its permission mode allows.
- Problems in the agent CLIs, git, the GitHub CLI or other programs Oyakata runs, unless Oyakata makes them worse. Report those to their makers.
- Hardening ideas, and bugs with no attacker. Open an ordinary issue for those.

## Versions and disclosure

- Fixes go to `main` and ship in the next release. Only the latest release is supported, so please check that the problem is still there in it.
- There is no bug bounty.
- Please give us a reasonable time to ship a fix before you publish details. When the fix ships, we publish an advisory, crediting you if you wish.
