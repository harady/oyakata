import { test } from 'node:test'
import assert from 'node:assert/strict'
import { fileLinkPosition, fileLinkTarget, findPathsInLine, isNetworkPath, pathPieces, runsWhenOpened } from './index.ts'

test('files that run when opened are told apart from those that are only shown', () => {
  for (const p of ['scripts/setup.cmd', 'C:\\tools\\a.EXE', 'x/run.ps1', 'a.lnk', 'b.url', 'c.hta', 'install.sh', 'App.app/', 'tools/build.py', 'gen.rb', 'x.pl', 'a.php', 'm.ahk']) {
    assert.equal(runsWhenOpened(p), true, p)
  }
  // Installers, disk images, remote desktop and theme files, and pages that open another file.
  for (const p of ['a.msix', 'b.appinstaller', 'c.diagcab', 'd.rdp', 'e.theme', 'f.iso', 'g.vhdx', 'h.webloc', 'i.fileloc', 'j.flatpakref',
    'k.wsb', 'l.ins', 'm.hlp', 'n.accde', 'o.udl', 'p.ps2xml', 'q.msh1', 'r.vbp', 's.printerexport', 't.appcontent-ms', 'u.action', 'v.kext']) {
    assert.equal(runsWhenOpened(p), true, p)
  }
  // A stream of a file (Windows), whatever its name ends with.
  for (const p of ['C:\\work\\tool.exe::$DATA', 'C:\\work\\notes.txt:tool.exe', 'C:\\work\\notes.txt:hidden']) assert.equal(runsWhenOpened(p), true, p)
  for (const p of ['src/app.ts', 'README.md', 'notes.txt', 'Makefile', '.bashrc', 'data.json', 'C:\\work\\notes.txt']) assert.equal(runsWhenOpened(p), false, p)
  // The extensions the computer runs (Windows' PATHEXT), with or without their dot.
  assert.equal(runsWhenOpened('tool.oyk', ['.COM', '.OYK']), true)
  assert.equal(runsWhenOpened('tool.oyk', ['.COM']), false)
})

const paths = (text: string) => findPathsInLine(text).map((p) => [text.slice(p.start, p.end), p.path, p.line, p.column])

test('paths in terminal output are found with their line and column', () => {
  assert.deepEqual(paths('Edited src/app.ts and docs/a.md.'), [
    ['src/app.ts', 'src/app.ts', undefined, undefined],
    ['docs/a.md', 'docs/a.md', undefined, undefined],
  ])
  assert.deepEqual(paths('  at C:\\work\\app\\main.ts:12:5'), [['C:\\work\\app\\main.ts:12:5', 'C:\\work\\app\\main.ts', 12, 5]])
  assert.deepEqual(paths('error in ./lib/x.js:7'), [['./lib/x.js:7', './lib/x.js', 7, undefined]])
  assert.deepEqual(paths('cat /home/me/notes.txt'), [['/home/me/notes.txt', '/home/me/notes.txt', undefined, undefined]])
  assert.deepEqual(paths('see ..\\README.md'), [['..\\README.md', '..\\README.md', undefined, undefined]])
})

test('commands, web addresses and words with a slash are not paths', () => {
  assert.deepEqual(paths('Run /compact to make room'), [])
  assert.deepEqual(paths('open https://example.com/docs/a.html now'), [])
  assert.deepEqual(paths('either and/or works'), [])
  assert.deepEqual(paths('x=abc/def.ts'), [])
})

test('a link in a message points to a file only when it names one on this computer', () => {
  assert.equal(fileLinkTarget('src/app.ts'), 'src/app.ts')
  assert.equal(fileLinkTarget('src/app.ts#L12C5'), 'src/app.ts')
  assert.deepEqual(fileLinkPosition('src/app.ts#L12C5'), { line: 12, column: 5 })
  assert.deepEqual(fileLinkPosition('src/app.ts#L12'), { line: 12, column: 1 })
  for (const href of ['a.ts#intro', 'a.ts#L0C5', 'a.ts#L12C0', 'a.ts#L12C10000000000000000']) {
    assert.equal(fileLinkPosition(href), undefined)
  }
  assert.equal(fileLinkTarget('src/app.ts:12'), 'src/app.ts')
  assert.equal(fileLinkTarget('docs/a.md#intro'), 'docs/a.md')
  assert.equal(fileLinkTarget('docs/a%20b.md'), 'docs/a b.md')
  assert.equal(fileLinkTarget('C:\\work\\a.ts'), 'C:\\work\\a.ts')
  assert.equal(fileLinkTarget('C:/work/a.ts:3:1'), 'C:/work/a.ts')
  for (const href of ['https://example.com/a.md', 'mailto:me@example.com', 'javascript:alert(1)', 'file:///C:/a.txt', '#intro', '', undefined]) assert.equal(fileLinkTarget(href), null, String(href))
  // Another computer's files are never looked at.
  for (const href of ['//host/share/a.txt', '\\\\host\\share\\a.txt', '%5C%5Chost%5Cshare%5Ca.txt', '\\\\?\\UNC\\host\\share\\a.txt', '/\\host/a.txt']) assert.equal(fileLinkTarget(href), null, href)
  assert.equal(isNetworkPath('\\\\host\\a'), true)
  assert.equal(isNetworkPath('C:\\a'), false)
})

test('a chat message is cut into plain words and the file paths it names', () => {
  assert.deepEqual(pathPieces('See src/app.ts:12 and docs/notes.md.'), [
    { text: 'See ' },
    { text: 'src/app.ts:12', path: 'src/app.ts' },
    { text: ' and ' },
    { text: 'docs/notes.md', path: 'docs/notes.md' },
    { text: '.' },
  ])
  assert.deepEqual(pathPieces('one\nC:\\work\\a.txt'), [{ text: 'one\n' }, { text: 'C:\\work\\a.txt', path: 'C:\\work\\a.txt' }])
  // Web addresses and commands stay words.
  assert.deepEqual(pathPieces('Run /compact, then see https://example.com/a/b.html'), [{ text: 'Run /compact, then see https://example.com/a/b.html' }])
  assert.deepEqual(pathPieces(''), [])
})
