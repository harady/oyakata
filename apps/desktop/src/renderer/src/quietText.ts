import { t } from './i18n'

/** What a row says of an agent at work that has not moved for `minutes`: that alone, not that it is stuck, which nobody can tell from here. */
export function quietText(minutes: number): { short: string; title: string } {
  if (minutes < 60) return { short: t('Quiet {n}m', { n: String(minutes) }), title: t('No activity for {n} min. A long task can look like this too.', { n: String(minutes) }) }
  const n = String(Math.floor(minutes / 60))
  return { short: t('Quiet {n}h', { n }), title: t('No activity for {n} h. A long task can look like this too.', { n }) }
}
