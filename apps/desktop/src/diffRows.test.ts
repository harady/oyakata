import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { DiffLine } from '@oyakata/core'
import { diffRows } from './renderer/src/diffRows.ts'

const line = (kind: DiffLine['kind'], text = kind): DiffLine => ({ kind, text })

test('a kept line sits on both sides, and a gap on a row of its own', () => {
  assert.deepEqual(diffRows([line('ctx'), line('gap'), line('ctx')]), [
    { left: 0, right: 0 },
    { gap: 1 },
    { left: 2, right: 2 },
  ])
})

test('removed lines pair with the added lines that follow, one for one', () => {
  assert.deepEqual(diffRows([line('del'), line('del'), line('add'), line('add')]), [
    { left: 0, right: 2 },
    { left: 1, right: 3 },
  ])
})

test('the longer side of a change has nothing beside its extra lines', () => {
  assert.deepEqual(diffRows([line('del'), line('add'), line('add'), line('add'), line('ctx')]), [
    { left: 0, right: 1 },
    { left: undefined, right: 2 },
    { left: undefined, right: 3 },
    { left: 4, right: 4 },
  ])
  assert.deepEqual(diffRows([line('del'), line('del'), line('ctx')]), [
    { left: 0, right: undefined },
    { left: 1, right: undefined },
    { left: 2, right: 2 },
  ])
})

test('an added line that comes before a removed one is not paired with it', () => {
  assert.deepEqual(diffRows([line('add'), line('del')]), [
    { left: undefined, right: 0 },
    { left: 1, right: undefined },
  ])
})

test('every line lands in exactly one row', () => {
  const lines = ['ctx', 'del', 'add', 'del', 'gap', 'add', 'add', 'ctx', 'del'].map((k) => line(k as DiffLine['kind']))
  const seen = diffRows(lines).flatMap((r) => [...new Set([r.left, r.right, r.gap])].filter((i) => i !== undefined))
  assert.deepEqual([...seen].sort((a, b) => a! - b!), lines.map((_, i) => i))
})
