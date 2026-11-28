import { test } from 'node:test'
import assert from 'node:assert/strict'
import { restoreWindowPlace } from './windowPlace.ts'

const screen = { x: 0, y: 0, width: 1920, height: 1040 }
const right = { x: 1920, y: 0, width: 2560, height: 1400 }

test('a saved size and place come back', () => {
  assert.deepEqual(restoreWindowPlace({ x: 100, y: 50, width: 1200, height: 800 }, [screen]), { x: 100, y: 50, width: 1200, height: 800 })
  assert.deepEqual(restoreWindowPlace({ x: 2000, y: 100, width: 1600, height: 1000, maximized: true }, [screen, right]), {
    x: 2000,
    y: 100,
    width: 1600,
    height: 1000,
    maximized: true,
  })
})

test('nothing saved, or nothing readable, gives the default size, centered', () => {
  assert.deepEqual(restoreWindowPlace(null, [screen]), { width: 1400, height: 900 })
  assert.deepEqual(restoreWindowPlace({ width: 'wide', x: 'left' }, [screen]), { width: 1400, height: 900 })
  // On a small screen the default is cut to fit.
  assert.deepEqual(restoreWindowPlace(null, [{ x: 0, y: 0, width: 1280, height: 680 }]), { width: 1280, height: 680 })
})

test('the size stays between the minimum and the largest screen', () => {
  assert.deepEqual(restoreWindowPlace({ width: 300, height: 200 }, [screen]), { width: 800, height: 500 })
  assert.deepEqual(restoreWindowPlace({ width: 5000, height: 3000 }, [screen, right]), { width: 2560, height: 1400 })
})

test('a place no screen shows any more opens centered instead', () => {
  // The right-hand screen was unplugged.
  assert.deepEqual(restoreWindowPlace({ x: 2000, y: 100, width: 1200, height: 800 }, [screen]), { width: 1200, height: 800 })
  // The top of the window is above the screen, so it could not be grabbed.
  assert.deepEqual(restoreWindowPlace({ x: 100, y: -20, width: 1200, height: 800 }, [screen]), { width: 1200, height: 800 })
  // Only a sliver is on screen.
  assert.deepEqual(restoreWindowPlace({ x: 1850, y: 100, width: 1200, height: 800 }, [screen]), { width: 1200, height: 800 })
})
