import { spawnSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'
const file = fileURLToPath(new URL('repeat-one.mjs', import.meta.url))
const end = Date.now() + 20 * 60_000
const bad = {}
let runs = 0
while (Date.now() < end) {
  const r = spawnSync(process.execPath, [file, process.argv[2]], { encoding: 'utf8', timeout: 30_000 })
  runs++
  if (r.status !== 0) { const k = `${r.status ?? r.signal} after: ${(r.stdout ?? '').trim()}`; bad[k] = (bad[k] ?? 0) + 1 }
}
console.log(`RESULT ${process.argv[2]} runs=${runs} bad=${JSON.stringify(bad)}`)
