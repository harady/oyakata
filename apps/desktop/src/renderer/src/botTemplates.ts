// Ready-made bots the dialog that makes one can start from, for a person who does not know yet what
// to give one to do. Each asks only for what a bot can do today. `focus` is what it looks at, for
// those whose work shows in the files of their folders: looking around can only read those.

import { t } from './i18n'

export interface BotTemplate {
  id: string
  name: string
  role: string
  focus?: string
}

export function botTemplates(): BotTemplate[] {
  return [
    {
      id: 'loose-ends',
      name: t('Loose ends'),
      role: t('Find what was started and left unfinished in my folders. Tell me which are worth finishing, and start a session for one when I say so.'),
      focus: t('TODO and FIXME notes, half-written code, and plans in notes that were never carried out.'),
    },
    {
      id: 'docs',
      name: t('Docs keeper'),
      role: t('Keep the documentation true. Compare the README and the docs with the code, and suggest fixes where they no longer match.'),
      focus: t('Docs that describe behavior, commands or files the code no longer has.'),
    },
    {
      id: 'reviewer',
      name: t('Code reviewer'),
      role: t('Read the code in my folders and point out likely bugs and missing tests. Change nothing unless I ask.'),
      focus: t('Likely bugs, errors nothing handles, and code with no test.'),
    },
    {
      id: 'front-desk',
      name: t('Front desk'),
      role: t('Take my requests. Start a session for each piece of work, follow it, and tell me the result in a few lines.'),
    },
    {
      id: 'session-watch',
      name: t('Session watcher'),
      role: t('When I ask, look over the other sessions and tell me which are waiting for me, which are stuck, and which are working on the same thing.'),
    },
  ]
}
