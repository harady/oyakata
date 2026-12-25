import type { ChatItem, ChatNotice, ChatUser, SessionStatus } from '@oyakata/core'

export function latestTurnPrompt(items: readonly ChatItem[]): ChatUser | ChatNotice | undefined {
  return items.findLast((item): item is ChatUser | ChatNotice => item.kind === 'user' || (item.kind === 'notice' && item.startsTurn === true))
}

/** On reconnect the conversation can load before the agent reports whether it is still working. */
export function promptAtRest(items: readonly ChatItem[], status: SessionStatus, previous?: string): string | undefined {
  return status === 'waiting' || status === 'quiet' || status === 'background' ? latestTurnPrompt(items)?.id : previous
}

/** A prompt already present at rest belongs to the previous turn. A chat opened mid-turn can use its recorded start. */
export function workingTurnStart(items: readonly ChatItem[], previousPromptId: string | undefined, shownAt: number): number {
  const prompt = latestTurnPrompt(items)
  if (!prompt || prompt.id === previousPromptId) return shownAt
  return prompt.at && prompt.at <= shownAt ? prompt.at : shownAt
}
