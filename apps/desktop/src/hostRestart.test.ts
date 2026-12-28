import assert from 'node:assert/strict'
import { test } from 'node:test'
import { loadAsBuilt } from './mainImports.ts'
import { HOST_NOT_KNOWN } from './shared/api.ts'

loadAsBuilt({
  './appState': "export const workingNow = new Set(['first']), backgroundNow = new Set(['second']), cutOff = [], noteCutOffWithHost = (...ids) => cutOff.push(ids)",
  './mainContext': `
    export const sent = []
    export const openWindows = () => [1, 2].map(pageId => ({
      pageId, win: { isDestroyed: () => false, webContents: { send: (...args) => sent.push([pageId, ...args]) } }
    }))
  `,
  './quit': 'export const HOST_END_WAIT_MS = 100',
  './sessionHost': `
    export async function restartSessionHost(ms, beforeEnd) {
      beforeEnd(['first', 'second', 'untaken'])
      throw new Error(${JSON.stringify(HOST_NOT_KNOWN)})
    }
  `,
  './sessionMail': 'export function mailHostRestarting() {}; export function mailHostRestarted() {}',
  './viewers': "export const ownerOf = id => id === 'first' ? 1 : id === 'second' ? 2 : undefined",
})

test('when the new host cannot be reached, each window still gets the sessions it should start again', async () => {
  const { restartHostFromApp } = await import('./main/hostRestart.ts')
  const context = './mainContext'
  const { sent } = await import(context)
  const state = './appState'
  const { cutOff } = await import(state)
  assert.deepEqual(await restartHostFromApp(), { ok: false, error: HOST_NOT_KNOWN })
  assert.deepEqual(sent, [
    [1, 'host:restarting', ['first', 'untaken']],
    [2, 'host:restarting', ['second']],
    [1, 'host:restarted', ['first', 'untaken'], ['first'], []],
    [2, 'host:restarted', ['second'], [], ['second']],
  ])
  // Kept in the main process too, for whichever window starts them.
  assert.deepEqual(cutOff, [[['first'], ['second']]])
})
