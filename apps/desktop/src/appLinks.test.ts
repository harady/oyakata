import assert from 'node:assert/strict'
import { test } from 'node:test'
import { appLinkScheme } from './shared/appLinks.ts'

test('a link of another app is one the app offers to open', () => {
  for (const [url, scheme] of [
    ['obsidian://open?vault=Notes&file=Plan', 'obsidian'],
    ['OBSIDIAN://open', 'obsidian'],
    ['things:///show?id=today', 'things'],
    ['vscode://file/C:/work/a.ts', 'vscode'],
    ['mailto:me@example.com', 'mailto'],
  ] as const) assert.equal(appLinkScheme(url), scheme, url)
})

test('web pages, files, scripts and the system’s own addresses are none', () => {
  for (const url of [
    'https://example.com', 'http://localhost', 'file:///C:/Windows/System32/calc.exe', 'javascript:alert(1)', 'javascript://%0aalert(1)', 'data:text/html,x',
    'ms-msdt:/id PCWDiagnostic', 'ms-settings://privacy', 'MS-Word://x', 'search-ms://query=x', 'windowsdefender://threat', 'x-apple.systempreferences://x',
    'ssh://-oProxyCommand=x', 'smb://host/share', 'shell://x', 'C:/work/a.ts', 'C://work/a.ts', 'src/a.ts:12', 'obsidian:open', 'obsidian://',
    'obsidian://a b', 'obsidian://a\nb', '#intro', '', null, undefined, 1,
  ]) assert.equal(appLinkScheme(url), null, String(url))
})
