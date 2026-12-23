// The row at the end of a chat while the agent works: how long its turn has run and what it is doing.
import { useEffect, useMemo, useReducer, useRef, useState } from 'react'
import { isCompactCommand, type ChatItem } from '@oyakata/core'
import { elapsedText } from './chatFormat'
import { t } from './i18n'
import { STILL, useWorkingMark } from './spin'

/**
 * At the end of the conversation while the agent works: how long its turn has run, and what it
 * is doing now (the call still running, or thinking). Counted from when the app saw the turn
 * start; the count moves once a second, and only while the turn goes on.
 */
export function WorkingRow(props: {
  items: readonly ChatItem[]
  asking: boolean
  compacting: boolean
  compactingSince?: number
  compactFromHistory: boolean
  /** The agent rests in its turn (Codex in persistent mode), for as long as it said when known. */
  resting?: { durationMs?: number }
  /** A request failed and the agent tries again. */
  retrying?: { attempt: number; max?: number }
}) {
  // From the message that started the turn, when its time is recorded; else from now.
  const [shownAt] = useState(() => Date.now())
  // Looked for again only when the conversation changes, from its end.
  const startedAt = useMemo(() => {
    for (let i = props.items.length - 1; i >= 0; i--) {
      const item = props.items[i]!
      if (item.kind === 'user' || (item.kind === 'notice' && item.startsTurn)) return 'at' in item && typeof item.at === 'number' ? item.at : undefined
    }
    return undefined
  }, [props.items])
  // The count moves only while the row can be seen: not in a pane in the back (another tab or
  // workbench) or with the window hidden. Seen again, it shows the time from the start.
  const ref = useRef<HTMLParagraphElement>(null)
  const [, tick] = useReducer((n: number) => n + 1, 0)
  useEffect(() => {
    const el = ref.current
    if (!el) return
    let onScreen = false
    let timer: ReturnType<typeof setInterval> | null = null
    const update = () => {
      const run = onScreen && !document.hidden
      if (run && !timer) {
        tick()
        timer = setInterval(tick, 1000)
      } else if (!run && timer) {
        clearInterval(timer)
        timer = null
      }
    }
    const seen = new IntersectionObserver((entries) => {
      onScreen = entries.some((e) => e.isIntersecting)
      update()
    })
    seen.observe(el)
    document.addEventListener('visibilitychange', update)
    return () => {
      seen.disconnect()
      document.removeEventListener('visibilitychange', update)
      if (timer) clearInterval(timer)
    }
  }, [])
  const last = props.items[props.items.length - 1]
  // Codex chat-only compaction is an operation. A prompt can start with the same words.
  const requested = props.compactFromHistory && last?.kind === 'user' && isCompactCommand(last.text)
  // One that began by itself counts from when it did, not from the turn's start.
  const compactSince = useRef<number | null>(null)
  if (!props.compacting) compactSince.current = null
  else compactSince.current ??= Date.now()
  const compacting = props.compactingSince !== undefined || props.compacting || requested
  const turnStart = startedAt && startedAt <= shownAt ? startedAt : shownAt
  const since = props.compactingSince ?? (requested ? turnStart : compactSince.current ?? turnStart)
  const restFor = props.resting?.durationMs
  const doing = props.asking
    ? t('Waiting for your answer')
    : props.resting
      ? restFor !== undefined ? t('Resting ({time})', { time: elapsedText(Math.round(restFor / 1000)) }) : t('Resting')
      : props.retrying
        ? props.retrying.max !== undefined ? t('Cannot reach the service, trying again ({attempt} of {max})', { attempt: String(props.retrying.attempt), max: String(props.retrying.max) }) : t('Cannot reach the service, trying again')
        : last?.kind === 'tool' && last.result === undefined ? `${last.name} ${last.summary}`.trim() : t('Thinking')
  const seconds = Math.max(0, Math.floor((Date.now() - since) / 1000))
  const mark = useWorkingMark('twinkle')
  return (
    <p className="chat-working" role="status" ref={ref}>
      {/* Twinkles from the page's one clock for it (spin.ts). */}
      <span className="chat-working-mark" aria-hidden="true" ref={mark}>
        {STILL}
      </span>
      {compacting ? (
        <>
          <span className="chat-working-doing">{t('Compacting the session')}</span> <span className="chat-working-time">{elapsedText(seconds)}</span> · <span className="chat-working-doing">{t('usually 1–2 min')}</span>
        </>
      ) : (
        <><span className="chat-working-time">{elapsedText(seconds)}</span> · <span className="chat-working-doing">{doing}</span></>
      )}
    </p>
  )
}
