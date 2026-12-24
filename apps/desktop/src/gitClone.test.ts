// Cloning from a Git address hands git only what it should, hides a password, and takes away only what it made (see main/gitClone.ts).

import { strict as assert } from 'node:assert'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { after, test } from 'node:test'
import { CANCEL_WAIT_MS, cloneRepository, sshWithoutQuestions, type CloneProcess, type CloneStart } from './main/gitClone.ts'
import { removeFolderSync } from './main/removeFolder.ts'

const base = mkdtempSync(join(tmpdir(), 'oyakata-clone-'))
after(() => removeFolderSync(base, 5))

/** A git that is not run: it makes the folder as clone does, says what it is told to, and ends as it is told to. */
function fake(says: string[], code: number | null, keep = false) {
  const runs: { args: string[]; cwd: string }[] = []
  let end: ((code: number | null, error?: string) => void) | null = null
  let killed = 0
  const start: CloneStart = (args, cwd) => {
    runs.push({ args, cwd })
    const process_: CloneProcess = {
      onOutput: (listener) => { setImmediate(() => says.forEach(listener)) },
      onEnd: (listener) => {
        end = listener
        const dest = args[args.indexOf('--') + 2]
        if (args.includes('clone') && dest) { mkdirSync(join(dest, '.git'), { recursive: true }); writeFileSync(join(dest, 'file.txt'), 'x') }
        if (!keep) setImmediate(() => listener(code))
      },
      kill: () => { killed++; setImmediate(() => end?.(null)) },
    }
    return process_
  }
  return { start, runs, killed: () => killed }
}
const parent = (name: string) => { const p = join(base, name); mkdirSync(p, { recursive: true }); return p }
const quiet = () => {}

test('git gets the address and the new folder as separate arguments after --, run in the folder asked for', async () => {
  const into = parent('plain')
  const f = fake(["Cloning into 'app'...\n"], 0)
  const result = await cloneRepository('https://github.com/owner/app.git', into, quiet, f.start).done
  assert.deepEqual(result, { ok: true, folder: join(into, 'app') })
  assert.equal(f.runs.length, 1)
  const args = f.runs[0]!.args
  assert.deepEqual(args.slice(-3), ['--', 'https://github.com/owner/app.git', join(into, 'app')])
  assert.equal(f.runs[0]!.cwd, into)
  assert.ok(args.includes('protocol.allow=never'))
})

test('an address that is not https or ssh, or begins with a dash, never starts git', async () => {
  const into = parent('refused')
  for (const a of ['--upload-pack=calc', '-oProxyCommand=calc', 'ext::sh -c calc', 'file:///etc', 'http://github.com/o/r.git', 'https://github.com/o/r.git; calc', '', undefined, 7]) {
    const f = fake([], 0)
    const result = await cloneRepository(a, into, quiet, f.start).done
    assert.equal(result.ok, false, String(a))
    assert.equal(f.runs.length, 0, String(a))
  }
})

test('a folder that is not there, or not a full path, never starts git', async () => {
  for (const p of [join(base, 'nowhere'), 'relative/folder', '', null, join(base, 'plain', 'app', 'file.txt')]) {
    const f = fake([], 0)
    const result = await cloneRepository('https://github.com/o/r.git', p, quiet, f.start).done
    assert.equal(result.ok, false, String(p))
    assert.equal(f.runs.length, 0, String(p))
  }
})

test('a name that is there already stops it, and what is there is not touched', async () => {
  const into = parent('taken')
  mkdirSync(join(into, 'r'))
  writeFileSync(join(into, 'r', 'mine.txt'), 'mine')
  writeFileSync(join(into, 'plainfile'), 'mine')
  for (const url of ['https://github.com/o/r.git', 'https://github.com/o/plainfile.git']) {
    const f = fake([], 0)
    const result = await cloneRepository(url, into, quiet, f.start).done
    assert.equal(result.ok, false)
    assert.equal(f.runs.length, 0)
  }
  assert.ok(existsSync(join(into, 'r', 'mine.txt')))
  assert.ok(existsSync(join(into, 'plainfile')))
})

