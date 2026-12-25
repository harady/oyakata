// What the app may ask of the agents' past conversations on another machine, whatever folder they were
// had in: a list of them, as here from the start and the end of each record (historyRecords.ts). What
// was said in one stays there: only its name, its folder and its times are sent.

import type { PastConversation } from '@oyakata/core'
import { claudeOpenElsewhere } from '../claudeOpenElsewhere'
import { pastList } from '../historyRecords'

export type PastThere = Pick<PastConversation, 'vendor' | 'id' | 'cwd' | 'branch' | 'title' | 'createdAt' | 'updatedAt' | 'scheduledTask' | 'parent'>

export const historyCalls = {
  'history:list': async (limit: unknown, fresh: unknown): Promise<PastThere[]> =>
    (await pastList(limit, fresh)).conversations.map(({ vendor, id, cwd, branch, title, createdAt, updatedAt, scheduledTask, parent }) => ({ vendor, id, cwd, branch, title, createdAt, updatedAt, scheduledTask, parent })),
  /** Whether a program there has it open. */
  'history:open-elsewhere': async (id: unknown): Promise<boolean> => typeof id === 'string' && claudeOpenElsewhere(id),
}
