# AGENTS.md

Instructions for AI coding agents working in this repository. `CLAUDE.md` imports this file.

## What this is

Oyakata is a desktop app that lets you arrange your coding agents by job: the sessions a job needs sit together on one workbench, from any project and any vendor. Read [README.md](README.md), [docs/features.md](docs/features.md) and [docs/requirements.md](docs/requirements.md) before making changes.

## This is a public, open-source repository

Everything committed here is public. Never commit:

- personal names, company names or internal nicknames;
- internal URLs, private repository names or links to private dashboards;
- absolute local paths, such as `C:\Users\<name>\...`;
- API keys, tokens, `.env` files or credentials of any kind;
- screenshots or logs that show real account data, real usage numbers, private project names or the name of the computer they were taken on (a check names it Test PC; take screenshots in a check, never of an everyday app);
- names of unrelated private projects used as examples. Use neutral examples such as "frontend", "api" or "docs".

If a task needs context that is private, keep it out of the repository and describe it in generic terms.

## Working rules

- Usage telemetry sends only documented, allowlisted daily counts, an hourly sign of use and a random installation ID; the receiver derives an approximate location (country, region, city and the like) from the connection. Never collect free text, credentials, account or machine identifiers, paths, or diagnostic content. Update [the event list](docs/telemetry.md) alongside any schema change.
- Write code, comments, documentation and commit messages in English.
- In [docs/features.md](docs/features.md), cover one feature per bullet in at most two sentences and link to a guide for details. Put a new bullet right below the feature closest to it, not at the end of a section, where the changes of others land too. What each agent can do goes in the table of [docs/agents.md](docs/agents.md), not in a list of names here.
- Keep commits small and explain *why* in the message.
- Stage specific paths. Never use `git add -A`.
- Run official vendor CLIs, unmodified, as the user installed and signed in to them. Never handle their sign-in, resell tokens, or proxy vendor APIs. To show usage, Oyakata may read the token a CLI already saved and send it only to that vendor's own usage endpoint, never anywhere else; it never stores or logs it. Claude Code is the exception: Oyakata never reads its token, and asks the `claude` CLI itself for usage instead. See "Claude and the Agent SDK" in [docs/requirements.md](docs/requirements.md).
- Start every program through `apps/desktop/src/shared/hiddenChild.ts`, never with `node:child_process` or `utilityProcess` directly. On Windows, a program started from a process with no console (the app, the session host) shows a console window unless it is hidden and inherits none of the standard streams. `src/noConsoleWindows.test.ts` enforces this. A library the app runs that starts programs itself is listed, with why it opens no window, in `src/partsThatStartPrograms.test.ts`: when you update one, check what the test reports.
- After an update, the app goes on with the session host an earlier version left running. When you change what the host runs (`apps/desktop/src/host` and all it loads, node-pty, Electron), or make the app rely on something new from it, read `apps/desktop/src/shared/hostRenewal.ts`: it says when the host must be replaced, and how to let the app do without what an older one lacks. When it need not be, say why in the pull request, in a line that starts with `Session host:`, and leave `host-renewal.json` alone.
- Never write to a vendor CLI's user-wide settings (such as `~/.claude/settings.json`). Hooks, status lines and other settings go only to the sessions Oyakata starts, through the CLI's per-session options. User-wide settings reach every session on the computer, including those Oyakata did not start. The one exception: when the person presses for a change whose effect on every folder the screen states, the CLI's own command or interface may write it.
- Prefer familiar, established interactions over inventing new ones.
- When borrowing code from other MIT-licensed projects, keep their copyright notice and record the source in `THIRD-PARTY-NOTICES.md`.

## Pull requests

- One problem per pull request, on a branch of its own with an English name.
- Write the title and description in English. The description has three parts plus an agent review, as in [the template](.github/pull_request_template.md): **Problem**, **Change** and **How it was checked**. Keep it short: what changed and why, and the checks you ran with what you saw. Add a few lines under the template's **Agent review**, as [CONTRIBUTING.md](CONTRIBUTING.md) says.
- The rules for commits hold for the description and every comment too: no private information, as listed above.

## Checking your changes without disturbing the user

The person you work for is usually using the same computer, often with an installed Oyakata open. When you run the app to check a change:

- Never show a window or take focus. Run with `OYAKATA_HIDDEN=1` (the window stays off screen, out of the taskbar and unfocusable), and drive it through Playwright, whose input goes to the page and never moves the real mouse.
- Use `pnpm build && pnpm e2e` for the layout checks, and copy its pattern for new ones. Capture screenshots from Electron (`webContents.capturePage()` after `invalidate()`), not through CDP.
- Use a temporary data folder (`OYAKATA_USER_DATA`), never the user's real state.
- Stop every process you started before you finish.
