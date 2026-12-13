import { useEffect, useRef, useState } from 'react'
import { applyAgentTitle, applyChosenNames, applyClaudeTitle, applyCodexThreadNames, defaultTitle, type ClaudeNames, type AppState } from '@oyakata/core'
import { onStatus } from '../terminalPool'

/** Claude Code writes a conversation's title a moment after the turn; asked again once, later, when it was not there yet. */
const TITLE_WAIT_MS = [2_000, 20_000]

export function useAgentNames(state: AppState | null, update: (fn: (s: AppState) => AppState) => void) {
  // Names given with Claude Code's `/rename` show on the tab (the later of that and the command wins).
  const [claudeNames, setClaudeNames] = useState<ClaudeNames>({ chosen: [], current: [] })
  const claudeNamesRef = useRef(claudeNames)
  claudeNamesRef.current = claudeNames
  useEffect(() => {
    void window.oyakata.claudeNames().then(setClaudeNames)
    return window.oyakata.onClaudeNames(setClaudeNames)
  }, [])
  // Also when a session learns its conversation ID, after the names arrived.
  const conversationKey = state?.sessions.map((s) => s.vendorSessionId ?? '').join(',')
  useEffect(() => {
    if (conversationKey !== undefined) update((s) => applyChosenNames(s, claudeNames.chosen))
  }, [claudeNames, conversationKey, update])
  const [codexNames, setCodexNames] = useState<[string, string][]>([])
  useEffect(() => {
    let received = false
    const off = window.oyakata.onCodexNames((names) => {
      received = true
      setCodexNames(names)
    })
    void window.oyakata.codexNames().then((names) => { if (!received) setCodexNames(names) })
    return () => { received = true; off() }
  }, [])
  useEffect(() => {
    if (conversationKey !== undefined) update((s) => applyCodexThreadNames(s, codexNames))
  }, [codexNames, conversationKey, update])
  // An agent run over ACP sends its conversation's title as it names it.
  useEffect(
    () => window.oyakata.onAgentInfo((id, info) => info.title && update((s) => applyAgentTitle(s, id, info.title!))),
    [update],
  )
  // The title Claude Code gives a conversation names its tab once a turn has ended (until the tab is named).
  const stateRef = useRef(state)
  stateRef.current = state
  useEffect(() => {
    const timers = new Map<string, ReturnType<typeof setTimeout>>()
    const ask = (id: string, attempt: number) => {
      const s = stateRef.current?.sessions.find((x) => x.id === id)
      if (!s?.vendorSessionId || s.draft || s.titleSince || s.vendor !== 'claude') return
      if (!s.titleTracksClaude && s.title !== defaultTitle(s.vendor, s.cwd)) return
      void window.oyakata.claudeAiTitle(s.vendorSessionId).then((title) => {
        if (title) update((st) => applyClaudeTitle(st, id, title))
        else if (attempt + 1 < TITLE_WAIT_MS.length) timers.set(id, setTimeout(() => ask(id, attempt + 1), TITLE_WAIT_MS[attempt + 1]))
      })
    }
    const off = onStatus((id, status) => {
      if (status !== 'waiting') return
      clearTimeout(timers.get(id))
      timers.set(id, setTimeout(() => ask(id, 0), TITLE_WAIT_MS[0]))
    })
    return () => {
      off()
      timers.forEach(clearTimeout)
    }
  }, [update])
  return { claudeNamesRef }
}
