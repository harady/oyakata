import { createContext, useContext, useState } from 'react'
import type { BranchFile } from '@oyakata/core'
import type { PullRequestReviewComment } from '../../shared/api'
import { t } from './i18n'
import { ReviewWords } from './reviewWords'

export const ShowSuggestionChange = createContext<(folder: string, file?: BranchFile) => void>(() => {})

export function ReviewSuggestion({ root, number, comment }: {
  root: string; number: number; comment: PullRequestReviewComment
}) {
  const open = useContext(ShowSuggestionChange)
  const [problem, setProblem] = useState(comment.suggestionProblem)
  const [pending, setPending] = useState(false)
  const [done, setDone] = useState<{ part: number; folder: string; file?: BranchFile }>()
  const ask = async (part: number) => {
    if (pending || done || !comment.suggestionKey) return
    setPending(true)
    try {
      const result = await window.oyakata.reviewSuggestion(root, number, comment.suggestionKey, part, !problem)
      if ('error' in result) setProblem(result.error)
      else if (result.applied) setDone({ part, folder: result.folder, file: result.file })
      else setProblem(undefined)
    } catch {
      setProblem('This file cannot be edited here.')
    } finally {
      setPending(false)
    }
  }
  return <ReviewWords body={comment.body} suggestion={comment.suggestion} action={(part) => {
    if (done) return done.part === part && <div className="suggestion-actions" role="status">
      {t('Applied to {path}. Not committed yet.', { path: comment.path })}
      <button type="button" className="mini" onClick={() => open(done.folder, done.file)}>{t('Open Changes')}</button>
    </div>
    return <div className="suggestion-actions">
      {problem ? <span role="status">{t(problem)}</span> : <span className="hint">{t('Only your local file will change. Nothing will be committed.')}</span>}
      {problem !== 'Already applied.' && <button type="button" className="mini" disabled={pending || !comment.suggestionKey}
        onClick={() => void ask(part)}>{t(problem ? 'Check again' : 'Apply suggestion')}</button>}
    </div>
  }} />
}
