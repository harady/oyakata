import assert from 'node:assert/strict'
import { once } from 'node:events'
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { createServer, Server, type AddressInfo } from 'node:net'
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
    assert.deepEqual(entry, { id: entry.id, name: 'Web', executable: 'node', command: 'EXAMPLE=value node serve.mjs "two words"' })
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

test('what a preview runs is told whole, with what a reader would not see spelled out', async () => {
  const root = await mkdtemp(join(tmpdir(), 'oyakata-preview-'))
  try {
    await mkdir(join(root, '.claude'))
    const long = 'x'.repeat(5000)
    await writeFile(join(root, '.claude', 'launch.json'), JSON.stringify({ configurations: [
      { name: 'Odd', runtimeExecutable: 'npm', runtimeArgs: ['a\u202eb', 'c\u200b\u3164\u00a0d', 'say "hi"', '', `e${' '.repeat(4)}f`, long], env: { NODE_OPTIONS: '--title=a\nb' }, cwd: 'site' },
      { name: 'Plain', runtimeExecutable: 'npm', runtimeArgs: ['run', 'dev'], cwd: '${workspaceFolder}' },
    ] }))
    const [odd, plain] = await projectPreviews(root)
    assert.equal(odd!.command, `NODE_OPTIONS="--title=a\\u{a}b" npm "a\\u{202e}b" "c\\u{200b}\\u{3164}\\u{a0}d" "say \\"hi\\"" "" "e\\u{20}\\u{20}\\u{20}\\u{20}f" ${long}`)
    assert.equal(odd!.folder, 'site')
    assert.equal(plain!.command, 'npm run dev')
    assert.equal(plain!.folder, undefined)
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

test('a port a server on all addresses answers at is not free', async () => {
  for (const host of ['0.0.0.0', '::']) {
    const server = createServer().listen({ port: 0, host })
    try {
      await once(server, 'listening')
      const { port } = server.address() as AddressInfo
      await assert.rejects(reservePreviewPort(port, false), /port is unavailable/, host)
      const other = await reservePreviewPort(port, true)
      other.release()
      assert.notEqual(other.port, port)
    } catch (error) {
      // No IPv6 on this machine.
      if (host !== '::' || !['EAFNOSUPPORT', 'EADDRNOTAVAIL'].includes((error as NodeJS.ErrnoException).code ?? '')) throw error
    } finally {
      server.close()
    }
  }
})
