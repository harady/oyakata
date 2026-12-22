import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { loadAsBuilt } from './mainImports.ts'

loadAsBuilt()
const { folderOk, setSessionFolders } = await import('./main/changes.ts')
const { findRepositoriesInside, repositoriesInside, REPOSITORIES_INSIDE_MAX } = await import('./main/repositoriesInside.ts')

const inTemp = async (run: (dir: string) => Promise<void>) => {
  const dir = mkdtempSync(join(tmpdir(), 'oyakata-inside-'))
  try {
    await run(dir)
  } finally {
    setSessionFolders([])
    rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 })
  }
}
const repo = (dir: string) => {
  mkdirSync(dir, { recursive: true })
  execFileSync('git', ['init', '-q', dir], { windowsHide: true })
  return dir
}

test('the repositories in a plain folder are found, one folder further down too', () =>
  inTemp(async (dir) => {
    const web = repo(join(dir, 'web'))
    const api = repo(join(dir, 'services', 'api'))
    repo(join(dir, 'web', 'vendor'))
    repo(join(dir, 'node_modules', 'left'))
    repo(join(dir, '.cache', 'tool'))
    repo(join(dir, 'a', 'b', 'deep'))
    mkdirSync(join(dir, 'docs'))
    assert.deepEqual(await findRepositoriesInside(dir), [api, web])
    assert.deepEqual(await findRepositoriesInside(web), [], 'a repository is shown itself')
    assert.deepEqual(await findRepositoriesInside(join(dir, 'gone')), [])
  }))

test('a folder that holds many repositories is not one project', () =>
  inTemp(async (dir) => {
    for (let i = 0; i <= REPOSITORIES_INSIDE_MAX; i++) mkdirSync(join(dir, `p${i}`, '.git'), { recursive: true })
    assert.deepEqual(await findRepositoriesInside(dir), [])
  }))

test('changes are read in a repository found in a session’s folder, for as long as the session is there', () =>
  inTemp(async (dir) => {
    const web = repo(join(dir, 'shop', 'web'))
    const other = repo(join(dir, 'other', 'web'))
    const shop = join(dir, 'shop')
    setSessionFolders([shop])
    assert.equal(folderOk(web), false)
    assert.deepEqual(await repositoriesInside([shop, join(dir, 'other'), 3]), { [shop]: [web], [join(dir, 'other')]: [other] })
    assert.equal(folderOk(web), true)
    assert.equal(folderOk(other), false, 'not in a folder of no session')
    setSessionFolders([shop, join(dir, 'other')])
    assert.equal(folderOk(other), true, 'found before its session was there')
    assert.deepEqual(await repositoriesInside([web]), {})
    setSessionFolders([])
    assert.equal(folderOk(web), false)
  }))
