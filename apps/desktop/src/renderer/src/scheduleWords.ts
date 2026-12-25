// When a scheduled task runs, in words.

import type { Schedule } from '@oyakata/core'
import { inOneLine, t } from './i18n'

export const DAY_NAMES = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat']

export const pad = (n: number) => String(n).padStart(2, '0')

/** A schedule in words, as the list and the page say it. */
export function scheduleWords(s: Schedule): string {
  switch (s.kind) {
    case 'hourly':
      return t('Every hour at :{minute}', { minute: pad(s.minute) })
    case 'daily':
      return t('Every day at {time}', { time: `${s.hour}:${pad(s.minute)}` })
    case 'weekdays':
      return t('Weekdays at {time}', { time: `${s.hour}:${pad(s.minute)}` })
    case 'weekly':
      return t('{days} at {time}', { days: inOneLine(s.days.map((d) => t(DAY_NAMES[d]!))), time: `${s.hour}:${pad(s.minute)}` })
    case 'cron':
      return t('Custom ({expression})', { expression: s.expression })
    case 'manual':
      return t('Manual')
  }
}
