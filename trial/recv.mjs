import { readFileSync, writeFileSync } from 'node:fs'
const change = (f, pairs) => {
  let s = readFileSync(f, 'utf8').replace(/\r\n/g, '\n')
  for (const [from, to] of pairs) {
    if (!s.includes(from)) throw new Error(f + ' no match: ' + from)
    s = s.replace(from, to)
  }
  writeFileSync(f, s)
}
const say = (what) => `if (isGoOnWords(text)) console.log('GOON ${what}')`
change('apps/desktop/src/renderer/src/terminalSend.ts', [
  ["      if (e.drawing === d) d.term.paste(paste)\n", `      ${say("paste same=' + (e.drawing === d) + ' before=' + !!before + ' bracketed=' + d.term.modes.bracketedPasteMode + '")}\n      if (e.drawing === d) d.term.paste(paste)\n`],
  ["    await pause(enterAfter)\n    if (e.drawing !== d) {\n", `    await pause(enterAfter)\n    ${say("after pause same=' + (e.drawing === d) + ' typedBetween=' + typedBetween + ' typedSince=' + typedSince(sessionId, pastedAt) + '")}\n    if (e.drawing !== d) {\n`],
  ["    d.term.input('\\r', true)\n    settle(true)\n", `    ${say('enter')}\n    d.term.input('\\r', true)\n    settle(true)\n`],
])
change('apps/desktop/e2e/chat.e2e.mjs', [
  ["process.stdin.on('data', (d) => {\n", "process.stdin.on('data', (d) => {\n  appendFileSync(join(process.env.CLAUDE_CONFIG_DIR, 'stdin.log'), new Date().toISOString() + ' ' + process.pid + ' busy=' + busy + ' selector=' + selector + ' asking=' + asking + ' buf=' + JSON.stringify(buf.slice(-60)) + ' d=' + JSON.stringify(d.slice(0, 120)) + '\\\\n')\n"],
  ["    console.log('GOONT kept', readFileSync(join(userData, 'working-sessions.json'), 'utf8'))\n", "    console.log('GOONT kept', readFileSync(join(userData, 'working-sessions.json'), 'utf8'))\n    for (const l of readFileSync(join(claudeConfig, 'stdin.log'), 'utf8').trim().split('\\n').slice(-12)) console.log('GOONT stdin', l)\n"],
])
