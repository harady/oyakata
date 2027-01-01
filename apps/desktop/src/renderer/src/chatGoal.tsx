import { useEffect, useState } from 'react'
import { GOAL_STATUS_LABEL, goalTime, type AgentGoal } from '@oyakata/core'
import { type SentEdits } from './chatDraft'
import { t } from './i18n'

/** A chat-only Codex session's goal, as its app-server tells it. */
export function useCodexGoal(sessionId: string, enabled: boolean): AgentGoal | null {
  const [goal, setGoal] = useState<AgentGoal | null>(null)
  useEffect(() => {
    setGoal(null)
    if (!enabled) return
    let live = true
    let changed = false
    const off = window.oyakata.onCodexGoal((id, next) => {
      if (id !== sessionId) return
      changed = true
      setGoal(next)
    })
    void window.oyakata.codexGoal(sessionId).then((next) => {
      if (live && !changed) setGoal(next)
    }).catch(() => {})
    return () => { live = false; off() }
  }, [sessionId, enabled])
  return goal
}

/** The goal's place among the edits kept for a conversation (see sentEdits). */
export const GOAL_EDIT = 'goal'

/** What can be done with the goal: Codex pauses and resumes one, Claude Code only clears it. */
export interface GoalActions {
  pause?: () => void
  resume?: () => void
  /** New words for it; true once the agent took them. */
  save: (objective: string) => Promise<boolean>
  clear: () => void
}

/**
 * The goal the agent works toward across turns (/goal), in one row above the message box, only
 * while there is one: how it stands, its words (the whole of them, with what its last check
 * said, on a click), and what can be done with it. Its words are changed in the row itself, so
 * a message being written stays as it is.
 */
export function GoalRow({ goal, actions, edits, editing, onEditing, disabled }: {
  goal: AgentGoal
  actions: GoalActions
  /** Where words not yet saved are kept while the chat is off the page. */
  edits: SentEdits
  editing: boolean
  onEditing: (editing: boolean) => void
  /** The agent does not run: nothing can be changed. */
  disabled: boolean
}) {
  const [open, setOpen] = useState(false)
  const [words, setWords] = useState(goal.objective)
  const [saving, setSaving] = useState(false)
  // Editing begins with its words as they are now. Set while drawing, not after: drawn once with the
  // words left from the last time, what is typed at once would be taken back.
  const from = editing ? goal.objective : null
  const [began, setBegan] = useState<string | null>(null)
  if (began !== from) {
    setBegan(from)
    if (from !== null) setWords(edits.get(GOAL_EDIT, from) ?? from)
  }
  /** Saved or left: the words are not brought back. */
  const done = () => {
    edits.delete(GOAL_EDIT)
    onEditing(false)
  }
  const meta = goal.seconds ? goalTime(goal.seconds) : goal.checks ? (goal.checks === 1 ? t('1 check') : t('{count} checks', { count: goal.checks })) : ''
  const stopped = goal.status === 'paused' || goal.status === 'blocked' || goal.status === 'limited'
  const save = async () => {
    const next = words.trim()
    if (!next || saving) return
    if (next === goal.objective) return done()
    setSaving(true)
    const ok = await actions.save(next).finally(() => setSaving(false))
    if (ok) done()
  }
  return (
    <section className={`chat-goal ${goal.status}${open ? ' open' : ''}`} aria-label={t('Goal')}>
      <div className="chat-goal-head">
        <span className="chat-goal-state">{t(GOAL_STATUS_LABEL[goal.status])}</span>
        {editing ? (
          <textarea
            className="chat-goal-words"
            aria-label={t('Goal')}
            value={words}
            rows={Math.min(6, Math.max(1, words.split('\n').length))}
            autoFocus
            disabled={saving}
            onChange={(e) => {
              setWords(e.target.value)
              edits.set(GOAL_EDIT, goal.objective, e.target.value)
            }}
            onKeyDown={(e) => {
              if (e.nativeEvent.isComposing) return
              if (e.key === 'Escape') {
                // Not the agent's: Esc in the message box stops its turn.
                e.preventDefault()
                e.stopPropagation()
                done()
              } else if (e.key === 'Enter' && !e.shiftKey) {
                e.preventDefault()
                void save()
              }
            }}
          />
        ) : (
          <button
            type="button"
            className="chat-goal-objective"
            aria-expanded={open}
            title={open ? t('Hide full goal') : t('Show full goal')}
            onClick={() => setOpen(!open)}
          >
            {goal.objective}
          </button>
        )}
        {!editing && meta && <span className="chat-goal-meta">{meta}</span>}
        {editing ? (
          <>
            <button type="button" className="mini" disabled={saving || !words.trim()} onClick={() => void save()}>{t('Save')}</button>
            <button type="button" className="mini" disabled={saving} onClick={done}>{t('Cancel')}</button>
          </>
        ) : (
          <>
            {actions.pause && goal.status === 'active' && (
              <button type="button" className="mini" title={t('Pause goal')} disabled={disabled} onClick={actions.pause}>{t('Pause')}</button>
            )}
            {actions.resume && stopped && (
              <button type="button" className="mini" title={t('Resume goal')} disabled={disabled} onClick={actions.resume}>{t('Resume')}</button>
            )}
            <button type="button" className="mini" title={t('Edit goal')} disabled={disabled} onClick={() => onEditing(true)}>{t('Edit')}</button>
            <button type="button" className="mini" title={t('Clear goal')} disabled={disabled} onClick={actions.clear}>{t('Clear')}</button>
          </>
        )}
      </div>
      {open && !editing && goal.lastCheck && (
        <p className="chat-goal-check">
          <span className="chat-goal-check-label">{t('Last check')}</span> {goal.lastCheck}
        </p>
      )}
    </section>
  )
}
