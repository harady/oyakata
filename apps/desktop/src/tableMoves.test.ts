import assert from 'node:assert/strict'
import test from 'node:test'
import { cellAfterKey } from './renderer/src/tableMoves.ts'

// Three rows: of 3 cells, of 1 cell, of 2 cells.
const lengths = [3, 1, 2]
const move = (index: number, column: number, key: string, shift = false) => cellAfterKey((i) => lengths[i]!, lengths.length, { index, column }, key, shift)

test('the arrow keys move one cell that way, and stop at the edges', () => {
  assert.deepEqual(move(0, 1, 'ArrowRight'), { index: 0, column: 2 })
  assert.deepEqual(move(0, 2, 'ArrowRight'), { index: 0, column: 2 })
  assert.deepEqual(move(0, 1, 'ArrowLeft'), { index: 0, column: 0 })
  assert.deepEqual(move(0, 0, 'ArrowLeft'), { index: 0, column: 0 })
  assert.deepEqual(move(0, 0, 'ArrowUp'), { index: 0, column: 0 })
  assert.deepEqual(move(2, 1, 'ArrowDown'), { index: 2, column: 1 })
  // Into a shorter row: its last cell.
  assert.deepEqual(move(0, 2, 'ArrowDown'), { index: 1, column: 0 })
  assert.deepEqual(move(2, 1, 'ArrowUp'), { index: 1, column: 0 })
})

test('Tab goes along the row and on to the next, Shift+Tab back, and both leave the table at its ends', () => {
  assert.deepEqual(move(0, 0, 'Tab'), { index: 0, column: 1 })
  assert.deepEqual(move(0, 2, 'Tab'), { index: 1, column: 0 })
  assert.deepEqual(move(1, 0, 'Tab'), { index: 2, column: 0 })
  assert.equal(move(2, 1, 'Tab'), 'leave')
  assert.deepEqual(move(2, 0, 'Tab', true), { index: 1, column: 0 })
  assert.deepEqual(move(1, 0, 'Tab', true), { index: 0, column: 2 })
  assert.equal(move(0, 0, 'Tab', true), 'leave')
})

test('other keys, and Shift with an arrow, do not move', () => {
  assert.equal(move(0, 0, 'ArrowDown', true), null)
  assert.equal(move(0, 0, 'Home'), null)
  assert.equal(move(0, 0, 'a'), null)
})
