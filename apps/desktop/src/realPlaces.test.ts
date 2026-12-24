import assert from 'node:assert/strict'
import { test } from 'node:test'
import { LeadsElsewhere } from './main/drivePath.ts'
import { askPlaces, knownPlace, realPlaces, tellPlaces } from './main/realPlaces.ts'
import { placesTold } from './shared/placesTold.ts'

const at = (name: string) => (process.platform === 'win32' ? `C:\\${name}` : `/${name}`)

test('a drive with a folder that does not answer is asked for no other until it does', async () => {
  const asked: string[] = []
  let answer = (_place: string) => {}
  const real = (folder: string) => {
    asked.push(folder)
    return folder === at('slow') ? new Promise<string>((done) => { answer = done }) : Promise.resolve(at('real'))
  }
  assert.deepEqual(await realPlaces([at('link'), at('slow'), at('next'), null], real, 20), [at('real'), null, null, null])
  assert.deepEqual(asked, [at('link'), at('slow')])
  assert.equal(knownPlace(at('link')), at('real'))
  assert.equal(knownPlace(at('slow')), undefined)
  answer(at('late'))
  await new Promise((done) => setTimeout(done, 5))
  assert.equal(knownPlace(at('slow')), at('late'))
  assert.deepEqual(await realPlaces([at('next')], real, 20), [at('real')])
})

test('two windows that ask at the same time both get the places, each folder being asked for once', async () => {
  const asked: string[] = []
  const real = async (folder: string) => {
    asked.push(folder)
    await new Promise((done) => setTimeout(done, 5))
    return at('real')
  }
  const folders = [at('one'), at('two'), at('three')]
  const [first, second] = await Promise.all([realPlaces(folders, real, 1000), realPlaces(folders, real, 1000)])
  assert.deepEqual(first, folders.map(() => at('real')))
  assert.deepEqual(second, first)
  assert.deepEqual(asked, folders)
})

test('a folder that is gone has no place, and the next one is asked for', async () => {
  const real = (folder: string) => (folder === at('gone') ? Promise.reject(new Error('ENOENT')) : Promise.resolve(folder))
  assert.deepEqual(await realPlaces([at('gone'), at('here')], real, 20), [null, at('here')])
})

test('the list made without a window asks for each folder once, and is told when a place came', async () => {
  const asked: string[] = []
  const real = async (folder: string) => { asked.push(folder); return at('real') }
  let told = 0
  const list = () => askPlaces([at('phone-link'), at('phone-link')], () => { told += 1; list() }, real)
  list()
  list()
  await new Promise((done) => setTimeout(done, 20))
  assert.deepEqual(asked, [at('phone-link')])
  assert.equal(told, 1)
  assert.equal(knownPlace(at('phone-link')), at('real'))
})

test('why a folder has no place is told: not there, not looked up, or no answer', async () => {
  const failing = (code: string) => Promise.reject(Object.assign(new Error(code), { code }))
  const real = (folder: string) => {
    if (folder === at('missing')) return failing('ENOENT')
    if (folder === at('in-a-file')) return failing('ENOTDIR')
    if (folder === at('refused')) return failing('EACCES')
    if (folder === at('share')) return Promise.reject(new LeadsElsewhere())
    if (folder === at('silent')) return new Promise<string>(() => {})
    return Promise.resolve(folder)
  }
  assert.deepEqual(await tellPlaces([at('there'), at('missing'), at('in-a-file'), null, at('share'), at('refused'), at('silent'), at('after')], real, 20), [
    { place: at('there') }, { why: 'gone' }, { why: 'gone' }, { why: 'elsewhere' }, { why: 'elsewhere' }, { why: 'unanswered' }, { why: 'unanswered' }, { why: 'unanswered' },
  ])
})

test('what is not known is told apart from a folder that has no place', () => {
  const placeOf = placesTold(['here', 'gone', 'far', 'silent', 'cut short'], [{ place: 'there' }, { why: 'gone' }, { why: 'elsewhere' }, { why: 'unanswered' }])
  assert.deepEqual(['here', 'gone', 'far', 'silent', 'cut short', 'never asked'].map(placeOf), ['there', undefined, undefined, null, null, null])
  // A New session page with no folder chosen yet keeps no worktree.
  assert.equal(placeOf(''), undefined)
})
