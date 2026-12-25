import type { ClaudeStreamEvent, CodexServerEvent } from '@oyakata/core'

export function codexToolProgress(send: (event: ClaudeStreamEvent) => void) {
  let threadId: string | undefined
  let turn: string | undefined
  const calls = new Map<string, string>()

  function clear(): void {
    if (threadId) for (const [itemId, message] of calls) {
      if (message) send({ kind: 'codex-progress', threadId, itemId })
    }
    calls.clear()
    turn = undefined
  }

  return {
    open(id: string) {
      if (id === threadId) return
      clear()
      threadId = id
    },
    accept(event: CodexServerEvent) {
      if (!threadId || !('threadId' in event) || event.threadId !== threadId) return
      if (event.kind === 'turn-start' && !event.subagent && turn !== event.turnId) {
        clear()
        turn = event.turnId
      }
      if (!turn || !('turnId' in event) || event.turnId !== turn) return
      if (event.kind === 'turn-end' && !event.subagent) return clear()
      if (event.kind === 'mcp-call') {
        const { itemId } = event
        if (event.ended) {
          if (calls.get(itemId)) send({ kind: 'codex-progress', threadId, itemId })
          calls.delete(itemId)
        } else if (!calls.has(itemId) && calls.size < 100) calls.set(itemId, '')
      }
      if (event.kind === 'mcp-progress') {
        const { itemId, message } = event
        if (!calls.has(itemId) || calls.get(itemId) === message) return
        calls.set(itemId, message)
        send({ kind: 'codex-progress', threadId, itemId, message })
      }
    },
  }
}
