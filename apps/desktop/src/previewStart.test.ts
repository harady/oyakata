import assert from 'node:assert/strict'
import { once } from 'node:events'
import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { createServer, type AddressInfo } from 'node:net'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import { FIXED_PORT, PORT_IN_SCRIPT, PORT_UNKNOWN, previewStart, withPort } from './main/previewStart.ts'

test('a preview whose port is taken gets another, unless its script would go on using that one', async () => {
  const cwd = await mkdtemp(join(tmpdir(), 'oyakata-preview-'))
  const taken = createServer().listen(0, '127.0.0.1')
  try {
    await once(taken, 'listening')
    const { port } = taken.address() as AddressInfo
    const scripts = { dev: 'vite', start: `next start -p ${port}`, fixed: `PORT=${port} node server.js`, longer: `node server.js ${port}0` }
    await writeFile(join(cwd, 'package.json'), JSON.stringify({ scripts }))
    const start = async (executable: string, args: string[], autoPort?: boolean) => {
      const started = await previewStart({ executable, args, autoPort, cwd, port })
      started.release()
      return started
    }
    const moves = async (executable: string, args: string[], autoPort?: boolean) => {
      const started = await start(executable, args, autoPort)
      assert.notEqual(started.port, port)
      return started.args.map((arg) => arg.replaceAll(String(started.port), 'new'))
    }

    assert.deepEqual(await moves('npm', ['run', 'dev']), ['run', 'dev'])
    assert.deepEqual(await moves('npm', ['run', 'longer']), ['run', 'longer'], 'another number')
    assert.deepEqual(await moves('npm', ['exec', 'vite']), ['exec', 'vite'])
    assert.deepEqual(await moves('bun', ['server.ts']), ['server.ts'])
    assert.deepEqual(await moves('pnpm', ['vite']), ['vite'], 'a program, not a script')
    assert.deepEqual(await moves('node', ['server.js']), ['server.js'])
    // Told its port in the arguments, it is told the new one there too.
    assert.deepEqual(await moves('npm', ['run', 'fixed', '--', '--port', String(port)]), ['run', 'fixed', '--', '--port', 'new'])
    // Said to be fine with another.
    assert.deepEqual(await moves('npm', ['run', 'fixed'], true), ['run', 'fixed'])

    const stays = (why: string, executable: string, args: string[], autoPort?: boolean) => assert.rejects(start(executable, args, autoPort), { message: why }, [executable, ...args].join(' '))
    await stays(PORT_IN_SCRIPT(port, 'fixed'), 'npm', ['run', 'fixed'])
    await stays(PORT_IN_SCRIPT(port, 'start'), 'npm.cmd', ['start'])
    await stays(PORT_IN_SCRIPT(port, 'fixed'), 'yarn', ['fixed'])
    await stays(PORT_IN_SCRIPT(port, 'fixed'), 'bun', ['run', 'fixed'])
    await stays(PORT_UNKNOWN(port), 'pnpm', ['--filter', 'web', 'dev'])
    await stays(PORT_UNKNOWN(port), 'npm', ['run', 'missing'])
    await stays(FIXED_PORT(port), 'npm', ['run', 'dev'], false)
    await writeFile(join(cwd, 'package.json'), '{')
    await stays(PORT_UNKNOWN(port), 'npm', ['run', 'dev'])

  } finally {
    taken.close()
    await rm(cwd, { recursive: true, force: true })
  }
})

test('a preview whose port is free starts there as written, whatever its script is', async () => {
  const cwd = await mkdtemp(join(tmpdir(), 'oyakata-preview-'))
  const probe = createServer().listen(0, '127.0.0.1')
  try {
    await once(probe, 'listening')
    const { port } = probe.address() as AddressInfo
    probe.close()
    await once(probe, 'close')
    await writeFile(join(cwd, 'package.json'), JSON.stringify({ scripts: { fixed: `vite --port ${port}` } }))
    for (const [executable, ...args] of [
      ['npm', 'run', 'fixed'], ['pnpm', '--filter', 'web', 'dev'], ['yarn', 'workspace', 'web', 'dev'], ['npm', 'run', 'missing'], ['npm', 'run', 'dev', '--', '--port', String(port)],
    ] as [string, ...string[]][]) {
      for (const autoPort of [undefined, true, false]) {
        const started = await previewStart({ executable, args, autoPort, cwd, port })
        started.release()
        assert.deepEqual([started.port, started.args], [port, args], `${executable} ${args.join(' ')}, autoPort ${autoPort}`)
      }
    }
  } finally {
    if (probe.listening) probe.close()
    await rm(cwd, { recursive: true, force: true })
  }
})

test('only the port given by --port or -p is changed', () => {
  assert.deepEqual(withPort(['--port', '3000', '-p', '3000', '--port=3000', '-p=3000'], 3000, 3001), ['--port', '3001', '-p', '3001', '--port=3001', '-p=3001'])
  assert.equal(withPort(['3000', '--port', '4000', '--timeout', '3000', '--port=30000'], 3000, 3001), null)
})
