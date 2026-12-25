# Third-party notices

These notes cover what a tool cannot gather: the agents' icons, code taken from other projects, and what is left out and why. When the app is built, the license and notices of every package bundled into it or loaded by it are added after them, and the whole file goes beside the installed app as `THIRD-PARTY-NOTICES.txt`, or into its `Contents/Resources` folder on macOS (see `apps/desktop/scripts/thirdPartyNotices.ts`).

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

## Diagrams in the chat

A diagram in an agent's reply (a ` ```mermaid ` code block) is drawn with [Mermaid](https://github.com/mermaid-js/mermaid) 12.3.0, which is bundled into the app and loaded the first time a reply has a diagram. Mermaid is MIT licensed:

> Copyright (c) 2014 - 2022 Knut Sveidqvist
>
> Permission is hereby granted, free of charge, to any person obtaining a copy of this software and associated documentation files (the "Software"), to deal in the Software without restriction, including without limitation the rights to use, copy, modify, merge, publish, distribute, sublicense, and/or sell copies of the Software, and to permit persons to whom the Software is furnished to do so, subject to the following conditions:
>
> The above copyright notice and this permission notice shall be included in all copies or substantial portions of the Software.
>
> THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY, FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM, OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE SOFTWARE.

The packages Mermaid uses come with it under their own licenses, all permissive: MIT, ISC, BSD-3-Clause, Apache-2.0 (Chevrotain, which Mermaid's parser uses), and DOMPurify, which is offered under MPL-2.0 or Apache-2.0 and is used here under Apache-2.0. Each package's own license file is in `node_modules`. One is left out: the ELK layout engine (`elkjs`), which Mermaid can load for diagrams laid out with `layout: elk`, is licensed EPL-2.0 or GPL-3.0, so the app does not ship it (`apps/desktop/electron.vite.config.ts` replaces it with `src/renderer/src/elkUnavailable.ts`). Diagrams are laid out with dagre instead, which is MIT licensed. A diagram that asks for the ELK layout cannot be drawn and shows as its code.

## The file editor

A file opened in a pane's tab is shown in [Monaco](https://github.com/microsoft/monaco-editor) 0.57.0, the editor of Visual Studio Code, which is bundled into the app and loaded the first time a file is opened. Only the editor and the colors of each language are used, not its language services. Monaco is MIT licensed:

> Copyright (c) 2016 - present Microsoft Corporation
>
> Permission is hereby granted, free of charge, to any person obtaining a copy of this software and associated documentation files (the "Software"), to deal in the Software without restriction, including without limitation the rights to use, copy, modify, merge, publish, distribute, sublicense, and/or sell copies of the Software, and to permit persons to whom the Software is furnished to do so, subject to the following conditions:
>
> The above copyright notice and this permission notice shall be included in all copies or substantial portions of the Software.
>
> THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY, FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM, OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE SOFTWARE.

Monaco includes code under other licenses, all permissive: MIT, BSD-style and the W3C license (the Marked library and the colors of some languages, listed in its `ThirdPartyNotices.txt` in `node_modules/monaco-editor`), and DOMPurify, which is offered under MPL-2.0 or Apache-2.0 and is used here under Apache-2.0.

The icons of the editor's find box are the font of [Codicons](https://github.com/microsoft/vscode-codicons) by Microsoft Corporation, as Monaco has it, unchanged, under the [Creative Commons Attribution 4.0 International License](https://creativecommons.org/licenses/by/4.0/legalcode).

## Tables in the file editor

A CSV or TSV file's preview reads the table with [d3-dsv](https://github.com/d3/d3-dsv) 3.0.2, bundled into the app. To change one cell in place, `apps/desktop/src/renderer/src/tableCells.ts` reads the file again following the steps of d3-dsv's `parseRows`, and notes where each cell's text starts and ends. d3-dsv is ISC licensed:

> Copyright 2013-2026 Mike Bostock
>
> Permission to use, copy, modify, and/or distribute this software for any purpose with or without fee is hereby granted, provided that the above copyright notice and this permission notice appear in all copies.
>
> THE SOFTWARE IS PROVIDED "AS IS" AND THE AUTHOR DISCLAIMS ALL WARRANTIES WITH REGARD TO THIS SOFTWARE INCLUDING ALL IMPLIED WARRANTIES OF MERCHANTABILITY AND FITNESS. IN NO EVENT SHALL THE AUTHOR BE LIABLE FOR ANY SPECIAL, DIRECT, INDIRECT, OR CONSEQUENTIAL DAMAGES OR ANY DAMAGES WHATSOEVER RESULTING FROM LOSS OF USE, DATA OR PROFITS, WHETHER IN AN ACTION OF CONTRACT, NEGLIGENCE OR OTHER TORTIOUS ACTION, ARISING OUT OF OR IN CONNECTION WITH THE USE OR PERFORMANCE OF THIS SOFTWARE.

## The pairing code for a phone

The QR code that pairs a phone (Settings → Phone) is made with [QR Code Generator for JavaScript](https://github.com/kazuhikoarase/qrcode-generator) 2.0.4, bundled into the app. It is MIT licensed:

> Copyright (c) 2009 Kazuhiko Arase
>
> Permission is hereby granted, free of charge, to any person obtaining a copy of this software and associated documentation files (the "Software"), to deal in the Software without restriction, including without limitation the rights to use, copy, modify, merge, publish, distribute, sublicense, and/or sell copies of the Software, and to permit persons to whom the Software is furnished to do so, subject to the following conditions:
>
> The above copyright notice and this permission notice shall be included in all copies or substantial portions of the Software.
>
> THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY, FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM, OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE SOFTWARE.

"QR Code" is a registered trademark of DENSO WAVE INCORPORATED.

## The terminal's helpers on Windows

The terminal library ([node-pty](https://github.com/microsoft/node-pty)) ships two programs of other projects for starting a terminal on Windows, which go into the app with it.

ConPTY (`conpty.dll` and `OpenConsole.exe`) comes from [Windows Terminal](https://github.com/microsoft/terminal) and is MIT licensed. node-pty carries no license file of its own for it:

> Copyright (c) Microsoft Corporation. All rights reserved.
>
> Permission is hereby granted, free of charge, to any person obtaining a copy of this software and associated documentation files (the "Software"), to deal in the Software without restriction, including without limitation the rights to use, copy, modify, merge, publish, distribute, sublicense, and/or sell copies of the Software, and to permit persons to whom the Software is furnished to do so, subject to the following conditions:
>
> The above copyright notice and this permission notice shall be included in all copies or substantial portions of the Software.
>
> THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY, FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM, OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE SOFTWARE.

[winpty](https://github.com/rprichard/winpty) (`winpty-agent.exe` and `winpty.dll`) is MIT licensed:

> Copyright (c) 2011-2016 Ryan Prichard
>
> Permission is hereby granted, free of charge, to any person obtaining a copy of this software and associated documentation files (the "Software"), to deal in the Software without restriction, including without limitation the rights to use, copy, modify, merge, publish, distribute, sublicense, and/or sell copies of the Software, and to permit persons to whom the Software is furnished to do so, subject to the following conditions:
>
> The above copyright notice and this permission notice shall be included in all copies or substantial portions of the Software.
>
> THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY, FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM, OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE SOFTWARE.

