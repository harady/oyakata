# Development

Requirements: Git, Node.js 22.15 or later and pnpm 10 (`npm install -g pnpm@10`). On Windows nothing else is needed: the terminal library comes built. On Linux it is built during `pnpm install`, which needs `make`, `g++` and `python3`.

```bash
git clone https://github.com/harady/oyakata.git
cd oyakata
pnpm install
pnpm dev          # run the app with hot reload
pnpm test         # unit tests
pnpm typecheck
pnpm build
pnpm dist         # build the Windows installer into apps/desktop/dist (publishes nothing)
pnpm dist:mac     # on a Mac: a dmg and zip (Apple silicon and Intel); the signed ones are built on the Mac that signs the app and added to the Release by hand (see Releases below)
pnpm dist:linux   # on Linux: an AppImage, .deb and .rpm (the .rpm needs rpmbuild); build node-pty first (see release.yml)
pnpm e2e          # drive a build through every end-to-end check with Playwright (run pnpm build first)
pnpm e2e chat     # only some checks, by name
```

`pnpm e2e` keeps the app invisible. No window takes focus and the checks never move the real mouse, so they can run while you work. Screenshots go to `.scratch/e2e/`. It runs every `apps/desktop/e2e/*.e2e.mjs` in turn (a new check needs only its file), goes on past a check that fails, and lists those that failed at the end.

To see which to run for a change, use `node apps/desktop/e2e/which-checks.mjs`. It names the checks your branch changed, those that look for words, a class or a `data-` mark on a line you removed or rewrote, `mobile` when the phone's page loads what you changed, and those most often changed with the same files before. It is a start: add what else your change is about.

All of them take over an hour one after another. GitHub's machines run them in groups at the same time, in about ten minutes: a maintainer starts them with `gh workflow run screen-checks.yml --ref <branch>` (`-f checks="chat files"` for only some, `-f pr=123` for a pull request merged into main, `-f host=0.1.11` with the session host of an earlier version: see `apps/desktop/e2e/hosts`), or puts the label `screen-checks` on a pull request from a fork. A full run also runs the smallest set (`launch`, `chat-only`, `terminal`) and `far-host` and `far-folder`, which need Linux, on Linux under a virtual screen; `-f linux=true` adds it to a run of some checks. `-f expect=fail` is for a run that breaks something on purpose: it is green when the named checks fail and red when they pass or are skipped (with `-f wsl=true` or `-f ssh=true`, they run there and only there). See the top of `.github/workflows/screen-checks.yml`. Every night `nightly.yml` runs all of them on main, on Windows, Linux and a Mac, with the types and unit tests.

A random walk looks for orders of steps that break the app, which no check thought of. It opens six chats of a stand-in agent and presses shortcuts, sends, stops, changes a chat's model or permission mode, reloads, restarts and sleeps at random, checking after each step that each message reached its own agent once, that no session runs two agents and that nothing is lost. Opened again, each chat must show the options it had, and a session must still say that its answer has not been seen. When something breaks, it saves the steps and a shorter list that still breaks it, to replay with `--replay`. `gh workflow run random-walk.yml` runs four walks of 30 minutes on Windows (`-f minutes=10` for shorter ones, `-f seed=<n>` to repeat a run, `-f merge="<numbers>"` to walk the app with those pull requests in it, to see that it finds what they fix); it is never part of the checks of a pull request. Locally: `node e2e/random-walk.mjs --minutes 5` in `apps/desktop` after `pnpm build`.

The phone's page is checked in a window of a phone's size, which has no keyboard on the screen, no back of its own and no home screen. `gh workflow run android-phone.yml --ref <branch>` walks through it in Chrome on an Android device that GitHub's machine starts, from asking an agent to merging, with a Japanese keyboard, in about seven minutes. Run it after a change to what the phone's page shows above its keyboard; it keeps a picture of each screen.

