import { useEffect, type RefObject } from 'react'
import type { AppState } from '@oyakata/core'
import type { CodexSandboxNeed } from '../../../shared/api'
import * as terminals from '../terminalPool'
import { noteCodexSandbox } from '../codexSandboxNote'

/** How often a chat that waits for its turn, its questions or its messages is looked at again. */
const LOOK_AGAIN_MS = 2000

/**
 * The Codex chats that read only until Codex's sandbox is set up on this Windows computer. Set up,
 * each is started again as soon as nothing is under way or waits in it: the same conversation, now a
 * workspace. The Codex that ran goes on without the sandbox.
 */
export function useCodexSandbox(state: RefObject<AppState | null>): void {
  useEffect(() => {
    let live = true
    let needs: Record<string, CodexSandboxNeed> = {}
    let timer: ReturnType<typeof setTimeout> | undefined
    const startAgain = async () => {
      clearTimeout(timer)
      const done = Object.keys(needs).filter((id) => needs[id]!.phase === 'done' && terminals.looksAfter(id))
      for (const id of done) {
        if (!(await window.oyakata.reopenForCodexSandbox(id).catch(() => false)) || !live) continue
        const session = state.current?.sessions.find((s) => s.id === id)
        if (session && !session.archived) terminals.restart(session)
      }
      clearTimeout(timer)
      if (live && done.length) timer = setTimeout(() => void startAgain(), LOOK_AGAIN_MS)
    }
    const heard = (now: Record<string, CodexSandboxNeed>) => {
      if (!live) return
      needs = now
      noteCodexSandbox(now)
      void startAgain()
    }
    const stop = window.oyakata.onCodexSandbox(heard)
    void window.oyakata.codexSandbox().then(heard, () => {})
    return () => {
      live = false
      clearTimeout(timer)
      stop()
    }
  }, [state])
}
