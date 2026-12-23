// The distributions of WSL a session can run in, as `wsl.exe -l -v` lists them.

import { strict as assert } from 'node:assert'
import { test } from 'node:test'
import { loadAsBuilt } from './mainImports.ts'

loadAsBuilt()
const { parseWslList } = await import('./main/wslDistributions.ts')

test('those of WSL 2 a session can run in, the default one marked, Docker Desktop’s left out', () => {
  const listed = [
    '  NAME              STATE           VERSION',
    '* Ubuntu-24.04      Running         2',
    '  docker-desktop    Stopped         2',
    '  Debian            Stopped         2',
    '  Legacy            Stopped         1',
    '',
  ].join('\r\n')
  assert.deepEqual(parseWslList(listed), [
    { name: 'Ubuntu-24.04', running: true, isDefault: true },
    { name: 'Debian', running: false, isDefault: false },
  ])
})

test('read as UTF-16 by a wsl.exe that does not write UTF-8, and with its words in another language', () => {
  const listed = '  名前   状態   バージョン\r\n* Ubuntu   実行中   2\r\n'
  // Neither running nor stopped: a word it does not know says nothing.
  assert.deepEqual(parseWslList(listed.split('').join('\0')), [{ name: 'Ubuntu', running: null, isDefault: true }])
  // A state of more than one word.
  assert.deepEqual(parseWslList('  NAME   STATE   VERSION\r\n  Debian    Wird ausgeführt    2\r\n* Ubuntu   En cours d’exécution   2\r\n'), [
    { name: 'Debian', running: null, isDefault: false },
    { name: 'Ubuntu', running: null, isDefault: true },
  ])
  assert.equal(parseWslList('  NAME   STATE   VERSION\r\n  Debian   Installing   2\r\n')[0]?.running, null)
  assert.deepEqual(parseWslList(''), [])
  assert.deepEqual(parseWslList('Windows Subsystem for Linux has no installed distributions.\r\n'), [])
})
