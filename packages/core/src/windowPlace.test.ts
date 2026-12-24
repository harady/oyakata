import { test } from 'node:test'
import assert from 'node:assert/strict'
import { outsideWindows, placeForDrop, reachablePlace, restoreWindowPlace, restoreWindows } from './windowPlace.ts'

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

test('the windows open when the app went come back, each with its workbench and place', () => {
  const saved = {
    windows: [
      { workbenchId: 'wb_main', x: 100, y: 50, width: 1200, height: 800, maximized: true },
      { workbenchId: 'wb_docs', x: 2000, y: 100, width: 1600, height: 1000 },
    ],
  }
  assert.deepEqual(restoreWindows(saved, [screen, right]), [
    { workbenchId: 'wb_main', x: 100, y: 50, width: 1200, height: 800, maximized: true },
    { workbenchId: 'wb_docs', x: 2000, y: 100, width: 1600, height: 1000 },
  ])
  // Its screen unplugged, a window opens centered on one that is there.
  assert.deepEqual(restoreWindows(saved, [screen])[1], { workbenchId: 'wb_docs', width: 1600, height: 1000 })
})

test('a file from when there was one window is that window; nothing readable is one of the default size', () => {
  assert.deepEqual(restoreWindows({ x: 100, y: 50, width: 1200, height: 800 }, [screen]), [{ x: 100, y: 50, width: 1200, height: 800 }])
  assert.deepEqual(restoreWindows(null, [screen]), [{ width: 1400, height: 900 }])
  assert.deepEqual(restoreWindows({ windows: [] }, [screen]), [{ width: 1400, height: 900 }])
})

test('two windows of one workbench are one, and there are never very many', () => {
  const twice = { windows: [{ workbenchId: 'wb_a', width: 1000, height: 700 }, { workbenchId: 'wb_a', width: 900, height: 600 }] }
  assert.deepEqual(restoreWindows(twice, [screen]), [{ workbenchId: 'wb_a', width: 1000, height: 700 }])
  const many = { windows: Array.from({ length: 40 }, (_, i) => ({ workbenchId: `wb_${i}`, width: 1000, height: 700 })) }
  assert.equal(restoreWindows(many, [screen]).length, 16)
})

test('a tab let go outside every window opens one there, whole on that screen', () => {
  const windows = [{ x: 100, y: 100, width: 800, height: 600 }, { x: 2000, y: 0, width: 900, height: 700 }]
  assert.equal(outsideWindows({ x: 500, y: 300 }, windows), false)
  assert.equal(outsideWindows({ x: 2100, y: 50 }, windows), false, 'over another window')
  assert.equal(outsideWindows({ x: 500, y: 90 }, windows), false, 'just past the edge is a slip')
  assert.equal(outsideWindows({ x: 500, y: 60 }, windows), true)
  const size = { width: 1200, height: 800 }
  assert.deepEqual(placeForDrop({ x: 2600, y: 300 }, size, [screen, right]), { x: 2300, y: 244, ...size })
  // Near an edge it is moved in, and one larger than the screen fits it.
  assert.deepEqual(placeForDrop({ x: 1900, y: 1030 }, size, [screen, right]), { x: 720, y: 240, ...size })
  assert.deepEqual(placeForDrop({ x: 10, y: 10 }, { width: 2560, height: 1400 }, [screen, right]), { ...screen })
})

test('a window left on a screen that was unplugged comes back to the main one', () => {
  // On the right-hand screen, which is gone: centered on the one left, as big as fits.
  assert.deepEqual(reachablePlace({ x: 2000, y: 100, width: 1200, height: 800 }, [screen]), { x: 360, y: 120, width: 1200, height: 800 })
  assert.deepEqual(reachablePlace({ x: 2000, y: 100, width: 3000, height: 2000 }, [screen]), { x: 0, y: 0, width: 1920, height: 1040 })
  // Still shown by a screen: left where it is.
  assert.equal(reachablePlace({ x: 100, y: 50, width: 1200, height: 800 }, [screen]), null)
  assert.equal(reachablePlace({ x: 2000, y: 100, width: 1200, height: 800 }, [screen, right]), null)
  assert.equal(reachablePlace({ x: 2000, y: 100, width: 1200, height: 800 }, []), null)
})
