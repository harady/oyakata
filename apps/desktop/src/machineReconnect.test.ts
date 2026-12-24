import assert from 'node:assert/strict'
import { test } from 'node:test'
import { mayAsk, reconnect, RECONNECT_FOR_MS, whyRefused, whyUnreached, type ReconnectAnswer } from './main/machineReconnect.ts'

/** A clock of its own, and a machine that answers as told. */
function trial(answer: () => ReconnectAnswer | Promise<ReconnectAnswer> = () => 'unreached') {
  let now = 0
  const timers: { at: number; then: () => void }[] = []
  const states: string[] = []
  const tries: number[] = []
  const it = reconnect({
    attempt: async () => {
      tries.push(now)
      return answer()
    },
    changed: (state) => states.push(state),
    now: () => now,
    later: (then, ms) => {
      const timer = { at: now + ms, then }
      timers.push(timer)
      return () => void (timers.includes(timer) && timers.splice(timers.indexOf(timer), 1))
    },
    random: () => 0,
  })
  const settle = () => new Promise((r) => setImmediate(r))
  const pass = async (ms: number) => {
    const end = now + ms
    for (;;) {
      await settle()
      const next = timers.sort((a, b) => a.at - b.at)[0]
      if (!next || next.at > end) break
      timers.shift()
      now = next.at
      next.then()
    }
    now = end
  }
  return { it, states, tries, timers, pass, settle }
}

test('a connection lost is tried again with longer and longer waits, then given up', async () => {
  const t = trial()
  await t.pass(100_000)
  t.it.lost()
  await t.pass(RECONNECT_FOR_MS * 2)
  assert.deepEqual(t.tries.slice(0, 7).map((at) => (at - 100_000) / 1000), [1, 3, 8, 18, 48, 108, 168])
  assert.equal(t.it.state, 'given-up')
  assert.ok(t.tries.at(-1)! - 100_000 <= RECONNECT_FOR_MS + 60_000)
  assert.equal(t.timers.length, 0)
})

test('it stops once the machine is there again, and says so once', async () => {
  let up = false
  const t = trial(() => (up ? 'connected' : 'unreached'))
  t.it.lost()
  await t.pass(5_000)
  up = true
  await t.pass(60_000)
  assert.equal(t.it.state, 'connected')
  assert.equal(t.states.filter((s) => s === 'connected').length, 1)
  const tries = t.tries.length
  await t.pass(RECONNECT_FOR_MS)
  assert.equal(t.tries.length, tries)
})

test('one that turns the app away is tried once, and a network that is back does not try it again', async () => {
  const t = trial(() => 'refused')
  t.it.lost()
  await t.pass(RECONNECT_FOR_MS)
  t.it.networkBack()
  await t.pass(RECONNECT_FOR_MS)
  assert.equal(t.tries.length, 1)
  assert.equal(t.it.state, 'refused')
  t.it.tryNow()
  await t.settle()
  assert.equal(t.tries.length, 2)
})

test('a try that throws is not made again', async () => {
  const t = trial(() => Promise.reject(new Error('no')))
  t.it.lost()
  await t.pass(RECONNECT_FOR_MS)
  assert.equal(t.tries.length, 1)
  assert.equal(t.it.state, 'refused')
})

test('a network that is back starts one given up again, at once and from the first wait', async () => {
  const t = trial()
  t.it.lost()
  await t.pass(RECONNECT_FOR_MS * 2)
  const before = t.tries.length
  t.it.networkBack()
  await t.pass(1_000)
  assert.equal(t.tries.length, before + 2)
})

test('a network back during a try does not start a second one, but the waits start over', async () => {
  let answer: (a: ReconnectAnswer) => void = () => {}
  const t = trial(() => new Promise<ReconnectAnswer>((done) => (answer = done)))
  t.it.lost()
  await t.pass(1_000)
  answer('unreached')
  await t.pass(2_000)
  assert.equal(t.tries.length, 2)
  t.it.networkBack()
  t.it.networkBack()
  await t.settle()
  assert.equal(t.tries.length, 2)
  answer('unreached')
  await t.pass(1_000)
  assert.equal(t.tries.length, 3)
})

