# Usage data

Oyakata sends which features and settings you use, how often something fails, and how fast the app runs. Never your conversations or files. This page lists everything that is sent.

A release configured to send usage data does so by default. To turn collection off, open **Settings → General → Privacy** and clear **Share usage data**. This stops collection for all windows, cancels pending delivery and deletes the local counters and their random installation ID. If you enable it again, collection starts with a new ID. This setting does not delete events already received.

Set `DO_NOT_TRACK=1` or `OYAKATA_TELEMETRY_DISABLED=1` before starting Oyakata to disable collection regardless of the switch ([how](#to-send-nothing-at-all)). Development builds, CI, automated tests, runs with a separate data folder and builds without a project token do not collect or send counts.

## To send nothing at all

A first start sends records before you can reach the switch: that the app was installed and is in use, and, when an agent program is found, that setup got that far. To keep those back too, set `DO_NOT_TRACK` to `1` before the first start:

- **Windows:** before you open the installer, search the Start menu for **Edit environment variables for your account**, open it and add a new user variable named `DO_NOT_TRACK` with the value `1`.
- **macOS:** run `launchctl setenv DO_NOT_TRACK 1` in a terminal, then open Oyakata. It holds until you log out or the Mac restarts.
- **Linux:** start it from a terminal with `DO_NOT_TRACK=1 oyakata`, or with the AppImage's file in place of `oyakata`.

Then clear **Share usage data** as well: nothing is sent from then on, with the variable or without it.

## What goes to the receiver

A request carries the project's public ingestion token (`api_key`) and a `batch` of records. There are four kinds of record (`event`), and nothing else:

- `in_use`: Oyakata is in use. At most one in each clock hour, and only in an hour in which a person did something in it or an agent worked, with only `distinct_id`, `day`, `version`, `os` and `$process_person_profile`.
- `first_start`: a new installation was started for the first time. The same fields as `in_use`.
- `setup_progress`: a new installation got further in its setup: an agent program was found, an agent session was started, or a conversation was begun. The same fields as `in_use`, and `setup_step` with one of `agent_found`, `session_started` and `message_sent`. One for each step reached, so at most three for an installation.
- `usage_day`: one for each day Oyakata was used, with these `properties`:

| Property | Value |
| --- | --- |
| `distinct_id` | A random UUID generated in this installation's Oyakata data folder |
| `day` | The UTC date the counts are for |
| `version` | The app's numeric release version. If the app was updated during the day, the newer one |
| `os` | `win32` (Windows), `darwin` (macOS) or `linux` |
| The counters below | That day's totals, each capped at 65,535. A counter that stayed at zero is left out |
| The values below | Each one of the words listed for it, never other text |
| `$process_person_profile` | Always `false`: no person profile is wanted |

| Counter | Meaning |
| --- | --- |
| `app_started` | The desktop app started. Opening another window does not count. |
| `workbench_created` | An additional workbench was created. Reopening it does not count. |
| `agent_started_claude`, `agent_started_codex`, `agent_started_grok`, `agent_started_antigravity`, `agent_started_other` | A fresh agent launch succeeded, by agent. Reattaching to a running agent, resuming a conversation and opening a plain shell do not count. |
| `chat_only_started` | A fresh agent launch succeeded in chat-only mode. Included in the agent starts above. |
| `session_message_delivered` | A message sent between sessions was confirmed delivered. A queued message counts on delivery. |
| `failed_agent_start` | A fresh agent launch failed. |
| `failed_message_delivery` | A held message expired or lost its receiver. |
| `failed_crash` | The main process had an uncaught exception, or a renderer crashed. |
| `used_handoff` | A conversation was handed off to another agent. |
| `used_changes` | The Changes panel was brought up. |
| `used_jump`, `used_search` | The jump palette, or the search for a file or for text, was opened. |
| `used_editor`, `used_browser`, `used_scheduled` | A file tab, a web page tab or the Scheduled tab was opened. Which file or page is not recorded. |
| `used_workbench_switch` | Another workbench was shown. |

| Value | Meaning | Words |
| --- | --- | --- |
| `setup_step` | How far the installation has come, the furthest ever: installed, an agent program found, an agent session started, a conversation begun | `installed`, `agent_found`, `session_started`, `message_sent` |
| `startup_time` | From the start of the app to its first window being ready: the slowest of the day | `under_1s`, `under_2s`, `under_4s`, `under_8s`, `8s_or_more` |
| `memory_use` | The memory of the app's own processes (not the agents or the session host): the most seen that day | `under_300mb`, `under_500mb`, `under_800mb`, `under_1200mb`, `under_2000mb`, `2000mb_or_more` |
| `setting_theme` | The theme setting | `system`, `light`, `dark` |
| `setting_language` | The language setting | `system`, `en`, `ja` |
| `setting_session_view` | How new sessions open | `chat`, `terminal` |
| `setting_default_agent` | The agent new sessions start with. Any other, including one you added, is `other` | `claude`, `codex`, `grok`, `antigravity`, `shell`, `other` |
| `setting_permission` | The permission mode chosen for that agent | `agent_default`, `plan`, `manual`, `default`, `read-only`, `acceptEdits`, `workspace-write`, `auto`, `bypassPermissions`, `full-access` |
| `setting_keep_awake` | Keeping the computer awake | `on`, `agent`, `off` |
| `setting_notify_finished` | How a finished agent is announced | `system`, `sound`, `unread` |
| `setting_notify_needs_you` | How an agent waiting for you is announced | `system`, `sound`, `unread` |
| `setting_phone` | Whether the phone page is on | `on`, `off` |

The request sends no cookies. Its HTTP headers are the ones the app's runtime puts on any request (`User-Agent: node`).

## When it is sent

`in_use` is sent when Oyakata starts, and after that at the first activity of each clock hour (UTC): a click, a key press or scrolling in one of its windows, or an agent starting, continuing or finishing work. Moving the pointer over a window does not count, and nothing about what was done is sent. An hour with no activity, or one that passed unsent because the computer slept or was offline, is not sent.

`first_start` is sent at once, the first time a new installation is started: once for an installation, so not after an update, a reinstall that kept the data folder, or turning usage data off and on again. If it cannot be sent, it is tried again like a day. It, the first `in_use` and a `setup_progress` for an agent program already there leave before you can reach the switch in Settings; to send nothing at all, [set the variable before the first start](#to-send-nothing-at-all).

`setup_progress` is sent as it happens, so when each step was reached can be seen. Steps reached together, or while the computer is offline, go as one record with the furthest of them; one that cannot be sent is tried again like a day. Only installations first started on a version that has this record send it: not an updated one, and not one where usage data was turned off and on again.

A day's counts (`usage_day`) are sent once it is over (UTC): when Oyakata is first started on a later day, or, if it was left running, shortly after midnight. Today's counts never leave the computer today; how far a new installation has come is the one thing said sooner, as above. Days that could not be sent go together in one later request, tried at the next start and every 15 minutes while running; at most the latest 30 such days are kept.

Until then the totals are in Oyakata's data folder (`telemetry-counts.json`). It does not store individual actions or their times; of `in_use` it keeps only the last hour sent. A day is removed from the file once the receiver has taken it. If the app stops while a request is under way, a day can arrive twice with the same totals: to aggregate, take one `usage_day` record for each installation and day, and one `first_start` for each installation. `in_use` can likewise arrive twice for an hour, and a `setup_progress` twice for a step.

Requests go directly to PostHog Cloud in the US. The endpoint sees the source IP while handling the connection, and works out an approximate location from it (country, region, city and the like). The event body has no IP address or location, and Oyakata requests no person profile. Before distributing a connected build, configure the US project to discard client IPs, verify the stored fields with synthetic data, then supply only the public ingestion token as `OYAKATA_POSTHOG_PROJECT_TOKEN` at build time. [PostHog data storage settings](https://posthog.com/docs/privacy/data-storage)

The installation ID comes from a random number generator. Usage collection never reads vendor sign-in files, account identities, hostnames, hardware IDs, prompts, replies, terminal output, files or paths, repository or branch names, session or workbench names, error messages, or stack traces. Diagnostic bundles are separate and remain under your control.
