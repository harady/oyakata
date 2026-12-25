// The past conversations of other machines: asked of those given only, listed by their places, and gone
// once another machine answers to the name. The machine is a stand-in.

import { strict as assert } from 'node:assert'
import { PassThrough } from 'node:stream'
import { test } from 'node:test'
import { loadAsBuilt } from './mainImports.ts'

loadAsBuilt()
const { askPastThere, forgetPastOn, openElsewhereThere, pastThere } = await import('./main/pastThere.ts')
const { setStartFarFolder } = await import('./main/farFolder.ts')
const { FAR_ANSWER } = await import('./shared/farJobs.ts')

const box = { kind: 'ssh', name: 'dev-box' } as const
const ID = '5a1e0000-4444-4222-8333-000000000001'
const conversation = { vendor: 'claude', id: ID, cwd: '/home/me/app', title: 'Paint the shed', createdAt: 1, updatedAt: 2 }

/** What the machine is asked, and answers; nothing for undefined. */
function stand(answer: (call: string, args: unknown[]) => unknown): void {
  setStartFarFolder((machine) => {
    if (machine.name !== box.name) return null
    const [input, output] = [new PassThrough(), new PassThrough()]
    let rest = ''
    input.setEncoding('utf8').on('data', (text: string) => {
      rest += text
      for (let end = rest.indexOf('\n'); end >= 0; end = rest.indexOf('\n')) {
        const { n, call, args } = JSON.parse(rest.slice(0, end)) as { n?: number; call: string; args: unknown[] }
        rest = rest.slice(end + 1)
        const value = n && answer(call, args)
        if (value !== undefined && n) output.write(`\n${FAR_ANSWER}${JSON.stringify({ n, part: JSON.stringify({ ok: true, value }), last: true })}\n`)
      }
    })
    return { input, output, errors: new PassThrough(), ended: new Promise(() => {}), stop: () => {} }
  })
}

test('a machine lists its conversations by their places, till another answers to its name', async () => {
  const asked: unknown[] = []
  stand((call, args) => {
    asked.push([call, ...args])
    return call === 'history:open-elsewhere' ? args[0] === ID : [conversation, { ...conversation, id: '--help' }, 'x']
  })
  assert.equal(await askPastThere([], true), false)
  assert.equal(asked.length, 0)
  assert.equal(await askPastThere([box, { kind: 'wsl', name: 'Stopped' }], true), true)
  assert.deepEqual(asked, [['history:list', 200, true]])
  assert.deepEqual(pastThere(undefined).map((c) => [c.file, c.cwd, c.title]), [[`far:claude:${ID}`, 'ssh://dev-box/home/me/app', 'Paint the shed']])
  assert.equal(pastThere(['codex']).length, 0)
  assert.equal(await askPastThere([box], false), false, 'nothing changed')
  assert.equal(await openElsewhereThere(box, ID), true)
  assert.equal(await openElsewhereThere(box, 'other'), false)
  assert.equal(await openElsewhereThere({ kind: 'wsl', name: 'Stopped' }, ID), false)
  forgetPastOn('ssh:dev-box')
  assert.equal(pastThere(undefined).length, 0)
})
