import { readFileSync, writeFileSync } from 'node:fs'
const f = 'apps/desktop/e2e/chat.e2e.mjs'
const raw = readFileSync(f, 'utf8')
let s = raw.replace(/\r\n/g, '\n')
const edit = (from, to) => {
  if (!s.includes(from)) throw new Error('no match: ' + from)
  s = s.replace(from, to)
}
edit("const launch = async (extra = {}) => {\n", "// The app asks a session cut off by a restart to go on only while the computer has room (see\n// main/goOnTurns.ts), and one of GitHub's Macs is busy for a while as the app starts: the room is given.\nconst room = join(userData, 'room.json')\nwriteFileSync(room, JSON.stringify({ freeMB: 20_000, totalMB: 60_000, busy: 0.1 }))\nconst launch = async (extra = {}) => {\n")
edit("OYAKATA_E2E_HISTORY: template, ...extra }", "OYAKATA_E2E_HISTORY: template, OYAKATA_TEST_SYSTEM_ROOM: room, ...extra }")
writeFileSync(f, raw.includes('\r\n') ? s.replace(/\n/g, '\r\n') : s)
