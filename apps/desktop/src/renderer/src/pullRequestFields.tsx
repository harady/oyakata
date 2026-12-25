import { t } from './i18n'

/** The same fields for a new pull request and one already on GitHub. */
export function PullRequestFields<T extends { title: string; body: string }>({ value, disabled, onChange }: {
  value: T; disabled: boolean; onChange: (next: T) => void
}) {
  return <>
    <label>{t('Pull request title')}
      <input className="pr-text-field" autoFocus value={value.title} disabled={disabled} maxLength={256}
        onChange={(event) => onChange({ ...value, title: event.currentTarget.value })} />
    </label>
    <label>{t('Pull request description')}
      <textarea className="pr-text-field" rows={6} value={value.body} disabled={disabled} maxLength={65000}
        onChange={(event) => onChange({ ...value, body: event.currentTarget.value })} />
    </label>
  </>
}
