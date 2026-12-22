# Contributing to Oyakata

Thank you for wanting to help. Oyakata is built by a small team with a clear direction, and reviewing a change often takes longer than writing it. The rules below keep that review small, so that good changes get in quickly.

Questions and loose ideas go to [Discussions](https://github.com/harady/oyakata/discussions); bugs and feature requests go to [issues](https://github.com/harady/oyakata/issues).

Found a security problem? Do not open a public issue or pull request. Report it privately, as [SECURITY.md](SECURITY.md) describes.

## Report a bug

Open an [issue](https://github.com/harady/oyakata/issues). Say which version you run, what you did, what you expected and what happened instead. **Help → Copy problem report template** copies the version and build details for you, and [Troubleshooting](docs/troubleshooting.md) says where the logs are and what to remove before you share them.

Search the open issues first. If yours is there, add what you saw to it instead of opening another.

## Ask for a feature: talk first

Open an issue that describes the problem you want solved, and wait for a maintainer to agree before you write code. A pull request that adds a feature, changes how the app looks or behaves, or adds an agent, a platform or a dependency, without an issue a maintainer agreed to, is closed, however good the code is.

This is how Oyakata stays simple. Every new button or setting is one more thing every user has to understand, so we follow interactions people already know and add only what is missing (see [Requirements](docs/requirements.md)). A request is often met by something the app already has, or by a smaller change than the one first proposed.

## Open a pull request

A small fix for an obvious bug needs no issue. For anything larger, a pull request from outside the maintainers must link an issue: the one it fixes, or the one a maintainer agreed to. A feature without that agreement is closed, as above; for other changes without a link, we ask you to talk it over in an issue before we review.

- **One problem per pull request.** Include every change the fix needs: code, tests and docs. Cleanups, refactors and a second fix go in pull requests of their own.
- **Describe it in three parts, plus an agent review.** The template has the three parts: **Problem** (what is wrong or missing, with the issue it fixes), **Change** (what you changed and why this way) and **How it was checked** (how you found the problem, the checks you ran and what you saw). For a change on screen, add screenshots of before and after to the pull request, not to the repository.
- **Add an agent review.** Ask the coding agent you used to review the change, and sum up what it found in a few lines under **Agent review**: whether it works on Windows, macOS and Linux, whether it makes the app heavier, how it looks on screen and whether it is safe. If you used no agent, check these yourself and write what you saw.
- **Run the checks.** `pnpm typecheck`, `pnpm test` and `pnpm build`, and the end-to-end checks for the part you changed (`pnpm e2e <name>`). [Development](README.md#development) has the setup.
- **Adding an agent to chats.** Give it a file in `packages/core/src/agents/`, as the others have, with its name, command, setup page, ACP command and sign-in, list it in `packages/core/src/vendors.ts`, and add its row to the table in [docs/agents.md](docs/agents.md). Check the real CLI with the **Agent CLI check** workflow (`.github/workflows/agent-cli-check.yml`, run by hand, also on a fork): it installs the CLI on a GitHub runner as its makers say to, starts it as a chat would, and records what it answers up to its sign-in. Never sign in or give it a key there.
- **Follow [AGENTS.md](AGENTS.md).** It holds this repository's rules, for people and coding agents alike: write in English, keep private information out, run vendor CLIs unmodified, and never write to a vendor CLI's user-wide settings.
- **Leave the version alone.** Maintainers set versions and make releases.

A pull request that follows these rules can still be closed; we do not owe every one a review or a merge. If one is closed, you can fix what the closing comment names and open it again.

## Coding agents are welcome

You may use coding agents to write your change; Oyakata itself is built with them. You are still the author: read every line, run it, and check it yourself before you open the pull request. Write the description in your own words, short and direct.

## License

Oyakata is under the [MIT license](LICENSE). By opening a pull request, you agree that your contribution is licensed the same way. Code you bring from another MIT-licensed project keeps its copyright notice, and its source is recorded in [THIRD-PARTY-NOTICES.md](THIRD-PARTY-NOTICES.md).

If you want Oyakata to go a way we will not take it, you are welcome to fork the code and release your own version, under a different name and logo. The Oyakata name and logo belong to harady and are not covered by the MIT license.