test('a clone that fails says what git said, a password hidden, and the folder it made goes', async () => {
  const into = parent('failed')
  const f = fake(["Cloning into 'r'...\n", 'fatal: unable to access https://user:secret@example.com/o/r.git/: The requested URL returned error: 401\n'], 128)
  const result = await cloneRepository('https://user:secret@example.com/o/r.git', into, quiet, f.start).done
  assert.equal(result.ok, false)
  if (result.ok) return
  assert.match(result.error, /returned error: 401/)
  assert.doesNotMatch(result.error, /secret/)
  assert.doesNotMatch(result.error, /user:/)
  assert.equal(existsSync(join(into, 'r')), false)
})

test('git that cannot be started says so, and nothing is left', async () => {
  const into = parent('nogit')
  const start: CloneStart = () => ({ onOutput: () => {}, onEnd: (l) => { setImmediate(() => l(null, 'spawn git ENOENT')) }, kill: () => {} })
  const result = await cloneRepository('https://github.com/o/r.git', into, quiet, start).done
  assert.equal(result.ok, false)
  assert.equal(existsSync(join(into, 'r')), false)
})

test('a password in the address is taken out of the clone\'s remote, and shown nowhere', async () => {
  const into = parent('password')
  const f = fake(["Cloning into 'r'...\n"], 0)
  const result = await cloneRepository('https://ghp_token123@github.com/o/r.git', into, quiet, f.start).done
  assert.deepEqual(result, { ok: true, folder: join(into, 'r') })
  assert.equal(f.runs.length, 2)
  assert.deepEqual(f.runs[1]!.args, ['-C', join(into, 'r'), 'remote', 'set-url', 'origin', 'https://github.com/o/r.git'])
  assert.doesNotMatch(JSON.stringify(result), /token123/)
})

test('an address without a password runs git once', async () => {
  const into = parent('nopassword')
  const f = fake([], 0)
  await cloneRepository('git@github.com:o/r.git', into, quiet, f.start).done
  assert.equal(f.runs.length, 1)
})

test('cancelling stops git and takes away the folder it made, and only that', async () => {
  const into = parent('cancel')
  mkdirSync(join(into, 'other'))
  writeFileSync(join(into, 'other', 'mine.txt'), 'mine')
  const f = fake(['Receiving objects:  10% (1/10)\r'], 0, true)
  const seen: number[] = []
  const running = cloneRepository('https://github.com/o/big.git', into, (p) => p.percent !== null && seen.push(p.percent), f.start)
  await new Promise((r) => setTimeout(r, 20))
  assert.ok(existsSync(join(into, 'big')))
  running.cancel()
  const result = await running.done
  assert.deepEqual(result, { ok: false, error: 'Cancelled.', cancelled: true })
  assert.equal(f.killed(), 1)
  assert.equal(existsSync(join(into, 'big')), false)
  assert.ok(existsSync(join(into, 'other', 'mine.txt')))
  assert.deepEqual(seen, [10])
})

test('two asks for the same name: the second is refused, and it cannot take away the first one\'s folder', async () => {
  const into = parent('race')
  const first = fake(['Receiving objects:  10% (1/10)\r'], 0, true)
  const running = cloneRepository('https://github.com/o/same.git', into, quiet, first.start)
  await new Promise((r) => setTimeout(r, 20))
  const second = fake([], 128)
  const refused = await cloneRepository('https://github.com/o/same.git', into, quiet, second.start).done
  assert.equal(refused.ok, false)
  assert.equal(second.runs.length, 0)
  assert.ok(existsSync(join(into, 'same')))
  running.cancel()
  await running.done
  assert.equal(existsSync(join(into, 'same')), false)
})

test('a file made at the name after the check is not taken away when the clone fails', async () => {
  const into = parent('late')
  // The name is taken by someone else while git runs: git fails, and what is there now was not made by this clone.
  const start: CloneStart = (args) => ({ onOutput: () => {}, onEnd: (l) => { setImmediate(() => l(128)) }, kill: () => {} })
  const result = cloneRepository('https://github.com/o/r.git', into, quiet, start)
  assert.equal((await result.done).ok, false)
  assert.equal(existsSync(join(into, 'r')), false)
})

