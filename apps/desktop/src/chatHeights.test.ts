import assert from 'node:assert/strict'
import test from 'node:test'
import type { ChatShown } from '@oyakata/core'
import { estimatedHeight, RowHeights, rowAtHeight, widthStep } from './renderer/src/chatHeights.ts'
import { chatColumns } from './shared/chatOutline.ts'

const columns = chatColumns(800)
const question = (id: string, text: string, images: string[] = []): ChatShown => ({ kind: 'user', id, text, images })
const reply = (id: string, text: string): ChatShown => ({ kind: 'text', id, text })
const call = (id: string): ChatShown => ({ kind: 'tool', id, name: 'Read', summary: 'a.ts' })
const keyOf = (block: ChatShown) => `${block.kind}:${block.id}`

test('rows are estimated from what they show', () => {
  const short = estimatedHeight(reply('a', 'Done.'), columns)
  const long = estimatedHeight(reply('b', 'word '.repeat(400)), columns)
  assert.ok(long > short * 5, `${short} → ${long}`)
  // A line break starts a line, and a question with pictures takes their room too.
  assert.ok(estimatedHeight(reply('c', 'a\nb\nc'), columns) > short)
  assert.ok(estimatedHeight(question('d', 'Look', ['data:image/png;base64,']), columns) > estimatedHeight(question('e', 'Look'), columns))
  assert.equal(estimatedHeight(question('d2', 'C:\\a\\b.png\nLook'), columns), estimatedHeight(question('d', 'Look', ['data:image/png;base64,']), columns), 'a picture sent by its path takes the room of one')
  // A call folds to one row whatever its result; a plan shows its first lines only.
  assert.equal(estimatedHeight({ kind: 'tool', id: 'f', name: 'Bash', summary: 'ls', result: 'x\n'.repeat(500) }, columns), estimatedHeight(call('g'), columns))
  const plan = (text: string): ChatShown => ({ kind: 'tool', id: 'h', name: 'ExitPlanMode', summary: '', plan: text })
  assert.equal(estimatedHeight(plan('step\n'.repeat(50)), columns), estimatedHeight(plan('step\n'.repeat(500)), columns))
  // Narrower, a long text takes more lines.
  assert.ok(estimatedHeight(reply('i', 'word '.repeat(400)), chatColumns(400)) > long)
})

test('a row measured takes its measure, at the width it was measured at', () => {
  const heights = new RowHeights()
  heights.setWidth(800)
  const blocks = [question('q', 'Why?'), call('c'), reply('r', 'Because.')]
  const estimated = heights.tops(blocks, keyOf)
  assert.equal(estimated.length, 4)
  assert.equal(estimated[0], 0)
  heights.note('tool:c', 500)
  const measured = heights.tops(blocks, keyOf)
  assert.equal(measured[2]! - measured[1]!, 500)
  assert.equal(measured[1], estimated[1])
  // Nothing measured (a hidden row) is not kept.
  heights.note('text:r', 0)
  assert.equal(heights.tops(blocks, keyOf)[3]! - heights.tops(blocks, keyOf)[2]!, estimated[3]! - estimated[2]!)
  // Within the same step, the width is the same; at another, the rows are estimated anew.
  assert.equal(heights.setWidth(810), false)
  assert.equal(heights.tops(blocks, keyOf)[2]! - heights.tops(blocks, keyOf)[1]!, 500)
  assert.equal(heights.setWidth(500), true)
  const narrower = heights.tops(blocks, keyOf)
  assert.notEqual(narrower[2]! - narrower[1]!, 500)
  assert.equal(widthStep(810), widthStep(800))
})

test('a conversation that grows has only its end worked out again, to what all of it worked out anew gives', () => {
  const heights = new RowHeights()
  heights.setWidth(800)
  const noted = new Map<string, number>()
  const anew = (blocks: readonly ChatShown[]) => {
    const fresh = new RowHeights()
    fresh.setWidth(800)
    for (const [key, px] of noted) fresh.note(key, px)
    return fresh.tops(blocks, keyOf)
  }
  let looks = 0
  const counted = (block: ChatShown) => {
    looks++
    return keyOf(block)
  }
  let blocks: ChatShown[] = Array.from({ length: 2000 }, (_, i) => reply(String(i), 'word '.repeat(i % 90)))
  const look = () => {
    looks = 0
    const tops = heights.tops(blocks, counted)
    assert.deepEqual(tops, anew(blocks))
    return tops
  }
  /** A row laid out, as the chat measures those it draws. */
  const measure = (at: number, px: number) => {
    heights.note(keyOf(blocks[at]!), px, blocks, at)
    noted.set(keyOf(blocks[at]!), px)
  }
  look()
  assert.equal(looks, 2000)
  assert.equal(look(), look(), 'nothing changed: the same')
  assert.equal(looks, 0)
  // Grown by a turn, and its rows measured.
  blocks = [...blocks, question('q', 'And then?'), reply('r', 'Done.')]
  look()
  assert.equal(looks, 2)
  measure(2001, 333)
  measure(1990, 77)
  look()
  assert.equal(looks, 12)
  // Measured at what it took already: nothing to work out.
  measure(1990, 77)
  look()
  assert.equal(looks, 0)
  // The last turn folded: fewer rows, others in their place.
  blocks = [...blocks.slice(0, 1995), call('folded'), blocks.at(-1)!]
  look()
  assert.equal(looks, 2)
  // Cut short, and older rows read before the first.
  blocks = blocks.slice(0, 1200)
  look()
  assert.equal(looks, 0)
  blocks = [call('older'), ...blocks]
  look()
  assert.equal(looks, 1201)
  // Measured as one of other rows than the last worked out: where it is now is not known.
  const before = blocks
  blocks = [...blocks, call('after')]
  look()
  heights.note(keyOf(before[3]!), 444, before, 3)
  noted.set(keyOf(before[3]!), 444)
  look()
  assert.equal(looks, 1202)
  // At another width all is estimated anew.
  heights.setWidth(500)
  looks = 0
  heights.tops(blocks, counted)
  assert.equal(looks, 1202)
})

test('the latest rows measured are kept', () => {
  const heights = new RowHeights()
  heights.setWidth(800)
  const first = call('first')
  heights.note(keyOf(first), 999)
  for (let i = 0; i < 4000; i++) heights.note(`tool:${i}`, 50)
  assert.notEqual(heights.of(first, keyOf(first)), 999)
  assert.equal(heights.of(call('3999'), 'tool:3999'), 50)
})

test('the row at a height', () => {
  const tops = new Float64Array([0, 40, 140, 180])
  assert.equal(rowAtHeight(tops, -10), 0)
  assert.equal(rowAtHeight(tops, 0), 0)
  assert.equal(rowAtHeight(tops, 39), 0)
  assert.equal(rowAtHeight(tops, 40), 1)
  assert.equal(rowAtHeight(tops, 179), 2)
  assert.equal(rowAtHeight(tops, 500), 2)
})
