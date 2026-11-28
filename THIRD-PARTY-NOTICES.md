# Third-party notices

## Agent icons

`apps/desktop/src/renderer/src/assets/agents/` holds the icons Oyakata shows next to each agent, so you can tell at a glance which agent a tab or a list item runs. Each one is the vendor's own icon, taken from its official website, and is used only to identify that vendor's agent.

| File | Source | Owner |
| --- | --- | --- |
| `claude.svg` | https://claude.com/icon.svg | Anthropic (Claude, Claude Code) |
| `codex.svg` | https://openai.com/favicon.svg | OpenAI (Codex) |
| `grok.svg` | https://grok.com/images/favicon.svg | xAI (Grok) |
| `antigravity.svg` | https://antigravity.google/favicon.svg | Google (Antigravity) |

Changes made for display in the app: the Codex icon drops its background disc, is cropped to the mark and is drawn black (white on a dark theme); the Grok icon drops an embedded background blur; the Antigravity icon drops its background disc and is cropped to the mark. The shapes are otherwise unchanged.

These icons are trademarks of their owners. They are not covered by this repository's MIT license, and their use here does not imply any endorsement by, or affiliation with, their owners.
