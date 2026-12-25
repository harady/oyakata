// The first message on the New session page of an item: its title and goal, and how to say that it
// is done, for a session that will have the item (see startTakesItem in core's items.ts).

import { startTakesItem, type Item } from '@oyakata/core'
import { t } from './i18n'

const doneLine = (n: number) => t('When this is done, mark the item done with: {command}', { command: `oyakata item done ${n} --result "${t('<what came of it>')}"` })

/** `sessionIds`: the sessions there are, to tell whether the one that has the item is gone. */
export function itemFirstMessage(item: Item, sessionIds: { has: (id: string) => boolean }): string {
  const gone = item.owner !== 'person' && 'session' in item.owner && !sessionIds.has(item.owner.session)
  return itemMessage(item, startTakesItem(item, gone))
}

/** `takes`: whether the session will have the item. */
export function itemMessage(item: Pick<Item, 'n' | 'title' | 'goal'>, takes: boolean): string {
  return [item.title, item.goal, takes ? doneLine(item.n) : undefined].filter(Boolean).join('\n\n')
}

/** The same message once its session is not to be linked: without that last line, where it still stands. */
export function withoutItemDone(text: string, n: number): string {
  return text.replace(`\n\n${doneLine(n)}`, '')
}
