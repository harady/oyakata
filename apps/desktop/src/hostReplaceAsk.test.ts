import assert from 'node:assert/strict'
import test from 'node:test'
import { hostReplaceAsk } from './renderer/src/hostReplaceAsk.ts'

/** The asker, with its question shown when the check says. */
function made(answer: boolean) {
  const asked: string[] = []
  const started: string[][] = []
  const later: (() => void)[] = []
  const refused = hostReplaceAsk(
    (r) => {
      asked.push(r.machine)
      return answer
    },
    (ids) => started.push(ids),
    (run) => later.push(run),
  )
  const show = (): void => {
    for (const run of later.splice(0)) run()
  }
  return { refused, asked, started, show }
}

const old = (machine: string) => ({ machine, sessions: 2 })

test('the sessions of one machine refused together are asked about once, and all start again on Yes', () => {
  const a = made(true)
  a.refused('s1', old('Ubuntu'))
  a.refused('s2', old('Ubuntu'))
  a.refused('s2', old('Ubuntu'))
  a.show()
  assert.deepEqual(a.asked, ['Ubuntu'])
  assert.deepEqual(a.started, [['s1', 's2']])
})

test('on No none starts, and a session refused anew is asked about again', () => {
  const a = made(false)
  a.refused('s1', old('Ubuntu'))
  a.refused('s2', old('Ubuntu'))
  a.show()
  assert.deepEqual(a.started, [])
  a.refused('s1', old('Ubuntu'))
  a.show()
  assert.deepEqual(a.asked, ['Ubuntu', 'Ubuntu'])
})

test('each machine has its own question', () => {
  const a = made(true)
  a.refused('s1', old('Ubuntu'))
  a.refused('s2', old('Debian'))
  a.show()
  assert.deepEqual(a.asked, ['Ubuntu', 'Debian'])
  assert.deepEqual(a.started, [['s1'], ['s2']])
})
