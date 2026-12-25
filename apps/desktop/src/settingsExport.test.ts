import assert from 'node:assert/strict'
import { mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs'
import fsp from 'node:fs/promises'
import { syncBuiltinESMExports } from 'node:module'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { after, test } from 'node:test'
import { createInitialState, readSettingsFile, savedState } from '@oyakata/core'
import type { ExportedSettings } from './shared/api.ts'
import { loadAsBuilt } from './mainImports.ts'

const dir = mkdtempSync(join(tmpdir(), 'oyakata-export-'))
after(() => rmSync(dir, { recursive: true, force: true }))
const file = join(dir, 'saved.json')
loadAsBuilt({
  electron: `export const app = { getPath: () => '' }, BrowserWindow = { fromWebContents: () => null },
    dialog = { showSaveDialog: async () => ({ filePath: ${JSON.stringify(file)} }) }`,
  '../appState': `export const appState = () => (${JSON.stringify(savedState(createInitialState()))})`,
})
const { registerSettingsFileIpc } = await import('./main/ipc/settingsFileIpc.ts')
const handlers = new Map<string, (event: object) => Promise<ExportedSettings | null>>()
registerSettingsFileIpc({ handle: (name: string, handler: never) => handlers.set(name, handler) } as never)
const save = () => handlers.get('settings-file:export')!({})

test('a full disk halfway through export leaves the previous settings file intact', async () => {
  const { open } = fsp
  fsp.open = async (...args) => {
    const handle = await open(...args)
    handle.writeFile = async () => {
      await handle.write('xx')
      throw Object.assign(new Error('no room'), { code: 'ENOSPC' })
    }
    return handle
  }
  syncBuiltinESMExports()
  try {
    assert.deepEqual(await save(), { ok: false })
    assert.deepEqual(readdirSync(dir), [])
    writeFileSync(file, 'previous')
    assert.deepEqual(await save(), { ok: false })
    assert.equal(readFileSync(file, 'utf8'), 'previous')
    assert.deepEqual(readdirSync(dir), ['saved.json'])
  } finally {
    fsp.open = open
    syncBuiltinESMExports()
  }
  assert.deepEqual(await save(), { ok: true, path: file })
  assert.ok(readSettingsFile(readFileSync(file, 'utf8')))
  rmSync(file)
})

test('export can create a new settings file', async () => {
  assert.deepEqual(await save(), { ok: true, path: file })
  assert.ok(readSettingsFile(readFileSync(file, 'utf8')))
})
