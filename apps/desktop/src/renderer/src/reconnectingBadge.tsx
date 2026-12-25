import { t } from './i18n'

/** A session whose connection to its machine is being made again: it has not ended, though nothing of it is heard. */
export function ReconnectingBadge() {
  return (
    <span className="status st-not-started" title={t('Reconnecting…')}>
      <span className="st-icon" aria-hidden="true">↻</span>
      <span className="st-word">{t('Reconnecting…')}</span>
    </span>
  )
}