Every pull request runs the type check, the unit tests and a build, and opens the built phone page once in Chrome. To do that here: `pnpm build`, then `node e2e/phone-page-opens.mjs` in `apps/desktop`.

`pnpm dev` runs as **Oyakata Dev**: a separate data folder, its own window title and a **Dev** mark in the top bar. It can run beside an installed Oyakata, and it never checks for updates.

New versions of Claude Code and Codex: twice a day the **Agent versions** workflow looks for one, and has it work with the published stable version and the newest pre-release on a fresh Windows machine, with a stand-in for the model and no account. `gh workflow run agent-versions.yml -f again=true` checks them now.

Releases: set `version` in `apps/desktop/package.json` and merge it, then run the release workflow from main with the version and the commit (`gh workflow run release.yml --ref main -f version=0.1.9 -f commit=<40 characters>`). Do not push a tag: GitHub makes it at that commit when the draft is published, so that installed copies never find a version whose files are still being built. The workflow builds the Windows installers (x64, and Arm with its own `latest-arm64.yml`) and the Linux AppImage, .deb and .rpm, and adds them to a draft GitHub Release. With the macOS signing certificate and notarization credentials in the repository's secrets, it builds, signs and notarizes the macOS app on a GitHub Mac too; without them, a Mac that has the certificate adds its files with `pnpm --filter @oyakata/desktop release:mac:signed` (run from the repository root) (see the top of `.github/workflows/release.yml`). Once all are in, run the **Install button** workflow on the draft (`gh workflow run install-button.yml -f version=0.1.9`): on fresh Windows, macOS and Linux machines it installs the draft's files, presses **Install** for Claude Code and for Codex with their makers' real installers, and goes on to the sign-in screen, with no account. A red run is not released, unless only the step "The maker's installer" failed: that installer then does not work outside Oyakata either. Run the **Mac updates** workflow on it too (`gh workflow run mac-updates.yml -f version=0.1.9`): on fresh Macs the published stable version updates to the draft, and the draft to itself under a higher number, with **Restart** pressed at three moments, one of them right after another check. Then publish the draft, and installed copies find it. Once the repository has a SignPath token, the Windows installer and the app's programs in it are signed through SignPath before they are added (the settings it needs are listed in the workflow). Run with no version, it only builds, for the systems chosen, and keeps the files with the run. To see that a published release installs and starts on Debian, Ubuntu, Fedora, openSUSE and Arch, run the **Linux install on several systems** workflow with its version (`gh workflow run linux-distros.yml -f version=<version>`); each system is a container on a GitHub test machine, and it is not part of any other run.

An update leaves the running sessions on the session host that has them, and the new version goes on with it. What the host runs is its script, the terminal library and Electron. When a pull request changes any of them, CI says so, and its author decides whether running sessions must move to the new host; `apps/desktop/src/shared/hostRenewal.ts` says when they must. If they need not, the description says why, in a line that starts with `Session host:`, and nothing is recorded. If they must, the pull request raises `HOST_RENEWAL` and records it with `node scripts/host-changes.mjs --decided "<why>"`. The one who makes the release runs that command once more, in the pull request that sets the version, for all that changed since the last (`node scripts/host-changes.mjs` says what did). The release does not build without it. When they must, the release notes say that the update starts every session again and ends plain terminals.

`pnpm install` does not download Electron itself; the first `pnpm dev` does (a download of more than 100 MB). If that fails, run `node apps/desktop/node_modules/electron/install.js` to try again.

The agent CLIs are not bundled. Install and sign in to the ones you want (`claude`, `codex`, `grok`, ...) so that they run from a normal terminal first.

Environment variables for development and testing:

