import assert from 'node:assert/strict'
import { test } from 'node:test'
import { knownPlace, realPlaces } from './main/realPlaces.ts'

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

test('a folder that is gone has no place, and the next one is asked for', async () => {
  const real = (folder: string) => (folder === at('gone') ? Promise.reject(new Error('ENOENT')) : Promise.resolve(folder))
  assert.deepEqual(await realPlaces([at('gone'), at('here')], real, 20), [null, at('here')])
})
