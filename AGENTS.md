# AGENTS.md

Instructions for AI coding agents working in this repository. `CLAUDE.md` imports this file.

## What this is

Oyakata is a desktop workbench for running coding agents from any vendor side by side. Read [README.md](README.md) and [docs/requirements.md](docs/requirements.md) before making changes.

## This is a public, open-source repository

Everything committed here is public. Never commit:

- personal names, company names or internal nicknames;
- internal URLs, private repository names or links to private dashboards;
- absolute local paths, such as `C:\Users\<name>\...`;
- API keys, tokens, `.env` files or credentials of any kind;
- screenshots or logs that show real account data, real usage numbers or private project names;
- names of unrelated private projects used as examples. Use neutral examples such as "frontend", "api" or "docs".

If a task needs context that is private, keep it out of the repository and describe it in generic terms.

## Working rules

- Write code, comments, documentation and commit messages in English.
- Keep commits small and explain *why* in the message.
- Stage specific paths. Never use `git add -A`.
- Run official vendor CLIs, unmodified, as the user installed and signed in to them. Never handle their sign-in, resell tokens, or proxy vendor APIs. To show usage, Oyakata may read the token a CLI already saved and send it only to that vendor's own usage endpoint, never anywhere else; it never stores or logs it. See "Claude and the Agent SDK" in [docs/requirements.md](docs/requirements.md).
- Prefer familiar, established interactions over inventing new ones.
- When borrowing code from other MIT-licensed projects, keep their copyright notice and record the source in `THIRD-PARTY-NOTICES.md`.

## Checking your changes without disturbing the user

The person you work for is usually using the same computer, often with an installed Oyakata open. When you run the app to check a change:

- Never show a window or take focus. Run with `OYAKATA_HIDDEN=1` (the window stays off screen, out of the taskbar and unfocusable), and drive it through Playwright, whose input goes to the page and never moves the real mouse.
- Use `pnpm build && pnpm e2e` for the layout checks, and copy its pattern for new ones. Capture screenshots from Electron (`webContents.capturePage()` after `invalidate()`), not through CDP.
- Use a temporary data folder (`OYAKATA_USER_DATA`), never the user's real state.
- Stop every process you started before you finish.
