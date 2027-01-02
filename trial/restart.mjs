import { readFileSync, writeFileSync } from 'node:fs'
const change = (f, pairs) => {
  let s = readFileSync(f, 'utf8').replace(/\r\n/g, '\n')
  for (const [from, to] of pairs) {
    if (!s.includes(from)) throw new Error(f + ' no match: ' + from)
    s = s.replace(from, to)
  }
  writeFileSync(f, s)
}
const R = 'apps/desktop/src/renderer/src/'
change(R + 'terminalGoOn.ts', [
  ["  return cause && asksToGoOn(sessionId) ? cause : null\n}", "  console.log('GOON was ' + sessionId + ' cause=' + cause + ' atStart=' + cut.size)\n  return cause && asksToGoOn(sessionId) ? cause : null\n}"],
])
change(R + 'terminalLifecycle.ts', [
  ["    const cut = plan.resumed && !toSend ? await wasInterrupted(session.id) : null\n", "    const cut = plan.resumed && !toSend ? await wasInterrupted(session.id) : null\n    console.log('GOON start ' + session.id + ' resumed=' + plan.resumed + ' toSend=' + !!toSend + ' cut=' + cut + ' comes=' + messageComes(session.id))\n"],
  ["  goOnWaits.get(session.id)?.()\n  beginGoOn(session.id, since)\n", "  console.log('GOON wait ' + session.id)\n  goOnWaits.get(session.id)?.()\n  beginGoOn(session.id, since)\n"],
  ["      if (turn === true) sendMessage(session.id, goOnWords(cut), session.vendor, [], 'restart')\n", "      console.log('GOON turn ' + session.id + ' ' + turn + ' status=' + e.status)\n      if (turn === true) sendMessage(session.id, goOnWords(cut), session.vendor, [], 'restart')\n"],
  ["    if (id === session.id && (status === 'working' || status === 'exited')) stop()\n", "    if (id === session.id) console.log('GOON status ' + id + ' ' + status)\n    if (id === session.id && (status === 'working' || status === 'exited')) stop()\n"],
])
change('apps/desktop/e2e/chat.e2e.mjs', [
  ["  await app.close()\n  app = await launch()\n  page = await app.firstWindow()\n  const resumed = page.locator('.chat')\n", "  console.log('GOONT kept before quit', readFileSync(join(userData, 'working-sessions.json'), 'utf8'))\n  await app.close()\n  console.log('GOONT kept after quit', readFileSync(join(userData, 'working-sessions.json'), 'utf8'))\n  app = await launch()\n  page = await app.firstWindow()\n  page.on('console', (m) => { if (m.text().startsWith('GOON')) console.log(new Date().toISOString(), m.text()) })\n  const resumed = page.locator('.chat')\n"],
  ["  check('an agent cut off by a restart is asked to continue once it is resumed', asked)\n", "  check('an agent cut off by a restart is asked to continue once it is resumed', asked)\n  if (!asked) {\n    console.log('GOONT kept', readFileSync(join(userData, 'working-sessions.json'), 'utf8'))\n    console.log('GOONT page', await page.evaluate(() => [document.querySelector('.pane .tab-status')?.className, [...document.querySelectorAll('.chat .chat-user-text, .chat .md')].slice(-3).map((e) => e.textContent.slice(0, 60)).join(' / ')].join(' ')))\n  }\n"],
])
const w = '.github/workflows/mac-all-checks.yml'
change(w, [['          node e2e/run-all.mjs "${names[@]}"\n', '          failed=0\n          for i in 1 2 3 4 5; do echo "ROUND $i"; OYAKATA_E2E_AGAIN=0 node e2e/run-all.mjs "${names[@]}" || { echo "ROUND $i FAILED"; failed=1; }; done\n          exit $failed\n']])
