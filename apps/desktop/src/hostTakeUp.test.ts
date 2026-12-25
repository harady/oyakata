// A session its host ran on before the app came, taken up (HostConnection.adopt in src/main/sessionHost.ts).
// The host is a stand-in on another machine: it answers as src/host/index.ts does, as fast as it can.

import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { registerHooks } from 'node:module'
import { Duplex } from 'node:stream'
import { test } from 'node:test'
import ts from 'typescript'
import { loadAsBuilt } from './mainImports.ts'

interface Asked {
  t: string
  id?: string
  data?: string
}
const asked: Asked[] = []
const stream = new Duplex({
  read() {},
  write(piece: Buffer, _encoding, done) {
    for (const line of piece.toString().split('\n').filter(Boolean)) hear(JSON.parse(line) as Asked)
    done()
  },
})
stream.setEncoding('utf8')

/** Printed before the app took it up: sent as one piece once it does. */
let before: string | null = 'said earlier\n'
function hear(m: Asked): void {
  asked.push(m)
  const say = (t: string, data: string): void => void stream.push(`${JSON.stringify({ t, id: 's_1', pid: 7, data })}\n`)
  if (m.t === 'attach') {
    say('replay', before ?? '')
    before = null
  } else if (m.t === 'write') {
    const answer = `answer to ${m.data}`
    if (before === null) say('data', answer)
    else before += answer
  }
}

;(globalThis as unknown as { hostThere: unknown }).hostThere = {
  stream,
  hello: { terminals: [{ id: 's_1', pid: 7 }], keepsStatus: true, reads: true },
  run: { ended: new Promise(() => {}), stop() {} },
}
loadAsBuilt({
  electron: "export const app = { getPath: () => '', getVersion: () => '0', isPackaged: false, on() {} }; export const BrowserWindow = {}",
  'node-pty': 'export const spawn = () => {}',
  './machineHost': 'export const openMachineHost = async () => globalThis.hostThere',
  './wslHold': 'export const holdOpen = () => {}',
})
// Its classes take their fields as parameters, which is more than leaving the types out.
registerHooks({
  load(url, context, next) {
    if (!url.endsWith('/main/sessionHost.ts')) return next(url, context)
    const { outputText } = ts.transpileModule(readFileSync(new URL(url), 'utf8'), { compilerOptions: { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ESNext } })
    return { format: 'module', source: outputText, shortCircuit: true }
  },
})
const { adoptOnMachine, connectToMachine } = await import('./main/sessionHost.ts')

test('what a session taken up answers at once to what is written to it right away is told as new', async () => {
  const box = { kind: 'ssh', name: 'box' } as const
  assert.deepEqual(await connectToMachine(box, [], { fingerprint: '', taken: (terminals) => terminals } as Parameters<typeof connectToMachine>[2]), { ok: true })
  const terminal = adoptOnMachine(box, 's_1', 'hooks')!
  // As a chat does, its conversation asked for before its output is listened to.
  terminal.write('first\n')
  const heard: { data: string; again: boolean }[] = []
  terminal.onData((data, again) => heard.push({ data, again: !!again }))
  await new Promise((done) => setTimeout(done, 50))
  // The priority its sessions run at is told first, before any starts.
  assert.deepEqual(asked[0], { t: 'cpu', belowNormal: false, keepProcessorsFree: false })
  assert.deepEqual(asked.slice(1).map((m) => m.t), ['attach', 'write'])
  assert.deepEqual(heard, [{ data: 'said earlier\n', again: true }, { data: 'answer to first\n', again: false }])
})