| Variable | Effect |
|---|---|
| `OYAKATA_USER_DATA` | Use a separate data folder instead of your real one. |
| `OYAKATA_SCREENSHOT` | Save a PNG of the window a few seconds after load, then quit. |
| `OYAKATA_SCREENSHOT_CLICK` | Before the screenshot, click the button whose label starts with this text. |
| `OYAKATA_HIDDEN=1` | Keep test windows out of the taskbar and unable to take focus. On macOS they are fully transparent and ignore mouse clicks. On Windows and Linux they stay off screen. |
| `OYAKATA_UPDATE_URL` | Installed app only: check this server for updates instead of GitHub Releases (a folder with electron-builder's `latest.yml` and installer). |
| `OYAKATA_LANGUAGE` | Use this language tag as the system's (for example `en` or `ja-JP`). The e2e tests set `en`. |

## Saved data

Through 1.x, data a version saved opens in every later version. It also opens when someone goes back one minor release, such as from 1.3.x to any 1.2.x. Changes to what the app saves keep to these rules:

- Only add. A new key may be missing, and without it the app does as it did before.
- Never change what a key means. Put the new meaning under a new key, as `existingWorktree` does: an older version would have taken it for a worktree of the session's own and deleted it.
- When a key goes, keep writing it until the next minor release.
- Never add a version number to `state.json` (`STATE_VERSIONS` in `packages/core`, held by `stateVersion.test.ts`). A version that finds a number it does not know leaves the file as it is and saves nothing to it, so the newer version still finds it.

### Two changes at once

The same thing can be changed from two windows, or by a person and an agent, before either sees the other's change. Neither may be lost without a word:

- Send what was changed, not all that was shown: the fields set and those taken away, or the act itself (this tab, from here to there). With it goes what the change relies on, such as that the thing is still there, or the version that was read.
- The side that saves puts the change to what is saved now, not to what the sender saw. Changes to different things both stand.
- When what the change relies on no longer holds, nothing of it is saved. The sender is told, and what was typed stays where it was typed.
- Reading what was read before gives the same again, to the last digit of a number. A window takes any other value for a change made in it, and sends it.

A test makes both changes from the same start and saves them in both orders. `bothStand` in `packages/core/src/bothOrders.ts` does this; `statePatch.test.ts` uses it for the settings. Look for each change by its value. That every window shows the same is not enough: they can all have lost it.

## Comparing performance

`pnpm perf:compare --previous <release-tag>` builds the tag and `HEAD` in temporary Git working trees. Use `--candidate <ref>` to choose another commit or `--runs <count>` to change the default of two samples per build. Each sample measures the idle app once its agents have run for over 30 seconds, and starts the app 13 times, as a single start swings too much to compare. A start whose sessions are not there after 60 seconds is reported with what its window showed, and measured again once in a new data folder; the table counts such starts for each build, and marks more of them in the candidate. One whose window was never drawn, so that the app opened another in its place, counts as such a start too, and its line says whether everything was there in the new window and after how long. When a page goes for another reason, the comparison fails and says how the app ended, what it printed last and the end of its log. `--starts` measures starts alone, 18 in each run, and leaves out those that take over 1.5 times the ordinary one, counting them apart; `--candidate-first` begins each pair of runs with the candidate. One computer's difference in starts can be off by several percent, so `gh workflow run starts-comparison.yml -f previous=<release-tag> -f candidate=<release-tag or commit>` does this on four computers of GitHub's, two of them in each order, and reports the average. To compare unpacked Windows distributions, give `--previous-exe <path>` and `--candidate-exe <path>` instead, pointing to the two executables in their unpacked directories. The comparison drives them through Node's debugger, which release builds do not open, so pack both with `-c.electronFuses.enableNodeCliInspectArguments=true`.

The comparison drives both builds through the same hidden fixtures, alternating previous and candidate samples. Before each sample, the test gate waits for 30 seconds below 35% CPU with enough free memory (8 GiB by default, or a quarter of memory on smaller machines). The table shows the medians and percentage changes. It leaves the saved performance baselines in place. Builds made from Git refs run their session host from the program itself, without the link to it that a development build otherwise makes in each data folder: with those links, Windows can start reading one build's program from the disk at every start.

Idle CPU readings near zero can vary widely in percentage terms. The table shows the range beside each idle CPU median. It marks **Heavier** if the candidate median exceeds 0.2% of the whole computer, even when the ranges overlap. With at least five runs per build (`--runs 5`), it also marks **Heavier** if the lowest candidate reading exceeds the highest previous reading. All other metrics still mark changes over 20%. Opening the long conversation, opening History and starting a session are timed in the page, from the click to the frame that shows them: waiting for a locator looks only every 50 to 500 ms, and would turn a few milliseconds into a jump.

On Windows a second table says how much of the processors other programs used during each run, and which of them used most. A run where they used more than 20% for over a quarter of the time is not reliable: the comparison waits for them to be quiet and measures it again, up to three times. If it still gets no quiet run, a line starting with `Unreliable:` names the runs, and the numbers are best compared again later. Waiting is limited to 15 minutes before a run and 45 minutes in all.

The CPU of growing conversations differs from run to run by more than a release changes it, so it has a comparison of its own: the workflow **Compare the CPU of growing conversations** (`growing-cpu.yml`). On eight computers of GitHub's it measures the previous release twice, the candidate, and one release that stays the same from one comparison to the next, for 75 seconds each and four times over, after a round with four chats that is not kept: the first on a computer comes out higher than those after it. What comes first after it is still a little higher, so each computer starts with another version, and each version comes first on two. The ranges come from the average of each computer, since what one computer does in its four rounds is not independent. All of this is done for four chats side by side and for one with the whole width, as some of what a chat shows needs room beside the text; each is judged on its own, and a release needs both. And it is done in two scenes, on eight computers each, side by side: **As agents work**, where each conversation grows by an answer a second as its agent stays at work, and its turn ends once a minute with a message of the person's, and **A message a second**, where each grows by a whole turn a second, far more than anyone sends. An agent at work has a mark that moves only where it is seen. So while a reading as agents work goes on, those marks are looked at every two seconds: when they moved in fewer than 85% of the looks, the page was not drawn or they were out of view, and the reading is made again at once, whichever version it is of and whatever it came out at. The report says how many were, by version. So is a reading whose window the app made anew because it was never drawn, which takes the page measured with it; the report counts those apart, by version. A window that goes for any other reason stops the comparison, and every check that fails says the end of the app's log. The marks also stand still on a computer set to reduce motion, where every reading would be made again until the comparison fails. It takes about an hour beside the other checks, and never runs on a computer someone uses. For each, its report says one of these:

- **Measure again**: in this scene, the same version measured twice differs by more than chance (the 95% range of the difference leaves out 0). The other numbers of the scene say nothing then. Measure it anew, both scenes running as always, and read this scene only: the result of the other, a stop or a pass, stands. Never add runs to a comparison made.
- **Stop and look**: as agents work, the low end of the 95% range is above +3%, since the previous release or since the one that stays the same. With a message a second, the low end since the previous release is above +10%: that scene stops only what is far heavier there.
- **Cannot tell**: no low end is above the line, but a range it is judged by is more than 10 points wide and reaches above the line, so growth past it could be in there. In the 30 comparisons made before this was settled those ranges were at most 9.4 wide, but for one of 36. It is not a pass: find the readings far from the rest and why, then measure anew as for **Measure again**. No reading is left out for how it came out.
- **Grew a little**: the low end is above 0, but not above the line. It does not hold up a release; as agents work, its cause is looked for after.
- **No growth found**: none is above 0.

A second table says how much of the time goes to scripts, to working out styles and to layout: these swing less than their total, so one can show a rise the total hides, and where to look for it. It does not decide.

## Layout

```
apps/desktop/        Electron app: main (processes, storage), preload (bridge), renderer (UI)
packages/core/       Sessions, workbenches and the layout tree. Pure functions, unit tested.
```
