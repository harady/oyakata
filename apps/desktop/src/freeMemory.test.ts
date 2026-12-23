import { strict as assert } from 'node:assert'
import { freemem } from 'node:os'
import { test } from 'node:test'
import { freeMemory } from './main/freeMemory.ts'

test('on a Mac, what it keeps of files it has read counts as free', () => {
  // As a Mac with 7 GB said it, 82% of its memory free by its own account.
  assert.equal(freeMemory(() => ({ free: 67_744, fileBacked: 3_482_208, purgeable: 43_536 }), 'darwin'), 3_593_488 * 1024)
  assert.equal(freeMemory(() => ({ free: 67_744 }), 'darwin'), 67_744 * 1024)
})

const near = (said: number) => assert.ok(said > 0 && Math.abs(said - freemem()) < 2 ** 31, `${said}`)

test('not read there, what the system calls free is used', () => {
  near(freeMemory(() => { throw new Error('not read') }, 'darwin'))
  near(freeMemory(() => ({ free: 0 }), 'darwin'))
})

test('elsewhere the system says it, and nothing else is asked', () => {
  let asked = 0
  near(freeMemory(() => { asked++; return { free: 1 } }, 'linux'))
  assert.equal(asked, 0)
})
