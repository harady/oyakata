// The phone's page loads much of the app's own page, and only then puts its stand-in for
// `window.oyakata` in place (mobile/main.tsx). So nothing may use it while it is being loaded: the
// phone would show an empty page. It is used from a function, called once the page is there.

import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'

const folder = join(import.meta.dirname, 'renderer', 'src')
/** The app's own first files, which the phone's page does not load. */
const FIRST = new Set(['main.tsx', 'start.ts'])

test('no part of the page uses window.oyakata as it is loaded', () => {
  const files = readdirSync(folder, { recursive: true, encoding: 'utf8' }).filter((name) => /\.tsx?$/.test(name) && !FIRST.has(name))
  assert.ok(files.length > 100)
  const found = files.flatMap((name) =>
    readFileSync(join(folder, name), 'utf8').split('\n').flatMap((line, i) =>
      /^(?:void |await |(?:export )?(?:const|let) [^=]+ = (?:await )?)?window\.oyakata\b/.test(line) ? [`${name}:${i + 1}`] : []))
  assert.deepEqual(found, [])
})
