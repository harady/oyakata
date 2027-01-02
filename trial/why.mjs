import { readFileSync, writeFileSync } from 'node:fs'
const f = 'apps/desktop/src/renderer/src/terminalFirstMessage.ts'
let s = readFileSync(f, 'utf8').replace(/\r\n/g, '\n')
const sub = (from, to) => {
  if (!s.includes(from)) throw new Error('no match: ' + from)
  s = s.split(from).join(to)
}
sub("  const giveUpAt = Date.now() + mostMs\n", "  const giveUpAt = Date.now() + mostMs\n  let told = ''\n  const why = (w: string) => { if (turnCome && w !== told) { told = w; console.log('GOON why ' + w) } }\n  why('waits, stream=' + !!entries.get(sessionId)?.stream)\n")
sub("      if (!e || !d?.opened || replaying(d) || e.status === 'not-started') return\n", "      if (!e || !d?.opened || replaying(d) || e.status === 'not-started') return why('no screen yet: entry=' + !!e + ' opened=' + !!d?.opened + ' replaying=' + (!!d && replaying(d)) + ' status=' + e?.status)\n")
sub("      if (!lastOutputAt) return\n", "      if (!lastOutputAt) return why('nothing printed yet, takenUp=' + m.takenUp + ' status=' + e.status)\n")
sub("      if (!agentScreen.some((line) => line.trim())) return\n", "      if (!agentScreen.some((line) => line.trim())) return why('screen blank')\n")
sub("      if (now - lastOutputAt < quiet) return\n", "      if (now - lastOutputAt < quiet) return why('screen not still, quiet=' + quiet + ' status=' + e.status)\n")
sub("        m.since = now\n        return\n      }\n      // Ready, but its turn", "        m.since = now\n        return why('words in the box, mailHolds=' + mailHolds.has(sessionId) + ' screen=' + JSON.stringify(screenLines(sessionId, 8, { withoutDim: true })))\n      }\n      // Ready, but its turn")
sub("      if (!turn) {\n        m.since = now\n        return\n      }\n", "      if (!turn) {\n        m.since = now\n        return why('not its turn')\n      }\n      why('sends')\n")
sub("          m.selectorClosedAt = undefined\n", "          m.selectorClosedAt = undefined\n          why('a selector is open: ' + JSON.stringify(agentScreen.slice(-8)))\n")
writeFileSync(f, s)
