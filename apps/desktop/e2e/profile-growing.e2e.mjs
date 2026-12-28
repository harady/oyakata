// Not a check: profiles the page while conversations grow (perf-load.mjs), one with the whole width
// and four side by side, to see where its time goes. Run only on a branch made to measure.
import { spawnSync } from 'node:child_process'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

const here = dirname(fileURLToPath(import.meta.url))
for (const wide of [true, false]) {
  console.log(`=== ${wide ? 'one chat, the whole width' : 'four chats'}`)
  const r = spawnSync(process.execPath, [join(here, 'perf-load.mjs'), '--sample', '--seconds', '30', ...(wide ? ['--one-chat'] : [])], {
    cwd: here, env: { ...process.env, OYAKATA_PERF_PROFILE: '1' }, encoding: 'utf8', windowsHide: true, timeout: 400_000, maxBuffer: 1e8,
  })
  console.log(r.stdout)
  if (r.status !== 0) console.log(r.stderr)
}
