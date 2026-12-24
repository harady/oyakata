// The app run by the uninstaller (--stop-session-host-for-uninstall) stops its session host and undoes
// what Tailscale serves of the phone's page. An update or an install over the app runs the old
// uninstaller too (--updated): that is to change neither, so the installer asks it only to uninstall.

import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'

const script = readFileSync(join(import.meta.dirname, '..', 'scripts', 'installer.nsh'), 'utf8').split(/\r?\n/)

/** The conditions each line of the script is under, outermost first. */
function conditionsOf(lines: string[]): string[][] {
  const open: string[] = []
  return lines.map((line) => {
    const t = line.trim()
    const under = [...open]
    if (/^\$\{(If|IfNot)\}/.test(t)) open.push(t)
    else if (/^\$\{(Else|ElseIf)\}/.test(t)) open.push(`not ${open.pop()}`)
    else if (/^\$\{EndIf\}/.test(t)) open.pop()
    return under
  })
}

test('the app is run to uninstall only, never for an update or an install over it', () => {
  const under = conditionsOf(script)
  const calls = script.flatMap((line, i) => (line.includes('--stop-session-host-for-uninstall') && !line.trim().startsWith('#') ? [i] : []))
  assert.ok(calls.length > 0, 'the uninstaller runs the app')
  for (const i of calls) assert.ok(under[i]?.includes('${IfNot} ${isUpdated}'), `line ${i + 1} is run for updates too`)
})
