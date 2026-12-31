import { test } from 'node:test'
import assert from 'node:assert/strict'
import { bothStand } from './bothOrders.ts'

interface Note { title: string; text: string }
const start = (): Note => ({ title: 'Old', text: 'Old' })
const title = { make: () => ({ title: 'New' }), stands: (n: Note) => n.title === 'New' }
const text = { make: () => ({ text: 'New' }), stands: (n: Note) => n.text === 'New' }

test('two changes that both stand in either order pass', async () => {
  await bothStand<Note, Partial<Note>>(start, (saved, sent) => ({ ...saved, ...sent }), title, text)
})

test('one that undoes the other fails, whichever is saved last', async () => {
  // Each sends all it saw.
  const whole = (change: typeof title | typeof text) => ({ ...change, make: (seen: Note) => ({ ...seen, ...change.make() }) })
  await assert.rejects(bothStand<Note, Note>(start, (_saved, sent) => sent, whole(title), whole(text)), /the first change is gone once the second change is saved after it/)
  // Only in the other order.
  const keepsTitle = (saved: Note, sent: Note) => (saved.title === 'New' ? { ...sent, title: 'New' } : sent)
  await assert.rejects(bothStand<Note, Note>(start, keepsTitle, whole(title), whole(text)), /the second change is gone once the first change is saved after it/)
})

test('a look that says yes to anything fails, and so does a change that is never saved', async () => {
  const save = (saved: Note, sent: Partial<Note>) => ({ ...saved, ...sent })
  await assert.rejects(bothStand<Note, Partial<Note>>(start, save, title, { ...text, stands: () => true }), /though only the other was saved/)
  await assert.rejects(bothStand<Note, Partial<Note>>(start, (saved) => saved, title, text), /Saved alone, the first change is not there/)
})
