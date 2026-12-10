// End-to-end check of the pictures of the app that the home page shows: takes them in the dark
// theme (readme-shots.mjs, with made-up data and stand-in agents) and sees that each one was
// written and the app painted in the dark theme. The pictures stay in .scratch/e2e, so a run on
// the test machine keeps them (the home page's pictures are taken there, not on the person's
// computer).
//
//   pnpm build && node e2e/site-shots.e2e.mjs

import { spawnSync } from 'node:child_process'
import { existsSync, mkdirSync, statSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const appDir = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const out = join(resolve(appDir, '../..'), '.scratch', 'e2e')
mkdirSync(out, { recursive: true })

let failed = 0
const check = (name, ok, detail = '') => {
  if (!ok) failed++
  console.log(`${ok ? 'PASS' : 'FAIL'} ${name}${detail ? ` (${detail})` : ''}`)
}

for (const lang of ['en', 'ja']) {
  const file = `workbench-${lang}-dark.png`
  const run = spawnSync(process.execPath, [join(appDir, 'e2e', 'readme-shots.mjs'), out, lang, file, 'dark'], { cwd: appDir, encoding: 'utf8', windowsHide: true, timeout: 5 * 60_000 })
  check(`the ${lang} picture was taken in the dark theme`, run.status === 0, run.status === 0 ? '' : `${run.stderr}`.slice(-300))
  check(`the ${lang} picture was written`, existsSync(join(out, file)) && statSync(join(out, file)).size > 20_000)
}
process.exit(failed ? 1 : 0)
