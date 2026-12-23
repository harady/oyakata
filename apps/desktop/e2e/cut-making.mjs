// Throwaway: the connection to another machine is cut while a worktree is being made there.
import { _electron as electron } from 'playwright-core'
import { createRequire } from 'node:module'
import { writeFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { farMachine } from './farMachine.mjs'
import { closeApp, rootArgs, tempFolder } from './testData.mjs'

const appDir = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const far = farMachine(process.argv[2])
const wait = (ms) => new Promise((r) => setTimeout(r, ms))
const base = far.bash('at=$(mktemp -d "$HOME/oyakata-cut-XXXXXX") && cd "$at" && { pwd -W 2>/dev/null || pwd; }')
const repo = `${base}/app`
far.bash(`set -e
mkdir "$1/app"; cd "$1/app"
git init -q -b main
echo one > a.txt; git add a.txt
git -c user.name=t -c user.email=t@example.com commit -qm first
printf '#!/bin/sh\\necho x >> "%s/started"\\nsleep 20\\necho x >> "%s/finished"\\n' "$1" "$1" > .git/hooks/post-checkout
chmod +x .git/hooks/post-checkout`, base)
const look = () => far.bash(`cd "$1/app"
echo "hook started $(cat ../started 2>/dev/null | wc -l | tr -d ' ') finished $(cat ../finished 2>/dev/null | wc -l | tr -d ' ')"
echo "folders: $(ls .claude/worktrees 2>/dev/null | tr '\\n' ' ')"
echo "branches: $(git branch '--format=%(refname:short)' | tr '\\n' ' ')"
echo "git's list: $(git worktree list | wc -l | tr -d ' ')"
echo "locks: $(find .git -name '*.lock' -o -name locked | tr '\\n' ' ')"`, base).split(/\r?\n/).join(' | ')
const data = tempFolder()
writeFileSync(join(data, 'state.json'), JSON.stringify({
  version: 2, chosenPermissions: true, sessions: [],
  workbenches: [{ id: 'wb_main', name: 'Main', layout: { kind: 'pane', id: 'p_1', sessionId: null } }],
  activeWorkbenchId: 'wb_main', settings: { trustedFolders: [far.place(repo)] },
}))
const app = await electron.launch({ executablePath: createRequire(join(appDir, 'package.json'))('electron'), args: [appDir, ...rootArgs], env: { ...process.env, ...far.env, OYAKATA_USER_DATA: data, OYAKATA_HIDDEN: '1', OYAKATA_LANGUAGE: 'en' } })
try {
  const page = await app.firstWindow({ timeout: 40_000 })
  await page.waitForSelector('.pane')
  const connect = () => page.evaluate((m) => window.oyakata.connectMachine(m, true), far.machine)
  console.log('SAID connect', JSON.stringify(await connect()))
  const make = (name) => page.evaluate(([at, name]) => window.oyakata.createWorktree(at, { name }), [far.place(repo), name])
  let whole
  for (let i = 0; i < 20; i++) {
    whole = await make('whole')
    if (whole.ok) break
    await wait(1000)
  }
  console.log('SAID uncut', JSON.stringify(whole).slice(0, 60), '|', look())
  if (!whole.ok) throw new Error('never connected')
  const making = make('cut')
  for (let i = 0; i < 100 && !/started 2 /.test(look()); i++) await wait(100)
  console.log('SAID while it is made', look())
  const restore = await far.cut(app)
  const from = Date.now()
  console.log('SAID just cut', look())
  console.log('SAID cut', JSON.stringify(await making), `after ${Date.now() - from} ms`)
  for (const at of [1, 5, 15, 30, 45]) {
    await wait(Math.max(0, at * 1000 - (Date.now() - from)))
    console.log(`SAID ${at} s after the cut:`, look())
  }
  await restore()
  console.log('SAID connect again', JSON.stringify(await connect()))
  let again
  for (let i = 0; i < 20; i++) {
    again = await make('cut')
    if (again.ok || !/not connected|cut off/i.test(again.error)) break
    await wait(1000)
  }
  console.log('SAID same name again', JSON.stringify(again), '|', look())
} finally {
  await closeApp(app)
}
process.exit(0)