test('a connection that goes again soon after it was made does not start the waits over', async () => {
  const t = trial(() => 'connected')
  await t.pass(100_000)
  t.it.lost()
  await t.pass(1_000)
  assert.equal(t.it.state, 'connected')
  const from = t.tries.at(-1)!
  t.it.lost()
  await t.pass(10_000)
  assert.equal(t.tries.at(-1)! - from, 2_000)
})

test('the person connecting meanwhile ends the waiting, and a late answer changes nothing', async () => {
  let answer: (a: ReconnectAnswer) => void = () => {}
  const t = trial(() => new Promise<ReconnectAnswer>((done) => (answer = done)))
  t.it.lost()
  await t.pass(1_000)
  t.it.connected()
  answer('refused')
  await t.pass(RECONNECT_FOR_MS)
  assert.equal(t.it.state, 'connected')
  assert.equal(t.tries.length, 1)
})

test('stopped, it does nothing more', async () => {
  const t = trial()
  t.it.lost()
  t.it.stop()
  t.it.networkBack()
  t.it.tryNow()
  await t.pass(RECONNECT_FOR_MS)
  assert.equal(t.tries.length, 0)
  assert.equal(t.timers.length, 0)
})

test('what ssh says tells a machine that is away from one that turns the app away', () => {
  for (const said of [
    'ssh: connect to host dev-box port 22: Connection timed out',
    'ssh: connect to host 10.0.0.5 port 22: Connection refused',
    'ssh: Could not resolve hostname dev-box: No such host is known.',
    'ssh: connect to host dev-box port 22: Network is unreachable',
    'Timeout, server dev-box not responding.',
    'kex_exchange_identification: Connection closed by remote host',
    'Connection closed by UNKNOWN port 65535',
  ]) assert.equal(whyUnreached(said), 'unreached', said)
  for (const said of [
    'me@dev-box: Permission denied (publickey,password).',
    'Host key verification failed.',
    '@    WARNING: REMOTE HOST IDENTIFICATION HAS CHANGED!     @',
    // A jump host's own words come before what the first ssh makes of them.
    'me@jump: Permission denied (publickey).\nConnection closed by UNKNOWN port 65535',
    'Its session host did not answer',
    'spawn ssh ENOENT',
    '',
  ]) assert.equal(whyUnreached(said), 'refused', said)
})

test('why it was turned away is said only when ssh leaves no doubt', () => {
  assert.equal(whyRefused('me@box: Permission denied (publickey,password).'), 'sign-in')
  assert.equal(whyRefused('Received disconnect from 10.0.0.5 port 22:2: Too many authentication failures'), 'sign-in')
  assert.equal(whyRefused('@    WARNING: REMOTE HOST IDENTIFICATION HAS CHANGED!     @\nHost key verification failed.'), 'host-key')
  assert.equal(whyRefused('WARNING: REMOTE HOST IDENTIFICATION HAS CHANGED!\nme@box: Permission denied (publickey).'), 'host-key')
  // An unknown key says only this; a program there may be denied a file; and it may not have answered at all.
  for (const said of ['Host key verification failed.', 'sh: 1: node: Permission denied', 'Its session host did not answer', '']) assert.equal(whyRefused(said), undefined, said)
})

test('a connection that may ask is known by its settings', () => {
  const none = () => false
  const usual = 'user me\nhostname dev-box\nidentityfile ~/.ssh/id_ed25519\nidentityfile ~/.ssh/id_ed25519_sk\nbatchmode no'
  assert.equal(mayAsk(usual, none), null)
  assert.equal(mayAsk(usual, (file) => file === '~/.ssh/id_ed25519_sk'), 'key')
  assert.equal(mayAsk(usual, (file) => file === '~/.ssh/id_ed25519'), null)
  assert.equal(mayAsk('proxycommand sign-in-tool access ssh --hostname %h', none), 'proxy')
  assert.equal(mayAsk('proxycommand none\r\nproxyjump none', none), null)
  assert.equal(mayAsk('user me\r\nproxyjump jump', none), 'jump')
  assert.equal(mayAsk('pkcs11provider /usr/lib/card.so', none), 'key')
  assert.equal(mayAsk('identityagent ~/.manager/agent.sock', none), 'agent')
  assert.equal(mayAsk('identityagent SSH_AUTH_SOCK\nidentityagent none', none), null)
  assert.equal(mayAsk('', none), null)
})