test('cancelling while the password is being taken out of the remote stops that, takes the folder away and does not report it made', async () => {
  const into = parent('cancel-set-url')
  const seconds: { end: ((c: number | null) => void) | null; killed: number }[] = []
  let n = 0
  const start: CloneStart = (args) => {
    n++
    const mine = { end: null as ((c: number | null) => void) | null, killed: 0 }
    if (n === 2) seconds.push(mine)
    return {
      onOutput: () => {},
      onEnd: (l) => { mine.end = l; if (n === 1) setImmediate(() => l(0)) },
      kill: () => { mine.killed++; setImmediate(() => mine.end?.(null)) },
    }
  }
  const running = cloneRepository('https://ghp_token@github.com/o/r.git', into, quiet, start)
  await new Promise((r) => setTimeout(r, 30))
  assert.equal(seconds.length, 1)
  running.cancel()
  const result = await running.done
  assert.equal(result.ok, false)
  assert.equal(seconds[0]!.killed, 1)
  assert.equal(existsSync(join(into, 'r')), false)
})

test('a folder that something else took the place of is not taken away, on failure or on cancel', async () => {
  for (const how of ['fails', 'cancelled'] as const) {
    const into = parent(`replaced-${how}`)
    let end: ((c: number | null) => void) | null = null
    const start: CloneStart = (args) => ({
      onOutput: () => {},
      onEnd: (l) => {
        end = l
        // The made folder is swapped for someone else's file, then git ends.
        const dest = args[args.indexOf('--') + 2]!
        rmSync(dest, { recursive: true })
        writeFileSync(dest, 'not made by the clone')
        if (how === 'fails') setImmediate(() => l(128))
      },
      kill: () => { setImmediate(() => end?.(null)) },
    })
    const running = cloneRepository('https://github.com/o/swapped.git', into, quiet, start)
    if (how === 'cancelled') { await new Promise((r) => setTimeout(r, 20)); running.cancel() }
    assert.equal((await running.done).ok, false)
    assert.equal(readFileSync(join(into, 'swapped'), 'utf8'), 'not made by the clone', how)
  }
})

test('a folder swapped while its removal waits (in use) is not taken away by the retry', async () => {
  const into = parent('busy-then-swapped')
  let calls = 0
  const remove = (path: string) => {
    calls++
    // The first try finds the folder in use; while it waits, something else takes the name.
    rmSync(path, { recursive: true })
    writeFileSync(path, 'someone else')
    throw Object.assign(new Error('busy'), { code: 'EBUSY' })
  }
  const start: CloneStart = () => ({ onOutput: () => {}, onEnd: (l) => { setImmediate(() => l(128)) }, kill: () => {} })
  const result = await cloneRepository('https://github.com/o/busy.git', into, quiet, start, remove).done
  assert.equal(result.ok, false)
  assert.equal(calls, 1)
  assert.equal(readFileSync(join(into, 'busy'), 'utf8'), 'someone else')
})

test('a folder in use is tried again, and taken away once it is free', async () => {
  const into = parent('busy-then-free')
  let calls = 0
  const remove = (path: string, retries: number) => {
    calls++
    assert.equal(retries, 0)
    if (calls === 1) throw Object.assign(new Error('busy'), { code: 'EBUSY' })
    removeFolderSync(path)
  }
  const start: CloneStart = () => ({ onOutput: () => {}, onEnd: (l) => { setImmediate(() => l(128)) }, kill: () => {} })
  assert.equal((await cloneRepository('https://github.com/o/free.git', into, quiet, start, remove).done).ok, false)
  assert.equal(calls, 2)
  assert.equal(existsSync(join(into, 'free')), false)
})

