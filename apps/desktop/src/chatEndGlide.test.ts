import assert from 'node:assert/strict'
import test from 'node:test'
import { EndGlide, GLIDE_MOST_PX, type GlideList } from './renderer/src/chatEndGlide.ts'

/** A list as the browser keeps it: the view cannot go past `short` pixels before the end. */
function list(height = 2000, view = 600, width = 700, short = 0) {
  let top = 0
  const l = {
    scrollHeight: height,
    clientHeight: view,
    offsetWidth: width,
    get scrollTop() {
      return top
    },
    set scrollTop(v: number) {
      top = Math.max(0, Math.min(v, l.scrollHeight - l.clientHeight - short))
    },
  }
  l.scrollTop = l.scrollHeight
  return l as GlideList & { scrollHeight: number; clientHeight: number; offsetWidth: number }
}

/** Animation frames stepped by hand, 16.7 ms apart. */
function frames() {
  let now = 0
  let next = 1
  const queued = new Map<number, (now: number) => void>()
  return {
    request: (step: (now: number) => void) => {
      queued.set(next, step)
      return next++
    },
    cancel: (id: number) => void queued.delete(id),
    now: () => now,
    get pending() {
      return queued.size
    },
    /** Draws `count` frames; says how many asked for another. */
    run(count = 1) {
      for (let i = 0; i < count; i++) {
        now += 16.7
        const due = [...queued.values()]
        queued.clear()
        for (const step of due) step(now)
      }
    },
  }
}

function setUp(over: { following?: () => boolean; list?: ReturnType<typeof list> } = {}) {
  const f = frames()
  const l = over.list ?? list()
  const tops: number[] = []
  const glide = new EndGlide(f, over.following ?? (() => true), (top) => tops.push(top))
  glide.at(l, 's1')
  /** The reply grew by `px`: what the chat's view does then. */
  const grow = (px: number, session = 's1', glides = true) => {
    l.scrollHeight += px
    glide.toEnd(l, session, l.scrollHeight - l.clientHeight - l.scrollTop, glides)
  }
  const gap = () => l.scrollHeight - l.clientHeight - l.scrollTop
  return { f, l, glide, grow, gap, tops }
}

test('a line more is glided to over a few frames, then nothing more is asked for', () => {
  const { f, glide, grow, gap } = setUp()
  grow(24)
  assert.equal(gap(), 24, 'not jumped')
  f.run()
  assert.ok(gap() > 0 && gap() < 24, `moved part of the way: ${gap()}`)
  f.run(12)
  assert.ok(gap() < 1, `at the end: ${gap()}`)
  f.run(2)
  assert.equal(f.pending, 0)
  assert.equal(glide.gliding, false)
})

test('lines that come during a glide join it', () => {
  const { f, grow, gap } = setUp()
  grow(24)
  f.run(2)
  grow(48)
  assert.equal(f.pending, 1, 'one glide, not two')
  f.run(20)
  assert.ok(gap() < 1)
})

test('a large growth, another session, another size or less motion: jumped to', () => {
  for (const [name, change] of [
    ['large', (s: ReturnType<typeof setUp>) => s.grow(GLIDE_MOST_PX + 1)],
    ['another session', (s: ReturnType<typeof setUp>) => s.grow(24, 's2')],
    ['less motion', (s: ReturnType<typeof setUp>) => s.grow(24, 's1', false)],
    ['narrower', (s: ReturnType<typeof setUp>) => {
      s.l.offsetWidth = 640
      s.grow(24)
    }],
    ['shorter', (s: ReturnType<typeof setUp>) => {
      s.l.clientHeight = 560
      s.grow(24)
    }],
  ] as const) {
    const s = setUp()
    change(s)
    assert.equal(s.gap(), 0, name)
    assert.equal(s.f.pending, 0, name)
  }
})

test('the size it is judged by is the one last followed, so a resize is jumped once and then glided again', () => {
  const s = setUp()
  s.l.offsetWidth = 640
  s.grow(24)
  assert.equal(s.gap(), 0)
  s.grow(24)
  assert.equal(s.gap(), 24, 'glided at the new width')
})

test('a move up during a glide is the person\'s, however little: the glide stops there', () => {
  for (const up of [8, 1, 0.5]) {
    const { f, l, glide, grow, tops } = setUp()
    grow(up === 8 ? 24 : 120)
    f.run()
    const last = tops.at(-1)!
    l.scrollTop = last - up
    assert.equal(glide.heardUp(l.scrollTop, last, l.scrollHeight - l.clientHeight), true, `${up} px`)
    const where = l.scrollTop
    f.run(30)
    assert.equal(l.scrollTop, where, `stays where it was put: ${up} px`)
    assert.equal(f.pending, 0)
  }
})

test('its own moves, moves down and moves when not gliding are not the person\'s moves up', () => {
  const { f, l, glide, grow, tops } = setUp()
  const bottom = () => l.scrollHeight - l.clientHeight
  assert.equal(glide.heardUp(l.scrollTop - 5, l.scrollTop, bottom()), false, 'not gliding')
  grow(24)
  f.run()
  assert.equal(glide.heardUp(tops.at(-1)!, tops.at(-1)!, bottom()), false, 'its own')
  assert.equal(glide.heardUp(tops.at(-1)! + 3, tops.at(-1)!, bottom()), false, 'down')
  // What is drawn got shorter than where the view was: the browser keeps the view at its end.
  l.scrollHeight -= 30
  l.scrollTop = l.scrollTop
  assert.ok(l.scrollTop < tops.at(-1)! && l.scrollTop === bottom(), 'moved up, to the end')
  assert.equal(glide.heardUp(l.scrollTop, tops.at(-1)!, bottom()), false, 'kept at the end')
  assert.equal(glide.gliding, true)
})

test('a fraction of a pixel short of the end, or where the view goes no further, it rests', () => {
  for (const short of [0.6, 1.5, 3]) {
    const s = setUp({ list: list(2000, 600, 700, short) })
    s.grow(24)
    s.f.run(40)
    assert.equal(s.f.pending, 0, `${short} px short`)
    assert.ok(s.gap() <= Math.max(short, 1), `${short} px short: ${s.gap()}`)
    // The next growth glides again.
    s.grow(24)
    assert.equal(s.f.pending, 1, `${short} px short, then grown`)
  }
})

test('the glide stops once the view no longer follows the end', () => {
  let following = true
  const { f, grow, gap } = setUp({ following: () => following })
  grow(120)
  f.run()
  following = false
  const left = gap()
  f.run(10)
  assert.equal(gap(), left)
  assert.equal(f.pending, 0)
})

test('stop cancels a glide under way', () => {
  const { f, glide, grow } = setUp()
  grow(24)
  glide.stop()
  assert.equal(f.pending, 0)
  assert.equal(glide.gliding, false)
})
