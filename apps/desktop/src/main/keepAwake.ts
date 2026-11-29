// Keeps the computer from sleeping while agents work (see `KeepAwakeMode` in
// @oyakata/core), so a long run left overnight is not cut off by sleep.
//
// How it is held depends on the system (see `keepAwakeBlocker`). The hold is a
// request of this running app and nothing is written to the system's power
// settings: it ends when the app quits.

import { powerSaveBlocker } from 'electron'
import { keepAwakeBlocker, shouldKeepAwake, type KeepAwakeMode } from '@oyakata/core'
import type { KeepAwakeStatus } from '../shared/api'

let mode: KeepAwakeMode = 'off'
let working: string[] = []
let isRunning: (sessionId: string) => boolean = () => false
let blockerId: number | null = null
let notify: (status: KeepAwakeStatus) => void = () => {}
let last = ''

/** The sessions whose agent is in the middle of a turn and still running. */
function workingAgents(): number {
  return working.filter((id) => isRunning(id)).length
}

function holding(): boolean {
  return blockerId !== null && powerSaveBlocker.isStarted(blockerId)
}

export function keepAwakeStatus(): KeepAwakeStatus {
  return { mode, active: holding() }
}

function refresh(): void {
  const want = shouldKeepAwake(mode, workingAgents())
  if (want && !holding()) {
    try {
      blockerId = powerSaveBlocker.start(keepAwakeBlocker(process.platform))
    } catch (err) {
      console.error('Could not keep the computer awake:', err)
      blockerId = null
    }
  } else if (!want && blockerId !== null) {
    if (powerSaveBlocker.isStarted(blockerId)) powerSaveBlocker.stop(blockerId)
    blockerId = null
  }
  const status = keepAwakeStatus()
  const key = `${status.mode}:${status.active}`
  if (key === last) return
  last = key
  notify(status)
}

export function startKeepAwake(initial: KeepAwakeMode, running: (sessionId: string) => boolean, onStatus: (status: KeepAwakeStatus) => void): void {
  mode = initial
  isRunning = running
  notify = onStatus
  refresh()
}

export function setKeepAwakeMode(next: KeepAwakeMode): void {
  mode = next
  refresh()
}

/** The renderer's list of sessions whose agent is working (not waiting for an answer). */
export function setWorkingForKeepAwake(ids: string[]): void {
  working = ids
  refresh()
}

/** A session's process ended, so it no longer counts as working. */
export function sessionEndedForKeepAwake(): void {
  refresh()
}

export function stopKeepAwake(): void {
  if (blockerId !== null && powerSaveBlocker.isStarted(blockerId)) powerSaveBlocker.stop(blockerId)
  blockerId = null
}
