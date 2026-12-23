// Throwaway: the sound check over and over, to see how it fails.
import { spawnSync } from 'node:child_process'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
const file = join(dirname(fileURLToPath(import.meta.url)), 'browser-sound.e2e.mjs')
let bad = 0
let runs = 0
for (const end = Date.now() + 280_000; Date.now() < end; ) {
  runs++
  const ran = spawnSync(process.execPath, [file], { encoding: 'utf8', timeout: 60_000 })
  const said = (ran.stdout + ran.stderr).split('\n').filter((line) => /^FAIL|could not play|never played|Error/.test(line))
  if (ran.status) bad++
  console.log(`run ${runs}: ${ran.status} ${said.join(' | ')}`)
  if (ran.status || said.length) console.log((ran.stdout + ran.stderr).split('\n').map((line) => `  | ${line}`).join('\n'))
}
console.log(`LOOP ${bad} of ${runs} failed`)
