// The part of the bridge (see ../api.ts) that is about bots, items and scheduled tasks.

import type { Bot, BotChange, BotDraft, BotLookAround, BotStop, Item, ItemMergedFound, ScheduledRun, ScheduledTask, ScheduleHereAsk } from '@oyakata/core'

export interface BotMemoryHistory {
  current: string
  versions: { at: number; text: string }[]
}

/** What a bot's row says of its waking by itself (see main/botWakes.ts). */
export interface BotWakeInfo {
  stop: BotStop | null
  /** Why its last wake failed, when that paused it; when that was, and whether the person kept it paused in Your turn since. */
  failed?: string
  failedAt?: number
  failedSeen?: boolean
  /** It was paused as its agent's usage limit stopped the same work twice, not for failed wakes. */
  failedAtLimit?: boolean
  /** What it was given is in its work conversation now, or its agent's usage limit stopped that last: it is woken for it by itself. A turn of the person's there goes on as any chat's does. */
  goesOnAtLimit?: boolean
  /** Why its looks failed in a row, when that stopped it looking around; when that was, and whether the person has seen that in Your turn. */
  lookFailed?: string
  lookFailedAt?: number
  lookFailedSeen?: boolean
  /** What it looked at, hours and all, when it stopped: the settings open with these when it is turned on again. */
  lookWas?: BotLookAround
  /** When it looks around next (the start of that hour), when it does and is not due now. */
  nextLookAt?: number
  /** How much is kept for it. */
  kept: number
  /** Its wakes today, and how many it has. */
  wakes: number
  allowed: number
}

/** A bot's wake: the text given to its work conversation (made first when new, the last one then put away). */
export interface BotWorkStart {
  botId: string
  sessionId: string
  isNew: boolean
  previous?: string
  text: string
}

