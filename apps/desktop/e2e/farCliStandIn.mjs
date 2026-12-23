// The stand-in agent of ssh-windows-cli.e2e.mjs and wsl-cli.e2e.mjs, as the text of a script for
// Node there. In the session `s_far`, it runs the `oyakata` command as an agent would, and notes
// what each was answered, in `cli-1.json` (its first start) or `cli-2.json` (after the app started
// again). `run` is the code of a function (args) => { code, out }: how it is run there.

export const farCliStandIn = (run) => `const { existsSync, writeFileSync } = require('node:fs')
const { spawnSync } = require('node:child_process')
const { join } = require('node:path')
const run = ${run}
console.log('stand-in claude here')
const id = process.env.OYAKATA_SESSION_ID
writeFileSync(id + '-env.json', JSON.stringify({ bin: process.env.OYAKATA_CLI_BIN || '', path: process.env.PATH || process.env.Path || '', url: !!process.env.OYAKATA_CLI_URL }))
;(async () => {
  if (id !== 's_far') return
  const round = existsSync('cli-1.json') ? 2 : 1
  const said = {}
  const asks = round === 1 ? {
    note: ['session', 'note', 'Testing far'],
    status: ['status'],
    list: ['session', 'list'],
    sendTwo: ['session', 'send', '--to', 'Claude two', 'hello there'],
    sendPc: ['session', 'send', '--to', 'Local helper', 'hi'],
    sendNone: ['session', 'send', '--to', 'Nobody here', 'hi'],
    sendPcId: ['session', 'send', '--to', 's_here', 'hi'],
    readPc: ['session', 'read', 'Local helper'],
    newOne: ['session', 'new', '--agent', 'claude'],
    renameOther: ['session', 'rename', '--session', 'Claude two', 'Other'],
    workbench: ['workbench', 'list'],
    rename: ['session', 'rename', 'Claude far'],
  } : { list: ['session', 'list'], sendPc: ['session', 'send', '--to', 'Local helper', 'hi'] }
  for (const [name, args] of Object.entries(asks)) said[name] = run(args)
  // Its own token, in the name of the other session there: the host there takes it for none.
  const url = new URL(process.env.OYAKATA_CLI_URL)
  url.searchParams.set('session', 's_two')
  said.otherToken = await fetch(url, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ session: 's_two', args: ['session', 'list'] }) }).then((r) => ({ code: r.status }), () => ({ code: 'failed' }))
  writeFileSync('cli-' + round + '.json', JSON.stringify(said))
})()
setInterval(() => {}, 1000)
`

/** The checks of what the stand-in was answered, the first time (see farCliStandIn). */
export function checkFirstRound(said, check) {
  const out = (name) => said[name]?.out ?? ''
  const ok = (name) => said[name]?.code === 0
  check('it says what it is doing', ok('note'), out('note'))
  check('it renames itself', ok('rename'), out('rename'))
  check('the status counts the sessions on its machine only', ok('status') && /: 2 sessions/.test(out('status')), out('status'))
  check('the list shows the sessions on its machine', ok('list') && out('list').includes('"Claude two"'), out('list'))
  check('and not the session of this computer', !out('list').includes('Local helper') && !out('list').includes('s_here'), out('list'))
  check('it sends to a session on its machine', ok('sendTwo') && /^(Sent to|Held for) "Claude two"/.test(out('sendTwo')), out('sendTwo'))
  const asNone = out('sendPc').split('Local helper').join('Nobody here')
  check('one of this computer is answered as a name no session has', !ok('sendPc') && asNone === out('sendNone') && out('sendNone').includes('no session is named'), `${out('sendPc')} / ${out('sendNone')}`)
  check('nor is it found by its ID', !ok('sendPcId') && out('sendPcId').includes('no session is named') && !out('sendPcId').includes('Local helper'), out('sendPcId'))
  check('nor read', !ok('readPc') && out('readPc').includes('no session is named'), out('readPc'))
  for (const name of ['newOne', 'renameOther', 'workbench']) check(`it may not: ${name}`, !ok(name) && out(name).includes('a session on another machine can'), out(name))
  check('its token does not speak for the other session there', said.otherToken?.code === 404, String(said.otherToken?.code))
}

/** After the app started again and reached the machine anew: the same, and what it changed stays. */
export function checkSecondRound(said, check) {
  const out = (name) => said[name]?.out ?? ''
  check('after the app starts again, it lists the sessions there still', said.list?.code === 0 && out('list').includes('"Claude two"') && !out('list').includes('Local helper'), out('list'))
  check('with its new name and its note', out('list').includes('"Claude far"') && out('list').includes('Testing far'), out('list'))
  check('and one of this computer is not found still', said.sendPc?.code !== 0 && out('sendPc').includes('no session is named'), out('sendPc'))
}
