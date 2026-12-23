// A line above a box whose words go to an agent, while they hold what looks like an API key. It says
// so and offers to take the key out; sending is never held up. Only what every key of that vendor
// begins with is shown, and the key is written nowhere.
import { useMemo } from 'react'
import { apiKeysIn, withoutApiKeys } from '@oyakata/core'
import { t } from './i18n'

export function ApiKeyNote({ text, onChange }: { text: string; onChange: (text: string) => void }) {
  const starts = useMemo(() => [...new Set(apiKeysIn(text).map((key) => `${key.prefix}…`))].join(' '), [text])
  if (!starts) return null
  return (
    <div className="composer-note ask api-key-note">
      <span role="status">{t('This looks like an API key: {starts}', { starts })}</span>
      <button type="button" className="mini" title={t('Takes the key out of the message')} onClick={() => onChange(withoutApiKeys(text))}>{t('Remove')}</button>
    </div>
  )
}
