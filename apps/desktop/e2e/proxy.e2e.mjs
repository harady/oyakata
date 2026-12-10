// End-to-end check that what the app sends out goes by the proxy the computer names in its
// environment (HTTPS_PROXY, NO_PROXY), as a company's does on Windows, where Electron reads only the
// system's settings. A small proxy of the test's own, on this computer, answers every CONNECT with
// a refusal and writes down where it was asked to go; no real address is reached, and the
// computer's own proxy settings are not touched. The app's network stack is asked from its main
// process: net.fetch (what the usage and telemetry requests use) and the browser pages' own session.
//
//   pnpm build && node e2e/proxy.e2e.mjs
//
// Runs hidden like layout.e2e.mjs.

import { _electron as electron } from 'playwright-core'
import { createRequire } from 'node:module'
import { writeFileSync } from 'node:fs'
import { createServer } from 'node:http'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { closeApp, tempFolder } from './testData.mjs'

const appDir = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const electronPath = createRequire(join(appDir, 'package.json'))('electron')
const HOST = 'proxy-check.example.test'

let failed = 0
const check = (name, ok, detail = '') => {
  console.log(`${ok ? 'ok  ' : 'FAIL'} ${name}${ok || !detail ? '' : ` (${detail})`}`)
  if (!ok) failed++
}
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))

const asked = []
const proxy = createServer((req, res) => {
  asked.push(`HTTP ${req.url}`)
  res.writeHead(502).end()
})
proxy.on('connect', (req, socket) => {
  asked.push(`CONNECT ${req.url}`)
  socket.end('HTTP/1.1 502 Bad Gateway\r\n\r\n')
})
await new Promise((r) => proxy.listen(0, '127.0.0.1', r))
const proxyUrl = `http://127.0.0.1:${proxy.address().port}`

const base = Object.fromEntries(
  Object.entries(process.env).filter(([k]) => k !== 'CLAUDECODE' && !k.startsWith('CLAUDE_CODE_') && !/^(https?|all|no)_proxy$/i.test(k)),
)

async function run(label, extraEnv) {
  const userData = tempFolder(label)
  writeFileSync(
    join(userData, 'state.json'),
    JSON.stringify({ version: 2, chosenPermissions: true, sessions: [], workbenches: [{ id: 'wb', name: 'Main', layout: { kind: 'pane', id: 'p', sessionId: null } }], activeWorkbenchId: 'wb' }),
  )
  const before = asked.length
  const app = await electron.launch({
    executablePath: electronPath,
    args: [appDir],
    env: { ...base, ...extraEnv, OYAKATA_USER_DATA: userData, OYAKATA_HIDDEN: '1', OYAKATA_LANGUAGE: 'en' },
  })
  try {
    const page = await app.firstWindow({ timeout: 20_000 })
    await page.locator('.sidebar').waitFor({ timeout: 20_000 })
    await app.evaluate(async ({ net, session }, host) => {
      await net.fetch(`https://net.${host}/`).catch(() => {})
      await session.fromPartition('persist:proxy-check').fetch(`https://page.${host}/`).catch(() => {})
    }, HOST)
    await sleep(1500)
  } finally {
    await closeApp(app, label)
  }
  return asked.slice(before)
}

try {
  const named = await run('named-', { HTTPS_PROXY: proxyUrl })
  check('with HTTPS_PROXY set, net.fetch and a browser page session go to the proxy', named.includes(`CONNECT net.${HOST}:443`) && named.includes(`CONNECT page.${HOST}:443`), named.join(', '))

  const skipped = await run('skipped-', { HTTPS_PROXY: proxyUrl, NO_PROXY: `localhost,.${HOST}` })
  check('a host in NO_PROXY is not sent to the proxy', !skipped.some((a) => a.includes(HOST)), skipped.join(', '))

  const none = await run('none-', {})
  check('with none set, nothing goes to the proxy', none.length === 0, none.join(', '))
} finally {
  proxy.close()
}

console.log(failed ? `${failed} failed` : 'all passed')
process.exit(failed ? 1 : 0)