/** What the window can ask for and is told of bots, items and scheduled tasks. */
export interface BotsApi {
  /**
   * Scheduled tasks' runs this window is to start (see startScheduledRun in the main process), and
   * bots' wakes (what came in, for their work conversations: see startBotWork), taken once.
   */
  scheduledStarts(): Promise<({ n: number; task: ScheduledTask; item?: number; replacedSeen?: number } | { n: number; bot: BotWorkStart })[]>
  /**
   * One of them started (or why not); for a bot's wake, whether what it was given went, or that the
   * work conversation to be replaced is in use, so nothing was changed (`inUse`).
   */
  scheduledStarted(n: number, result: { ok: true; sessionId: string; sent?: boolean } | { ok: false; error: string; inUse?: true }): void
  /** Whether a bot's work conversation is not to be replaced now: it is shown, or a message is on its way into it. */
  botWorkInUse(sessionId: string): Promise<boolean>
  onScheduledWaiting(listener: () => void): () => void
  /** One of them the main process stopped waiting for: it is not to be done now. */
  onScheduledExpired(listener: (n: number) => void): () => void
  /** The cards agents opened to have their chat go on at set times (see main/scheduleHere.ts). */
  scheduleHereAsks(): Promise<ScheduleHereAsk[]>
  /** Null once it is done; else what keeps the task from being made: its name is taken, or it could not be saved. */
  answerScheduleHere(id: string, yes: boolean): Promise<string | null>
  onScheduleHereChanged(listener: () => void): () => void
  /** The scheduled tasks and their latest runs; `apart`: those with a run that waits for its machine to be reached, and when it was due. */
  scheduledTasks(): Promise<{ tasks: ScheduledTask[]; runs: Record<string, ScheduledRun[]>; apart: Record<string, number> }>
  /** The items (see main/items.ts), and each change to them. */
  items(): Promise<Item[]>
  onItemsChanged(listener: (items: Item[]) => void): () => void
  /** The person's answer to an item's question: kept on it, then for the window to give to `sessionId` as `message`. */
  /** `askedAt`: the time of the question answered, so an answer meant for an earlier one is not taken. */
  answerItem(n: number, answer: { choice: number } | { text: string }, askedAt: number): Promise<{ ok: true; sessionId: string; message: string } | { ok: false; error: string }>
  /** Whether the answer reached the session that asked (said in the item's log). */
  itemAnswerSent(n: number, sent: boolean): void
  /** The person has seen that item n, done for them, is done: its ending done at `closedAt`. */
  itemSeen(n: number, closedAt: number): void
  /** Takes up a bot's suggestion: its bot is given it. */
  takeItem(n: number): Promise<{ ok: true } | { ok: false; error: string }>
  /** The items this window finds asked whether their merged pull requests make them done, for the phones to ask too. */
  itemsMergedFound(found: ItemMergedFound[]): void
  /** Moves an item to a bot (its ID) or to the person ('person'). While its owner is at work it is not moved unless `anyway`: `busy` names them. */
  assignItem(n: number, to: string, anyway?: boolean): Promise<{ ok: true } | { ok: false; error: string; busy?: string }>
  /** Adds an item of the person's own; `after`: the item it comes after, or null. Its number. */
  addItem(title: string, goal: string, after: number | null): Promise<{ ok: true; n: number } | { ok: false; error: string }>
  /** A field left out stays as it is now. An empty goal clears it. */
  editItem(n: number, title?: string, goal?: string): Promise<{ ok: true } | { ok: false; error: string }>
  /** Which item it comes after, or none (null). */
  setItemAfter(n: number, after: number | null): Promise<{ ok: true } | { ok: false; error: string }>
  /** Its turn came, and the person leaves it for later. */
  leaveItemForLater(n: number): Promise<{ ok: true } | { ok: false; error: string }>
  /** The pull requests merged for it (their addresses) do not make it done. */
  itemNotDoneBy(n: number, urls: string[]): Promise<{ ok: true } | { ok: false; error: string }>
  /** The person marks it done. While a session it links to is at work it is not, unless `anyway` (`busy`). */
  finishItem(n: number, anyway?: boolean): Promise<{ ok: true } | { ok: false; error: string; busy?: true }>
  /** The person cancels it, with the same `busy` first; those that came after it take its place. */
  cancelItem(n: number, anyway?: boolean): Promise<{ ok: true } | { ok: false; error: string; busy?: true }>
  /** The person opens a closed one again. */
  reopenItem(n: number): Promise<{ ok: true } | { ok: false; error: string }>
  /** Links a session the person starts from an item to it; the item is that session's to move when nobody else has it. */
  linkItemSession(n: number, sessionId: string): Promise<{ ok: true } | { ok: false; error: string }>
  /** Dismisses a bot's suggestion. */
  dismissItem(n: number): Promise<{ ok: true } | { ok: false; error: string }>
  /** The folder the person is asked to trust before a task is saved, if any. */
  scheduledTaskTrust(task: ScheduledTask): Promise<string | null>
  /** Adds a task or replaces the one with its ID; null when it is not a valid task. */
  /** `editing`: the form of a task that exists is being saved, so whether it is paused stays as it is. */
  saveScheduledTask(task: ScheduledTask, editing?: boolean): Promise<ScheduledTask | null>
  removeScheduledTask(id: string): Promise<boolean>
  /** Runs a task now, apart from its schedule. */
  runScheduledTaskNow(id: string): Promise<ScheduledRun | null>
  onScheduledChanged(listener: () => void): () => void
  /** The scheduled tasks' prompts that wait for the session they go on in; `draft`: for words not sent yet in its input box. */
  waitingTaskPrompts(): Promise<{ sessionId: string; taskId: string; name: string; draft: boolean }[]>
  /** Takes a waiting one back; false when it went in meanwhile. */
  cancelWaitingTaskPrompt(taskId: string): Promise<boolean>
  onWaitingTaskPromptsChanged(listener: () => void): () => void
  /** The bots made (see bots.ts in the main process). */
  bots(): Promise<Bot[]>
  hasBotMemoryHistory(id: string): Promise<boolean>
  botMemoryHistory(id: string): Promise<BotMemoryHistory | null>
  restoreBotMemory(id: string, at: number, preview: string, current: string): Promise<boolean>
  /** Makes a bot and its folder. Its workbench and first conversation are then the page's to add, with the ids given. */
  createBot(draft: BotDraft): Promise<{ ok: true; bot: Bot } | { ok: false; error: string }>
  updateBot(id: string, change: BotChange): Promise<{ ok: true; bot: Bot } | { ok: false; error: string }>
  /** Gives a bot a new conversation with the person (its id as homeSessionId), for the page to start. */
  newBotConversation(id: string): Promise<{ ok: true; bot: Bot } | { ok: false; error: string }>
  /** Removes a bot's record. Its folder is left, and its path given back. */
  removeBot(id: string): Promise<{ ok: true; folder: string } | { ok: false; error: string }>
  onBotsChanged(listener: () => void): () => void
  /** What each bot's row says of its waking by itself, by bot id (told of changes with onBotsChanged). */
  botWakes(): Promise<Record<string, BotWakeInfo>>
  /** "Allow 10 more today". */
  allowMoreWakes(botId: string): Promise<void>
  /** "Keep paused" in Your turn, for the pause its failed wakes made at `at`. */
  botFailureSeen(botId: string, at: number): void
  /** "Mark as read" in Your turn, for the stop its failed looks made at `at`. */
  lookFailureSeen(botId: string, at: number): void
  /** "Resume" in Your turn, for the pause its failed wakes made at `at`: false when that is no longer the pause there. */
  botFailureResume(botId: string, at: number): Promise<boolean>
}
