import assert from 'node:assert/strict'
import { test } from 'node:test'
import { appLinkScheme, shownAppLink } from './shared/appLinks.ts'

test('a link of another app is one the app offers to open', () => {
  for (const [url, scheme] of [
    ['obsidian://open?vault=Notes&file=Plan', 'obsidian'],
    ['OBSIDIAN://open', 'obsidian'],
    ['things:///show?id=today', 'things'],
    ['notion://page/1', 'notion'],
    ['mailto:me@example.com', 'mailto'],
  ] as const) assert.equal(appLinkScheme(url), scheme, url)
})

test('web pages, files, scripts and the system’s own addresses are none', () => {
  for (const url of [
    'https://example.com', 'http://localhost', 'file:///C:/Windows/System32/calc.exe', 'javascript:alert(1)', 'javascript://%0aalert(1)', 'data:text/html,x',
    'ms-msdt:/id PCWDiagnostic', 'ms-settings://privacy', 'MS-Word://x', 'search-ms://query=x', 'windowsdefender://threat', 'x-apple.systempreferences://x',
    'search://x', 'vbscript://x', 'data://x', 'oyakata://new?message=x', 'oyakata-media://x', 'OYAKATA://new', 'ssh://-oProxyCommand=x', 'smb://host/share', 'shell://x', 'C:/work/a.ts', 'C://work/a.ts', 'src/a.ts:12', 'obsidian:open', 'obsidian://',
    'obsidian://a b', 'obsidian://a\nb', '#intro', '', null, undefined, 1,
  ]) assert.equal(appLinkScheme(url), null, String(url))
})

test('kinds that are never offered, however they are written', () => {
  for (const scheme of [
    'vscode', 'vscode-insiders', 'vscodium', 'cursor', 'windsurf', 'windsurf-next', 'jetbrains', 'jetbrains-gateway', 'zed', 'idea', 'steam', 'microsoft-edge', 'microsoft-edge-holographic',
    'itms', 'itms-services', 'itms-apps', 'x-github-client', 'x-github-desktop-auth', 'github-windows', 'github-mac', 'sourcetree', 'gitkraken', 'git', 'git-client', 'git+ssh',
    'ms-settings', 'search-ms', 'x-apple.systempreferences', 'oyakata', 'oyakata-image',
  ]) for (const written of [scheme, scheme.toUpperCase(), scheme[0]!.toUpperCase() + scheme.slice(1)]) assert.equal(appLinkScheme(written + '://open'), null, written)
})

test('the address shown can be read, and hides nothing', () => {
  assert.equal(shownAppLink('obsidian://open?vault=Notes&file=My%20plan%2Fa'), 'obsidian://open?vault=Notes&file=My%20plan%2Fa')
  assert.equal(shownAppLink('obsidian://open?file=' + encodeURIComponent('設計メモー') + '%2Fa'), 'obsidian://open?file=設計メモー%2Fa')
  // Text turned around, letters written right to left, and ones that cannot be seen, coded or not.
  for (const c of ['\u202e', '\u2066', '\u200f', '\u200b', '\u2060', '\ufeff', '\u3164', '\u3000', '\u00a0', '\u0085', '\u05d0', '\u0627', '\u{e0041}']) {
    const coded = encodeURIComponent(c)
    assert.equal(shownAppLink('x-note://a' + c + 'b'), 'x-note://a' + coded + 'b', coded)
    assert.equal(shownAppLink('x-note://a' + coded + 'b'), 'x-note://a' + coded + 'b', coded)
  }
  assert.equal(shownAppLink('x-note://%ff%E3%81'), 'x-note://%ff%E3%81')
})
