// Writing on a pull request from the phone's page: a comment on it, or a reply under a comment on its
// lines. Merging and reviewing it have screens of their own (phonePull.tsx, phoneReview.tsx). What is written is kept on the
// phone until it is known to be on GitHub, so a lost connection or a closed page loses none of it.

import { useId, useState } from 'react'
import { COMMENT_MAX, type MobileActivity, type ReviewVerdict } from '@oyakata/core'
import { t } from '../i18n'
import { loadJson, saveJson } from '../storage'
import { sendPhoneComment } from './bridge'

/** Words not yet known to be on GitHub. `above`: the newest comment shown when any of them were first sent, by which they are found there; it stays when they are changed, as they may be changed back. */
export interface Draft {
  text: string
  above?: number
  /** Of a review (phoneReview.tsx): what it says, and that it was sent before with no answer. */
  verdict?: ReviewVerdict
  again?: true
  /** Of a pull request not made yet (phoneNewPull.tsx), whose description is the text. */
  title?: string
}

/** What the page forgets when it is paired or unpaired. */
export const COMMENT_DRAFTS_KEY = 'oyakata-phone-comments'
const MOST_DRAFTS = 30

const drafts = (): [string, Draft][] => {
  const kept = loadJson(COMMENT_DRAFTS_KEY)
  return Array.isArray(kept) ? (kept as [string, Draft][]).filter((d) => Array.isArray(d) && typeof d[1]?.text === 'string') : []
}

export const draftOf = (key: string): Draft | undefined => drafts().find(([k]) => k === key)?.[1]

export function keepDraft(key: string, draft: Draft | null): void {
  const others = drafts().filter(([k]) => k !== key)
  saveJson(COMMENT_DRAFTS_KEY, [...others, ...(draft && (draft.text.trim() || draft.again || draft.title?.trim()) ? [[key, draft]] : [])].slice(-MOST_DRAFTS))
}

/** A button that opens the box to write in; open from the start when words are left in it. */
export function CommentForm(props: { sessionId: string; activity: MobileActivity; login: string; replyTo?: number; onRead: () => void }) {
  const { sessionId, activity, login, replyTo } = props
  const key = `${sessionId}\n${activity.number}\n${replyTo ?? 0}`
  const [draft, setDraft] = useState<Draft>(() => draftOf(key) ?? { text: '' })
  const [open, setOpen] = useState(!!draft.text)
  const [busy, setBusy] = useState(false)
  const [said, setSaid] = useState('')
  const who = useId()
  const change = (next: Draft) => {
    setDraft(next)
    keepDraft(key, next)
  }
  const send = async () => {
    const body = draft.text.trim()
    if (!body || busy) return
    const above = draft.above ?? (replyTo ? activity.write?.lastLine : activity.write?.lastComment) ?? 0
    change({ text: draft.text, above })
    setBusy(true)
    setSaid('')
    const done = await sendPhoneComment(sessionId, { number: activity.number, login, body, above, ...(replyTo ? { replyTo } : {}) })
    setBusy(false)
    if (done.ok) {
      // Also when this screen was left meanwhile; words written since in a new one stay.
      if (draftOf(key)?.text === draft.text) keepDraft(key, null)
      setDraft({ text: '' })
      setOpen(false)
    }
    setSaid(done.ok ? t(replyTo ? 'Reply sent.' : 'Comment sent.') : t(done.error))
    props.onRead()
  }
  return (
    <div className="phone-comment">
      {!open ? (
        <button type="button" className="phone-new" onClick={() => { setOpen(true); setSaid('') }}>{t(draft.text.trim() ? 'Continue writing…' : replyTo ? 'Reply…' : 'Add a comment')}</button>
      ) : (
        <>
          <textarea value={draft.text} rows={3} maxLength={COMMENT_MAX} aria-label={t(replyTo ? 'Reply' : 'Comment')} aria-describedby={who} disabled={busy} onChange={(e) => change({ ...draft, text: e.target.value })} />
          <p id={who}>{t('This will be posted to GitHub as @{login} using gh.', { login })}</p>
          <div className="phone-commit-buttons">
            <button type="button" className="phone-new" disabled={busy || !draft.text.trim()} onClick={() => void send()}>{busy ? t('Sending…') : t(replyTo ? 'Send reply' : 'Send comment')}</button>
            <button type="button" className="phone-new" disabled={busy} onClick={() => { setOpen(false); setSaid('') }}>{t('Cancel')}</button>
          </div>
        </>
      )}
      {said && <p role="status">{said}</p>}
    </div>
  )
}