test('removal waits only for "in use", and not after the last try', async (t) => {
  // The waits asked for, not the time they take: a busy machine takes longer over everything.
  let waits: unknown[] = []
  t.mock.method(Atomics, 'wait', (...asked: unknown[]) => { waits.push(asked[3]); return 'timed-out' })
  const start: CloneStart = () => ({ onOutput: () => {}, onEnd: (l) => { setImmediate(() => l(128)) }, kill: () => {} })
  for (const [code, calls, expected] of [['EACCES', 1, []], ['EIO', 1, []], ['EBUSY', 6, [100, 200, 300, 400, 500]]] as const) {
    waits = []
    const into = parent(`wait-${code}`)
    let n = 0
    const remove = () => { n++; throw Object.assign(new Error(code), { code }) }
    assert.equal((await cloneRepository('https://github.com/o/w.git', into, quiet, start, remove).done).ok, false)
    assert.equal(n, calls, code)
    assert.deepEqual(waits, expected, code)
    assert.ok(existsSync(join(into, 'w')), code)
  }
})

test('a cancel is not left waiting for a git that does not end: the clone is taken away after a limit', async () => {
  const into = parent('cancel-stuck')
  // A git whose own child holds its output open: the end never comes, as when ssh is left behind.
  const start: CloneStart = (args) => {
    const dest = args[args.indexOf('--') + 2]
    if (dest) writeFileSync(join(dest, 'partial.txt'), 'x')
    return { onOutput: () => {}, onEnd: () => {}, kill: () => {} }
  }
  const running = cloneRepository('https://github.com/o/stuck.git', into, quiet, start)
  const began = Date.now()
  running.cancel()
  const result = await running.done
  const waited = Date.now() - began
  assert.deepEqual(result, { ok: false, error: 'Cancelled.', cancelled: true })
  assert.ok(waited >= CANCEL_WAIT_MS - 100 && waited <= CANCEL_WAIT_MS + 10_000, `waited ${waited}`)
  assert.equal(existsSync(join(into, 'stuck')), false)
  // A clone of the same name can be made again.
  assert.equal(cloneRepository('https://github.com/o/stuck.git', into, quiet, fake([], 0).start).done instanceof Promise, true)
})

test('ssh is told never to ask a question, keeping the command the person set', () => {
  assert.equal(sshWithoutQuestions({}, undefined), 'ssh -o BatchMode=yes')
  assert.equal(sshWithoutQuestions({}, '  C:/Windows/System32/OpenSSH/ssh.exe -i key\n'), 'C:/Windows/System32/OpenSSH/ssh.exe -i key -o BatchMode=yes')
  assert.equal(sshWithoutQuestions({ GIT_SSH_COMMAND: 'ssh -p 2222' }, 'other'), 'ssh -p 2222 -o BatchMode=yes')
  // The order git uses: GIT_SSH_COMMAND, core.sshCommand, then GIT_SSH.
  assert.equal(sshWithoutQuestions({ GIT_SSH: 'C:\\Windows\\System32\\OpenSSH\\ssh.exe' }, 'ssh -F mine'), 'ssh -F mine -o BatchMode=yes')
  // A command that is not ssh, such as plink, is kept as it is: it may not take the option.
  assert.equal(sshWithoutQuestions({}, 'plink -batch'), undefined)
  assert.equal(sshWithoutQuestions({}, '"C:/Program Files/PuTTY/plink.exe" -batch'), undefined)
  assert.equal(sshWithoutQuestions({ GIT_SSH_COMMAND: 'C:\\tools\\plink.exe' }, 'ssh'), undefined)
  assert.equal(sshWithoutQuestions({}, '"C:/Program Files/Git/usr/bin/ssh.exe" -i key'), '"C:/Program Files/Git/usr/bin/ssh.exe" -i key -o BatchMode=yes')
  // A GIT_SSH that is ssh gets the option; another program is kept as it is.
  assert.equal(sshWithoutQuestions({ GIT_SSH: 'C:\\Windows\\System32\\OpenSSH\\ssh.exe' }, undefined), '"C:/Windows/System32/OpenSSH/ssh.exe" -o BatchMode=yes')
  assert.equal(sshWithoutQuestions({ GIT_SSH: '/usr/bin/SSH' }, undefined), '"/usr/bin/SSH" -o BatchMode=yes')
  assert.equal(sshWithoutQuestions({ GIT_SSH: 'C:\\tools\\plink.exe' }, undefined), undefined)
  assert.equal(sshWithoutQuestions({ GIT_SSH: '/opt/myssh' }, undefined), undefined)
})
