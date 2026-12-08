import { useEffect, useRef, useState } from 'react'
import { applyAgentTitle, applyChosenNames, applyCodexThreadNames, type ClaudeNames, type AppState } from '@oyakata/core'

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
  return { claudeNamesRef }
}
