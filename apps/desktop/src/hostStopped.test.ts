import assert from 'node:assert/strict'
import { test } from 'node:test'
import { loadAsBuilt } from './mainImports.ts'

loadAsBuilt({
  './appState': `
    export const workingNow = new Set(), backgroundNow = new Set()
    const at = (id, cwd = process.cwd()) => ({ id, cwd })
    export const appState = () => ({ sessions: [at('ran'), at('asked'), at('far', 'ssh://box/home/me/work'), { ...at('archived'), archived: true }] })
  `,
  './attention': 'export const dropHostNote = () => {}, notifyHostStopped = () => {}',
  './hostRestart': 'export const sendToOwners = () => {}, startAgainInWindows = () => {}, tellRestarting = () => {}',
  './mainContext': 'export const ptys = new Map(), starting = new Map(), send = () => {}',
  './quit': 'export const quitState = { agreed: false }',
  './sessionHost': 'export let goes; export const onHostStopped = (listener) => { goes = listener }',
  './sessionMail': 'export const mailHostRestarted = () => {}, mailHostRestarting = () => {}, mailMayEndWithHost = () => {}',
})

test('one being started as the host goes waits with the others, until it runs', async () => {
  const { hostStoppedNow, noteStartedAgain, watchHostStopped } = await import('./main/hostStopped.ts')
  const [context, host] = ['./mainContext', './sessionHost']
  const { starting } = await import(context)
  watchHostStopped()
  for (const id of ['asked', 'far', 'archived']) starting.set(id, Promise.resolve())
  const { goes } = await import(host)
  goes(['ran', 'archived'])
  assert.deepEqual(hostStoppedNow(), ['ran', 'asked'])
  noteStartedAgain('asked')
  assert.deepEqual(hostStoppedNow(), ['ran'])
})
