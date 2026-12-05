import assert from 'node:assert/strict'
import { once } from 'node:events'
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { createServer, Server } from 'node:net'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import { projectPreviewLaunch, projectPreviews, reservePreviewPort } from './main/projectPreviews.ts'

test('project preview configuration is read-only and launches the displayed revision', async () => {
  const root = await mkdtemp(join(tmpdir(), 'oyakata-preview-$&-'))
  try {
    assert.deepEqual(await projectPreviews(root), [])
    await mkdir(join(root, '.claude'))
    const path = join(root, '.claude', 'launch.json')
    const source = '// A local preview\n' + JSON.stringify({
      configurations: [{
        name: 'Web', program: 'serve.mjs', args: ['two words'],
        cwd: '${workspaceFolder}',
        env: { EXAMPLE: 'value', PORT: '1', OYAKATA_USER_DATA: 'ignored' },
      }],
    })
    await writeFile(path, source)
    const [entry] = await projectPreviews(root)
    assert(entry)
    assert.deepEqual(entry, { id: entry.id, name: 'Web', executable: 'node' })
    const plan = await projectPreviewLaunch(root, entry.id)
    assert.deepEqual(plan.args, ['serve.mjs', 'two words'])
    assert.deepEqual(plan.env, { EXAMPLE: 'value' })
    assert.equal(plan.port, 3000)
    assert.equal(plan.autoPort, true)
    await writeFile(path, source.replace('"Web"', '"Changed"'))
    await assert.rejects(projectPreviewLaunch(root, entry.id), /configuration changed/)
    await writeFile(path, '{ configurations: [{ name: "Outside", program: "serve.mjs", cwd: ".." }] }')
    const [outside] = await projectPreviews(root)
    assert(outside)
    await assert.rejects(projectPreviewLaunch(root, outside.id), /folder must be inside/)
  } finally {
    await rm(root, { recursive: true, force: true })
  }
})

test('port selection probes only loopback and gives simultaneous previews distinct free ports', async (t) => {
  const occupied = createServer()
  occupied.listen(0, '127.0.0.1')
  await once(occupied, 'listening')
  const address = occupied.address()
  assert(address && typeof address === 'object')
  const hosts = new Set<string>()
  t.mock.method(Server.prototype, 'listen', new Proxy(Server.prototype.listen, {
    apply(listen, server, args) {
      const host = args[0]?.host
      assert(host === '127.0.0.1' || host === '::1', 'a port probe must bind only to loopback')
      hosts.add(host)
      return Reflect.apply(listen, server, args)
    },
  }))
  const reservations: Awaited<ReturnType<typeof reservePreviewPort>>[] = []
  try {
    await assert.rejects(reservePreviewPort(address.port, false), /port is unavailable/)
    const start = async () => {
      const reservation = await reservePreviewPort(address.port, true)
      reservations.push(reservation)
      return reservation.port
    }
    const [first, second] = await Promise.all([start(), start()])
    assert.notEqual(first, address.port)
    assert.notEqual(second, address.port)
    assert.notEqual(first, second)
    assert.deepEqual(hosts, new Set(['127.0.0.1', '::1']))
  } finally {
    reservations.forEach(({ release }) => release())
    occupied.close()
    await once(occupied, 'close')
  }
})
