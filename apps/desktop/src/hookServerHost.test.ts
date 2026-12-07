import assert from 'node:assert/strict'
import { request } from 'node:http'
import { test } from 'node:test'
import { startHookServer } from './host/hookServer.ts'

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
