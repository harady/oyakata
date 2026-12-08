# Usage counts

In a release configured to send usage counts, Oyakata shares them by default. To turn collection off, open **Settings → General → Privacy** and clear **Share usage counts**. This stops collection for all windows, cancels pending delivery and deletes the local counters and their random installation ID. If you enable it again, collection starts with a new ID. This setting does not delete events already received.

Set `DO_NOT_TRACK=1` or `OYAKATA_TELEMETRY_DISABLED=1` before starting Oyakata to disable collection regardless of the switch. Development builds, CI, automated tests, runs with a separate data folder and builds without a project token do not collect or send counts.

## What goes to the receiver

A request carries the project's public ingestion token (`api_key`) and a `batch` of records. Each record is an `event` name with these `properties`, and nothing else:

| Property | Value |
| --- | --- |
| `distinct_id` | A random UUID generated in this installation's Oyakata data folder |
| `day` | The UTC date the count is for |
| `version` | The app's numeric release version |
| `os` | `win32` (Windows), `darwin` (macOS) or `linux` |
| `count` | That day's total, capped at 65,535 per category, version and day |
| `agent` or `kind` | The category, on the two events below that have one |
| `$geoip_disable` | Always `true`: no geolocation is wanted |
| `$process_person_profile` | Always `false`: no person profile is wanted |

The request sends no cookies. Its HTTP headers are the ones the app's runtime puts on any request (`User-Agent: node`).

| Event | Meaning | Additional property |
| --- | --- | --- |
| `app_started` | The desktop app started. Opening another window does not count. | None |
| `workbench_created` | An additional workbench was created. Reopening it does not count. | None |
| `agent_started` | A fresh agent launch succeeded. Reattaching to a running agent, resuming a conversation and opening a plain shell do not count. | `agent`: `claude`, `codex`, `grok`, `antigravity` or `other` |
| `chat_only_started` | A fresh agent launch succeeded in chat-only mode. Included in agent starts above. | None |
| `session_message_delivered` | A message sent between sessions was confirmed delivered. A queued message counts on delivery. | None |
| `operation_failed` | A fresh agent launch failed, a held message expired or lost its receiver, or the main process had an uncaught exception or a renderer crashed. | `kind`: `agent_start`, `message_delivery` or `crash` |

Oyakata keeps unsent totals in its data folder (`telemetry-counts.json`), including on a short run. It retries previous totals on startup and sends changes at most once per 15-minute interval while running. It does not store individual actions or their times. Updates carry the cumulative total. To aggregate, take the maximum count for each installation, UTC day, version, OS, event and category, then sum those maxima. An interrupted or repeated delivery therefore does not count an action twice.

Requests go directly to PostHog Cloud in the EU. The endpoint sees the source IP while handling the connection. The event body has no IP address. Oyakata requests no geolocation or person profile. Before distributing a connected build, configure the EU project to discard client IPs and turn off GeoIP enrichment, verify the stored fields with synthetic data, then supply only the public ingestion token as `OYAKATA_POSTHOG_PROJECT_TOKEN` at build time. [PostHog data storage settings](https://posthog.com/docs/privacy/data-storage)

The installation ID comes from a random number generator. Usage collection never reads vendor sign-in files, account identities, hostnames, hardware IDs, prompts, replies, terminal output, files or paths, repository or branch names, session or workbench names, error messages, or stack traces. Diagnostic bundles are separate and remain under your control.
