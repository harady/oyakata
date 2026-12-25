import { useEffect, useState } from 'react'
import type { Session } from '@oyakata/core'
import * as terminals from '../terminalPool'
import { canStopCommandPreview, type CommandPreview } from '../appHelpers'
import { keepRunningPreviews } from '../previewRetry'

/**
 * The previews of the commands sessions run in a shell of their own: gone with the shell or the session,
 * and stopped when the person asks, the shell then taken away (`removeShell`).
 */
export function useCommandPreviews(sessions: readonly Session[] | undefined, removeShell: (id: string) => void) {
  // A preview belongs to the conversation that launched the shell, in this window only.
  const [commandPreviews, setCommandPreviews] = useState<CommandPreview[]>([])
  useEffect(() => keepRunningPreviews(commandPreviews), [commandPreviews])
  const previewSessions = sessions
  useEffect(() => window.oyakata.onExit((id) => {
    setCommandPreviews((was) => was.some((preview) => preview.shellId === id) ? was.filter((preview) => preview.shellId !== id) : was)
  }), [])
  useEffect(() => {
    if (!previewSessions) return
    setCommandPreviews((was) => {
      if (!was.length) return was
      const live = new Set(previewSessions.filter((session) => !session.archived).map((session) => session.id))
      const kept = was.filter((preview) => live.has(preview.sessionId) && live.has(preview.shellId))
      return kept.length === was.length ? was : kept
    })
  }, [previewSessions])
  const stopCommandPreview = async (preview: CommandPreview) => {
    if (!canStopCommandPreview(preview)) return
    setCommandPreviews((was) => was.map((item) => item.shellId === preview.shellId ? { ...item, stop: 'stopping' } : item))
    const stopped = await window.oyakata.stopProcess(preview.shellId).catch(() => false)
    if (stopped) {
      terminals.dispose(preview.shellId)
      removeShell(preview.shellId)
    }
    setCommandPreviews((was) => stopped
      ? was.filter((item) => item.shellId !== preview.shellId)
      : was.map((item) => item.shellId === preview.shellId ? { ...item, stop: 'failed' } : item))
  }
  return { commandPreviews, setCommandPreviews, stopCommandPreview }
}
