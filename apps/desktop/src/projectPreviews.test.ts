import assert from 'node:assert/strict'
import { once } from 'node:events'
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { createServer, Server, type AddressInfo } from 'node:net'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import { previewAddress, projectPreviewLaunch, projectPreviews as readPreviews, reservePreviewPort } from './main/projectPreviews.ts'
import type { StartedPreview } from './shared/api.ts'

/** The previews of a file all of whose configurations have a command. */
async function projectPreviews(root: string): Promise<StartedPreview[]> {
  const { entries, problems } = await readPreviews(root)
  assert.deepEqual(problems, [])
  return entries.map((entry) => {
    assert('command' in entry)
    return entry
  })
}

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
    assert.equal(plan.autoPort, undefined)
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

test('a url alone is a server to open, and one configuration that cannot be used leaves the others', async () => {
  const root = await mkdtemp(join(tmpdir(), 'oyakata-preview-'))
  try {
    await mkdir(join(root, '.claude'))
    const npm = { runtimeExecutable: 'npm', runtimeArgs: ['run', 'dev'] }
    await writeFile(join(root, '.claude', 'launch.json'), JSON.stringify({ configurations: [
      { name: 'Running', url: 'https://app.localhost:3000' },
      { name: 'Plain', ...npm },
      { name: 'Secure', ...npm, port: 8443, url: 'https://localhost:8443/' },
      { name: 'Elsewhere', ...npm, url: 'https://dev.example.test/start?from=here' },
      { name: 'Nothing' },
      { name: 'Asks', url: 'http://localhost:3000/stop?now=1' },
      { name: 'Other port', ...npm, url: 'http://localhost:4000' },
      { name: 'Signed in', url: 'http://name:word@localhost:3000' },
      { name: 'File', url: 'file:///etc/hosts' },
      { name: 'Site', url: 'https://example.test' },
      { ...npm },
      { name: 'Words', runtimeExecutable: 'npm', runtimeArgs: 'run dev' },
      { name: 'Port', ...npm, port: '3000' },
      'not one',
    ] }))
    const { entries, problems } = await readPreviews(root)
    assert.deepEqual(entries.map((entry) => ('url' in entry ? [entry.name, entry.url] : [entry.name])), [['Running', 'https://app.localhost:3000'], ['Plain'], ['Secure'], ['Elsewhere']])
    assert.deepEqual(problems, [
      { name: 'Nothing', place: 5, why: 'It needs a command (runtimeExecutable or program) or a url.' },
      { name: 'Asks', place: 6, why: 'Its url must be {url} only, without a path or query.', values: { url: 'http://localhost:3000' } },
      { name: 'Other port', place: 7, why: 'Its url must have the same port as its port setting, {port}.', values: { port: '3000' } },
      { name: 'Signed in', place: 8, why: 'Its url must be an http or https address without a user name or password.' },
      { name: 'File', place: 9, why: 'Its url must be an http or https address without a user name or password.' },
      { name: 'Site', place: 10, why: 'Without a command, its url must be on this computer.' },
      { place: 11, why: 'It needs a name of up to 120 characters.' },
      { name: 'Words', place: 12, why: 'Its {field} could not be read.', values: { field: 'runtimeArgs' } },
      { name: 'Port', place: 13, why: 'Its port must be a number from 1 to 65535.' },
      { place: 14, why: 'It needs a name of up to 120 characters.' },
    ])
    const [running, plain, secure, elsewhere] = entries
    await assert.rejects(projectPreviewLaunch(root, running!.id), /configuration changed/, 'there is nothing to start for an address')
    assert.equal(previewAddress(await projectPreviewLaunch(root, plain!.id), 3001), 'http://localhost:3001')
    const launch = await projectPreviewLaunch(root, secure!.id)
    assert.equal(previewAddress(launch, 8443), 'https://localhost:8443')
    assert.equal(previewAddress(launch, 8444), 'https://localhost:8444', 'at the port it was given')
    assert.equal(previewAddress(await projectPreviewLaunch(root, elsewhere!.id), 3001), 'https://dev.example.test/start?from=here')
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

test('a port is found when the system keeps every one near the preferred for itself', async (t) => {
  const kept = (port: number): boolean => port >= 3000 && port < 3100
  t.mock.method(Server.prototype, 'listen', new Proxy(Server.prototype.listen, {
    apply(listen, server: Server, args) {
      if (!kept(args[0]?.port)) return Reflect.apply(listen, server, args)
      process.nextTick(() => server.emit('error', Object.assign(new Error('listen EACCES'), { code: 'EACCES' })))
      return server
    },
  }))
  await assert.rejects(reservePreviewPort(3000, false), /port is unavailable/)
  const { port, release } = await reservePreviewPort(3000, true)
  release()
  assert(port > 0 && !kept(port), String(port))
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
