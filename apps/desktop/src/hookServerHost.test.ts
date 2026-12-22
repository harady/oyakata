import assert from 'node:assert/strict'
import { request } from 'node:http'
import { test } from 'node:test'
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { withCliTokenHash } from '@oyakata/core'
import { cliTokenHash, startHookServer } from './host/hookServer.ts'

test('the hook endpoint answers only under a name of this computer', async () => {
  const events: string[] = []
  const server = await startHookServer((event) => events.push(event.name))
  const url = server.endpointFor('s_1')
  const post = (host?: string) =>
    new Promise<number | undefined>((done, fail) => {
      const req = request(url, { method: 'POST', headers: host ? { host } : {} }, (res) => done(res.resume().statusCode))
      req.on('error', fail)
      req.end(JSON.stringify({ hook_event_name: 'Stop', session_id: 'x' }))
    })
  try {
    // The right token, asked for under another site's name.
    assert.equal(await post(`attacker.example:${server.keys.port}`), 403)
    assert.deepEqual(events, [])
    assert.equal(await post(), 204)
    assert.equal(await post(`localhost:${server.keys.port}`), 204)
    assert.deepEqual(events, ['Stop', 'Stop'])
  } finally {
    server.close()
  }
})

test('a request whose address cannot be read is answered as any unknown one', async () => {
  const events: string[] = []
  const server = await startHookServer((event) => events.push(event.name))
  const ask = (path: string, method: string) =>
    new Promise<number | undefined>((done, fail) => {
      const req = request({ host: '127.0.0.1', port: server.keys.port, path, method }, (res) => done(res.resume().statusCode))
      req.on('error', fail)
      req.end()
    })
  try {
    for (const path of ['//', '///', '/unknown']) {
      assert.equal(await ask(path, 'GET'), 404)
      assert.equal(await ask(path, 'POST'), 404)
    }
    assert.deepEqual(events, [])
  } finally {
    server.close()
  }
})

test('started again, the endpoint takes a token a session’s command was given before, by its kept hash only', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'oyakata-cli-tokens-'))
  const before = await startHookServer(() => {})
  const oldUrl = new URL(before.cliEndpoint('s_1'))
  before.close()
  writeFileSync(join(dir, 's_1'), withCliTokenHash(null, cliTokenHash(oldUrl.pathname.split('/')[2]!)))
  const asked: string[] = []
  const server = await startHookServer(() => {}, undefined, undefined, async (_payload, sessionId) => {
    asked.push(sessionId)
    return { ok: true, message: 'ok' }
  }, dir)
  const post = (path: string) =>
    new Promise<number | undefined>((done, fail) => {
      const req = request(`http://127.0.0.1:${server.keys.port}${path}`, { method: 'POST' }, (res) => done(res.resume().statusCode))
      req.on('error', fail)
      req.end('{}')
    })
  try {
    // The old token, at the new port: taken, as its session.
    assert.equal(await post(oldUrl.pathname + oldUrl.search), 200)
    // In another session's name, or for its hooks: not.
    assert.equal(await post(oldUrl.pathname + '?session=s_2'), 404)
    assert.equal(await post(oldUrl.pathname.replace('/cli/', '/hook/') + oldUrl.search), 404)
    assert.deepEqual(asked, ['s_1'])
    // The file holds no token: what is in it does not work as one.
    const hash = readFileSync(join(dir, 's_1'), 'utf8').trim()
    assert.equal(await post(`/cli/${hash}?session=s_1`), 404)
  } finally {
    server.close()
    rmSync(dir, { recursive: true, force: true })
  }
})