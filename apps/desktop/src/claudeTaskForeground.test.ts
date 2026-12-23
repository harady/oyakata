import { test } from 'node:test'
import assert from 'node:assert/strict'
import { ClaudeTasks } from './main/claudeTasks.ts'

const holder = () => new ClaudeTasks(() => {}, () => {})

test('a task the turn waits for is found at once, or once it starts, and not once it moved or ended', async () => {
  const tasks = holder()
  const waiting = tasks.foregroundTask('toolu_1', 1_000)
  tasks.accept({ kind: 'task-foreground', id: 'b1', toolUseId: 'toolu_1' })
  assert.equal(await waiting, true)
  assert.equal(await tasks.foregroundTask('toolu_1', 10), true)
  // Moved to the background, it is listed and no longer one to move.
  tasks.accept({ kind: 'task-started', id: 'b1', task: 'shell', description: 'Build' })
  assert.equal(await tasks.foregroundTask('toolu_1', 10), false)
  tasks.accept({ kind: 'task-foreground', id: 'b2', toolUseId: 'toolu_2' })
  tasks.accept({ kind: 'task-ended', id: 'b2', status: 'completed' })
  assert.equal(await tasks.foregroundTask('toolu_2', 10), false)
})

test('one that never starts is not found, and the process ending tells those still waiting', async () => {
  const tasks = holder()
  assert.equal(await tasks.foregroundTask('toolu_9', 20), false)
  tasks.accept({ kind: 'task-foreground', id: 'b3', toolUseId: 'toolu_3' })
  const other = tasks.foregroundTask('toolu_4', 60_000)
  tasks.end()
  assert.equal(await other, false)
  assert.equal(await tasks.foregroundTask('toolu_3', 10), false)
})
