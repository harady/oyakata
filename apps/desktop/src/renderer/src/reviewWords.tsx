import type { ReactNode } from 'react'
import { suggestionParts, type SuggestionRange } from '@oyakata/core'
import { t } from './i18n'
import { OthersWords } from './othersWords'

/** The same preview on both screens. A phone has no local edit action. */
export function ReviewWords({ body, suggestion, action }: {
  body: string
  suggestion?: SuggestionRange
  action?: (part: number) => ReactNode
}) {
  const words = action ? 'pr-words' : 'phone-pr-body'
  if (!suggestion) return <OthersWords className={words} text={body} />
  return <>{suggestionParts(body).map((block, i) => 'words' in block
    ? block.words.trim() && <OthersWords key={i} className={words} text={block.words} />
    : <div key={i} className="review-suggestion">
      <b>{t('Suggested change')}</b>
      <pre className={action ? 'pr-thread-lines' : 'phone-pr-lines'}>
        {suggestion.before.map((line, n) => <span key={n} className="diff-line del">-{line}</span>)}
        {block.after.map((line, n) => <span key={n} className="diff-line add">+{line}</span>)}
      </pre>
      {action?.(i)}
    </div>)}</>
}
