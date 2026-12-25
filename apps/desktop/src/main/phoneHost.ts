// What the phone's page is given and may ask for, put together from the app's parts, and its start.

import { app, powerMonitor } from 'electron'
import { exitedSessions, mobilePort, PHONE_ACT_MS, ptys, send, sendStatePatch, sessionFolders, statuses, hiddenWindow, phoneUnsentAt, ui, waitingForTrust } from './mainContext'
import { hostname } from 'node:os'
import { join } from 'node:path'
import { applyStatePatch, diffState, savedState, agentsFound, canHandOffNow, handOffOffers, handOffTargets, hasLaunchOptions, mobileLimit, type HandOffOffer, parseState, mobileSnapshot, mobileItemAsks, mobileItemsDone, mobileItemDone, mobileItemsEnded, itemOffered, isScratchFolder, doneGist, itemAsks, itemsDoneUnseen, botWorkShown, type Item, phoneMayMarkRead, projectFolder, quickCommandsFor, vendorCommand, mobileStartAccount, mobileStartFolder, mobileStartOptions, mobileStartOptionsElsewhere, isHere, parsePlace, toldPermission, phonePermissions, type AppState, type MobileStart, launchToStart, unattendedDefaults, repositoryPreference, cleanStartingPoint, PHONE_SAYS, PHONE_START_TASK_ID, type MobileSnapshot, type MobileStartOptions, type VendorId } from '@oyakata/core'
import type { TailscaleState } from '../shared/api'
import { actInWindow, ANSWER_START_MS, phoneAct, startScheduledRun } from './pageActs'
import { readOlderChat, readToolDetail, unwatchChat, watchChat } from './chatWatch'
import { answerApproval, pendingApprovals } from './approvals'
import { repositoryRoot, startingPoints, worktreeOf } from './worktrees'
import { checkAgent, defaultPermission, findCommands } from './agentCheck'
import { agentOn } from './ipc/machinesIpc'
import { forgetLimits, limitSeen } from './sessionLimits'
import { quietNow } from './quietSessions'
import { readUsage } from './usage'
import { agentEndedHere } from './sessionRuntime'
import { notifyItemAsk, replyRead, replyShown, sendPhoneLine, setUnread, turnEndedAt } from './attention'
import { shownLines } from './terminalRead'
import { allItems, answerKeptItem, itemAnswerSent, itemAnswerStarting, seeKeptItem } from './items'
import { itemActFromPhone, itemsMergedNow, ownerGone } from './ipc/itemsIpc'
import { listBots } from './bots'
import { agentInstalled } from './agentPresence'
import { farSessionFolder, type FarStop } from './farSessionFolder'
import { askedOfMachine } from './farSessionParts'
import { reconnecting } from './machineBack'
import { machineEnv, partsReady } from './machineReady'
import { initMobile, mobileChanged, mobileDevices, mobilePaired, mobilePushItem, mobileStatus, startMobile, unserveMobile } from './mobile'
import { askPlaces, knownPlace } from './realPlaces'
import { isDraftAgent } from './draftAgent'
import { isLocalPath } from './pathChecks'
import { initRelay, relayAfterSleep, relayPhonesChanged, relayStatus, setRelay } from './relay'
import { phoneActivity, phoneChanges, phoneComment } from './phoneChanges'
import { makePhonePull, phoneCanMakePull, phoneNewPull, phonePullWords } from './phoneNewPull'
import { phonePush, phonePushArrived, pushFromPhone } from './phonePush'
import { phoneCommit } from './phoneCommit'
import { phonePull, phonePullAct, phoneReview } from './phonePull'
import { tiedPullRequests } from './pullRequests'
import { changesElsewhere, fileElsewhere, folderElsewhere, isElsewhere } from './phoneElsewhere'
import { phoneHistory, phonePastDetails, phoneResume } from './phoneHistory'
import { phoneFile, phoneFolder } from './phoneFiles'
import { writeFoundTerminal, type RecentOutput } from './sessionHost'
import { chatsShownChanged, phoneChats } from './viewers'
import { appState, keepState, savedSettings, sessionById } from './appState'
import { lastAnswer } from './sessionRead'
import { codexSkills } from './codexAppServerSessions'
import { discoveredCommands } from './composerSources'
import { farAll, isFar } from './farFiles'
import { folderFiles } from './folderSearch'
import { acpCommands } from './acpSessions'
import { streamCommandsNow, streamStillAsks } from './claudeStreamSessions'

/** A test run's Tailscale, as OYAKATA_TEST_TAILSCALE gives it (JSON); none when it gives nothing. */
function testTailscaleState(): TailscaleState {
  try {
    const given = JSON.parse(process.env.OYAKATA_TEST_TAILSCALE ?? '') as TailscaleState
    if (given && typeof given === 'object' && typeof given.installed === 'boolean') return given
  } catch {
    // None given.
  }
  return { installed: false }
}

/** A session whose chat a phone can read, with its conversation; null for any other. */
function phoneChatOf(sessionId: string): { vendor: 'claude' | 'codex'; vendorSessionId: string } | null {
  const s = sessionById(sessionId)
  return s && (s.vendor === 'claude' || s.vendor === 'codex') && s.vendorSessionId ? { vendor: s.vendor, vendorSessionId: s.vendorSessionId } : null
}

/**
 * The computer's name, as a phone's page shows it. A check's screenshots can be seen by anyone (on
 * the GitHub runner) and would show the name of the computer they were taken on: a check gets one made up.
 */
const computerName = () => (hiddenWindow ? 'Test PC' : hostname())

/**
 * Whether each folder a phone may start in is in a Git repository (so it can offer a new worktree), found
 * once a folder, off the thread that builds what a phone is shown, and told to the phones when it is known.
 */
const gitFolders = new Map<string, boolean>()

const gitFolderChecks = new Set<string>()

function markGitFolders(folders: { path: string; git?: true }[]): void {
  for (const folder of folders) {
    const known = gitFolders.get(folder.path)
    if (known) folder.git = true
    else if (known === undefined && !gitFolderChecks.has(folder.path)) {
      gitFolderChecks.add(folder.path)
      void repositoryRoot(folder.path)
        .then((root) => gitFolders.set(folder.path, root !== null))
        .catch(() => gitFolders.set(folder.path, false))
        .finally(() => {
          gitFolderChecks.delete(folder.path)
          if (gitFolders.get(folder.path)) mobileChanged()
        })
    }
  }
}

/** What a phone may choose for a new session, read as the computer's own New session page reads it, with what applies when nothing is chosen. */
async function phoneStartOptions(asked: string, folder: string, accountAsked?: string): Promise<MobileStartOptions | null> {
  const state = parseState(appState())
  const vendor = asked as VendorId
  const cwd = state ? mobileStartFolder(state, { vendor, folder, prompt: '' }) : null
  const account = state && mobileStartAccount(state, vendor, accountAsked)
  if (!state || !cwd || account === null) return null
  const { settings } = state
  if (!isHere(cwd)) return mobileStartOptionsElsewhere(settings, vendor, toldPermission(vendor, launchToStart(settings, vendor, unattendedDefaults(settings, vendor, cwd), await defaultPermission(vendor, cwd))))
  const [agent, own, worktree, branches] = await Promise.all([
    checkAgent(vendor, vendorCommand(settings, vendor), false, cwd, false, account?.folder),
    defaultPermission(vendor, cwd, account?.folder),
    worktreeOf(cwd),
    startingPoints(cwd, (root) => repositoryPreference(settings, root, process.platform)?.base),
  ])
  const project = projectFolder({ cwd, worktree: worktree ?? undefined })
  const starts = launchToStart(settings, vendor, unattendedDefaults(settings, vendor, project), own)
  return {
    ...mobileStartOptions(settings, vendor, agent, starts),
    // Not one whose name a start would refuse (see cleanStartingPoint).
    ...(branches ? { branches: { standard: branches.default, list: branches.branches.filter((b) => cleanStartingPoint(b)) } } : {}),
    ...(agent.renewing ? { renewing: true as const } : {}),
  }
}

/** Said on the phone, in its language, with the machine's name: it says which one to turn on or connect to. */
const STOPPED_THERE: Record<FarStop, string> = {
  unknown: 'That agent or folder is not available.',
  connect: 'Connect to {machine} from the New session page of Oyakata on your computer first. Nothing was started.',
  apart: 'Could not connect to {machine}. Nothing was started.',
  trust: 'That agent or folder is not available.',
  folder: 'That folder could not be opened on {machine}. Nothing was started.',
  agent: 'That agent was not found on {machine}. Nothing was started.',
}

/** Reaches the machine of `cwd` for a start a phone asks for: why nothing can start there, or which machine it was (see SpawnRequest.replacedSeen). It does not wait for one out of reach. */
async function lookedThere(state: AppState, cwd: string, start: MobileStart): Promise<string | { replacedSeen?: number }> {
  // None of these is offered there (see mobileStartOptionsElsewhere).
  if (start.worktree || start.launch?.model || start.launch?.effort) return 'That is not available for a folder on another computer.'
  const found = await farSessionFolder(cwd, start.vendor, state, askedOfMachine)
  if ('error' in found) return STOPPED_THERE[found.why]
  return { replacedSeen: found.replacedSeen }
}

/**
 * The agents that can take over a session's chat, found where it works, with the usage the bar has read:
 * no agent is asked for it. As the computer's own list has them (see LimitHandOff).
 */
async function phoneHandOffs(sessionId: string): Promise<HandOffOffer[]> {
  const session = sessionById(sessionId)
  if (!session || session.archived || !canHandOffNow(session)) return []
  const state = parseState(appState())
  if (!state) return []
  const settings = state.settings
  const vendors = handOffTargets(session.vendor).map((v) => v.id)
  const here = isHere(session.cwd)
  let there: VendorId[] = []
  if (here) {
    const asked = vendors.map((v) => [v, vendorCommand(settings, v)] as const)
    there = agentsFound(asked, await findCommands(asked.map(([, command]) => command)).catch(() => []))
  } else {
    const machine = parsePlace(session.cwd)?.machine
    // One not connected to is not reached for this.
    if (!machine || !partsReady(machine)) return []
    for (const vendor of vendors) {
      if (hasLaunchOptions(vendor) && ['ready', 'needs-sign-in'].includes(await agentOn(machine, vendor, false))) there.push(vendor)
    }
  }
  const usage = here && there.length ? await readUsage({}, false, () => false, false).catch(() => []) : []
  return handOffOffers(there, usage, parseState(appState()) ?? state, session, Date.now())
}

/** What a phone is shown: the sessions as the state has them, with their status here. */
function phoneSnapshot(): MobileSnapshot {
  const state = parseState(appState())
  if (!state) return { sessions: [], language: ui.language, start: { folders: [], agents: [] }, ...PHONE_SAYS }
  // With no window open since the start, nobody else has asked for them.
  askPlaces(state.sessions.filter((s) => !s.draft).map(projectFolder).filter(isLocalPath), mobileChanged)
  const shown = mobileSnapshot(state, (id) => statuses.get(id)?.status ?? (exitedSessions.has(id) ? 'exited' : 'not-started'), ui.language, (id) => waitingForTrust.has(id), { of: knownPlace, platform: process.platform }, (id) => statuses.get(id)?.end)
  markGitFolders(shown.start.folders)
  // A bot's work conversation is listed only while it asks the person's permission: then it is their turn, and its note opens it.
  const botWork = new Set(listBots().flatMap((b) => (b.workSessionId ? [b.workSessionId] : [])))
  shown.sessions = shown.sessions.filter((s) => !botWork.has(s.id) || botWorkShown(s.status))
  const listed = new Map(state.sessions.filter((s) => !s.draft && !s.archived).map((s) => [s.id, s]))
  forgetLimits((id) => listed.has(id))
  for (const s of shown.sessions) {
    const quiet = s.status === 'working' ? quietNow().get(s.id) : undefined
    if (quiet !== undefined) s.quiet = quiet
    if (phoneUnsentAt.has(s.id)) s.unsentAt = phoneUnsentAt.get(s.id)
    const limit = mobileLimit(listed.get(s.id)!, limitSeen(s.id), (id) => listed.has(id))
    if (limit) s.limit = limit
    if (reconnecting(s.id)) s.reconnecting = true
  }
  const asks = mobileItemAsks(allItems(), (id) => state.sessions.find((s) => s.id === id)?.title)
  const { done, rest } = mobileItemsDone(allItems())
  // The folder of the session last linked to it, as the New session page is opened with, when a phone may start in it.
  const ofBots = new Set(listBots().flatMap((b) => [b.homeSessionId, b.workSessionId]))
  const offered = new Set([...shown.start.folders, ...(shown.start.elsewhere ?? [])].map((f) => f.path))
  const ended = mobileItemsEnded(allItems(), (item) => ownerGone(item.n), (item) => {
    const last = item.links.sessions.flatMap((id) => state.sessions.find((s) => s.id === id) ?? []).filter((s) => s.cwd && !isScratchFolder(s.cwd) && !ofBots.has(s.id)).at(-1)
    return last && [last.worktree?.root, last.cwd].find((f): f is string => !!f && offered.has(f))
  })
  const merged = itemsMergedNow()
  return { ...shown, computer: { name: computerName(), version: app.getVersion() }, ...(asks.length ? { asks } : {}), ...(done.length ? { done } : {}), ...(rest.length ? { doneRest: rest } : {}), ...(ended.length ? { ended } : {}), ...(merged.length ? { merged } : {}) }
}

/** The items a session a phone asked for is being started from: asked for twice, only the first is. */
const startingItems = new Set<number>()

/** The items' questions, and the items done for the person, the phones were told of, so each new one is told once (see mobilePushItem). */
const pushedAsks = new Set<string>()

const doneKey = (item: Item) => `done ${item.n} ${item.closedAt}`

export function itemsChangedForPhones(items: readonly Item[]): void {
  mobileChanged()
  const now = new Set<string>()
  for (const { n, title, ask } of itemAsks(items)) {
    const key = `${n} ${ask.at}`
    now.add(key)
    if (!pushedAsks.has(key)) {
      mobilePushItem({ n, title, body: ask.question })
      notifyItemAsk({ n, title, question: ask.question, askedBy: ask.by })
    }
  }
  for (const item of itemsDoneUnseen(items)) {
    const key = doneKey(item)
    now.add(key)
    const ja = ui.language === 'ja'
    if (!pushedAsks.has(key)) mobilePushItem({ n: item.n, title: ja ? `完了：${item.title}` : `Done: ${item.title}`, body: item.result ? doneGist(item.result).text : ja ? '完了しました' : 'It is done.' })
  }
  pushedAsks.clear()
  for (const key of now) pushedAsks.add(key)
}

/** The items' questions and the items done before the app started are not told again. */
export function noteItemsToldBefore(): void {
  for (const { n, ask } of itemAsks(allItems())) pushedAsks.add(`${n} ${ask.at}`)
  for (const item of itemsDoneUnseen(allItems())) pushedAsks.add(doneKey(item))
}

/** The folder a phone may push from: of a session of this computer that has started and is not put away. */
function pushedFrom(sessionId: string): string | undefined {
  const session = sessionById(sessionId)
  return session && !session.archived && !session.draft && !isElsewhere(session) ? session.cwd : undefined
}

/** Changes the state as it is now, and tells the windows. */
function changeState(change: (state: AppState) => AppState): void {
  const raw = appState()
  const state = parseState(raw, { drafts: true })
  const patch = state && diffState(savedState(state), savedState(change(state)))
  if (!patch) return
  keepState(applyStatePatch(raw, patch))
  sendStatePatch(patch)
}

/** Starts the phone's page, and the way in through a relay, where they are on. */
export function startPhone({ phoneTerminal, recentOutput }: {
  /** Whether a session is one whose terminal screen a phone may see, and type a line in. */
  phoneTerminal: (id: string) => boolean | null | undefined
  recentOutput: (id: string) => Promise<RecentOutput | null>
}): void {
  initMobile({
    userData: app.getPath('userData'),
    pageDir: join(__dirname, '../renderer'),
    onDevices: () => {
      relayPhonesChanged()
      send('mobile:devices-changed')
    },
    snapshot: phoneSnapshot,
    hooks: {
      watchChat: (key, sessionId, from, fromEnd, sendEntries) => {
        const s = phoneChatOf(sessionId)
        return !!s && watchChat(key, s.vendor, s.vendorSessionId, sendEntries, from, () => sessionFolders.get(sessionId), undefined, fromEnd && 'light')
      },
      olderChat: async (sessionId, conversation, before) => {
        const s = phoneChatOf(sessionId)
        return s?.vendorSessionId === conversation ? await readOlderChat(s.vendor, conversation, before, true) : { entries: [], from: 0 }
      },
      chatDetail: async (sessionId, conversation, toolIds) => {
        const s = phoneChatOf(sessionId)
        return s?.vendorSessionId === conversation ? await readToolDetail(s.vendor, conversation, toolIds) : []
      },
      unwatchChat: (key) => unwatchChat(key),
      // A message to a session that is not running (ended, or not started since the app opened) starts it.
      act: async (sessionId, act, stillPaired) => {
        if (act.kind === 'limit-wait' || act.kind === 'hand-off') {
          const limit = limitSeen(sessionId) ?? sessionById(sessionId)?.limitWait
          if (!limit || (act.kind === 'limit-wait' && act.on && !limit.resetsAt)) return false
          // Only one the phone is offered, with the account it was shown, looked at again now: it may have reached its limit since.
          if (act.kind === 'hand-off' && !(await phoneHandOffs(sessionId)).some((o) => o.vendor === act.vendor && !o.full && o.account?.mark === act.account)) return false
          return actInWindow(sessionId, { ...act, limit }, PHONE_ACT_MS, undefined, stillPaired)
        }
        const status = statuses.get(sessionId)?.status ?? 'not-started'
        if (act.kind !== 'message') return actInWindow(sessionId, act, PHONE_ACT_MS, undefined, stillPaired)
        const { read, ...message } = act
        // Looked at before it goes: an answer that came since the phone showed one is news.
        const shown = read !== undefined && phoneMayMarkRead(phoneSnapshot().sessions, sessionId, read) ? replyShown(sessionId) : null
        const sent = await actInWindow(sessionId, status === 'not-started' || status === 'exited' ? { ...message, start: true } : message, PHONE_ACT_MS, undefined, stillPaired)
        if (shown !== null && sent === true) replyRead(sessionId, shown)
        return sent
      },
      asksPerson: (sessionId) => statuses.get(sessionId)?.status === 'needs-approval' || waitingForTrust.has(sessionId),
      itemSeen: (n, at) => seeKeptItem(n, at),
      itemDone: (n, at) => mobileItemDone(allItems(), n, at),
      itemAct: itemActFromPhone,
      markRead: (sessionId, since) => {
        if (!phoneMayMarkRead(phoneSnapshot().sessions, sessionId, since)) return false
        setUnread(sessionId, false)
        return true
      },
      agentMissing: async (vendor) => (await agentInstalled(vendor, vendorCommand(savedSettings(), vendor))) === false,
      handOffOffers: phoneHandOffs,
      // As a scheduled run starts: a window's page makes the session with the new-session defaults (see useScheduledStarts).
      startOptions: phoneStartOptions,
      startSession: async (start, stillPaired) => {
        let state = parseState(appState())
        const cwd = state ? mobileStartFolder(state, start) : null
        let replacedSeen: number | undefined
        if (state && cwd && !isHere(cwd)) {
          const there = await lookedThere(state, cwd, start)
          // Its folder may be trusted no longer: another machine answered, or the person took it back meanwhile. Said before what else stops it.
          state = parseState(appState())
          if (!state || mobileStartFolder(state, start) !== cwd) return { ok: false, error: 'That folder is not trusted any more. Open it on your computer first. Nothing was started.' }
          if (typeof there === 'string') return { ok: false, error: there, machine: parsePlace(cwd)!.machine!.name }
          replacedSeen = there.replacedSeen
        }
        if (!cwd) return { ok: false, error: 'That agent or folder is not available.' }
        // Only a mode the phone was offered, looked at again now: the settings may have forbidden it since.
        const permission = start.launch?.permission
        if (permission && !phonePermissions(state?.settings, start.vendor).some((p) => p.id === permission)) return { ok: false, error: 'That permission mode is not available.' }
        const account = state && mobileStartAccount(state, start.vendor, start.account)
        if (account === null) return { ok: false, error: 'That account is not available any more. Choose another. Nothing was started.' }
        // The phone was removed while its folder there was got ready: nothing is started (and it is told nothing).
        if (!stillPaired()) return { ok: false, error: 'This phone is not paired any more.' }
        const { item } = start
        const run = () => startScheduledRun({ id: PHONE_START_TASK_ID, name: '', enabled: true, schedule: { kind: 'manual' }, vendor: start.vendor, cwd, prompt: start.prompt, createdAt: Date.now(), ...(start.launch ? { launch: start.launch } : {}), ...(account ? { account } : {}), ...(start.worktree ? { worktree: true } : {}), ...(start.from ? { worktreeFrom: start.from } : {}) }, { item, replacedSeen })
        if (item === undefined) return run()
        // Answered on the computer or another phone since the page was opened: nothing starts a second time.
        const offered = itemOffered(allItems(), item)
        if (!offered || offered.full || startingItems.has(item)) return { ok: false, error: 'This item was started or left for later meanwhile. Nothing was started.' }
        startingItems.add(item)
        return run().finally(() => startingItems.delete(item))
      },
      history: (asked) => phoneHistory(asked, () => parseState(appState())),
      pastDetails: async (vendor, id) => {
        const state = parseState(appState())
        return state && phonePastDetails(state, vendor, id)
      },
      resumePast: (vendor, id, stillPaired) => phoneResume(vendor, id, {
        state: () => parseState(appState()),
        listed: (sessionId) => phoneSnapshot().sessions.some((s) => s.id === sessionId),
        there: async (state, cwd, agent) => {
          const found = await farSessionFolder(cwd, agent, state, askedOfMachine)
          if (!('error' in found)) return null
          return found.why === 'trust' ? 'Its folder on {machine} is not trusted yet. Resume this conversation on your computer first.' : STOPPED_THERE[found.why === 'unknown' ? 'connect' : found.why]
        },
        change: changeState,
        stillPaired,
      }),
      pendingApprovals: () => pendingApprovals(),
      lastAnswer: async (sessionId) => {
        const session = sessionById(sessionId)
        return (session && (await lastAnswer(session, statuses.get(sessionId)?.status === 'needs-approval' ? undefined : turnEndedAt(sessionId)))) ?? ''
      },
      terminalScreen: async (id) => {
        if (!phoneTerminal(id)) return null
        const recent = await recentOutput(id)
        if (!recent) return null
        // Draw overprinted lines and hide session keys before sending any text, as terminal read does.
        const { lines, more } = await shownLines(recent, 120)
        return (more ? '…\n' : '') + lines.join('\n')
      },
      sendTerminalLine: (id, text) => {
        // The agent may have exited into a shell since the last screen. Never send its reply there.
        if (!phoneTerminal(id) || agentEndedHere(id)) return false
        // One write to the current terminal, with no chat queuing, start or Enter retry.
        return sendPhoneLine(id, text, ptys.get(id), writeFoundTerminal)
      },
      composerList: async (sessionId, kind) => {
        const session = sessionById(sessionId)
        if (!session) return []
        if (kind === 'files') return isFar(session.cwd) ? farAll(session.cwd) : folderFiles(session.cwd)
        if (kind === 'quick-commands') {
          const folder = projectFolder(session)
          if (session.draft || session.archived || !folder) return []
          return quickCommandsFor(savedSettings(), folder, process.platform).map(([, { name, command }]) => ({ name, command }))
        }
        const onDisk = discoveredCommands(session.vendor, session.cwd, session.account?.folder, codexSkills(sessionId))
        return [...await streamCommandsNow(sessionId, onDisk), ...acpCommands(sessionId), ...onDisk]
      },
      changes: (sessionId, file, phone, anew) => {
        const session = sessionById(sessionId)
        if (isElsewhere(session)) return changesElsewhere(() => sessionById(sessionId), phone, file)
        return phoneChanges(session?.cwd, file, session?.worktree, (branch) => phoneCanMakePull(session?.cwd, session?.worktree, branch), anew ? tiedPullRequests(parseState(appState())?.sessions ?? []) : undefined)
      },
      prActivity: (sessionId) => {
        const session = sessionById(sessionId)
        return phoneActivity(session?.cwd, session?.worktree)
      },
      prComment: async (sessionId, asked) => {
        const session = sessionById(sessionId)
        return session && !session.archived && !session.draft ? phoneComment(session.cwd, session.worktree, asked) : { ok: false, error: 'There is no such pull request.' }
      },
      pull: async (sessionId, number) => {
        const session = sessionById(sessionId)
        return session && !session.archived && !session.draft ? phonePull(session.cwd, session.worktree, number) : { error: 'There is no such pull request.' }
      },
      pullAct: async (sessionId, asked) => {
        const session = sessionById(sessionId)
        return session && !session.archived && !session.draft ? phonePullAct(session.cwd, session.worktree, asked) : { ok: false, why: 'refused', error: 'There is no such pull request.' }
      },
      pullReview: async (sessionId, asked) => {
        const session = sessionById(sessionId)
        return session && !session.archived && !session.draft ? phoneReview(session.cwd, session.worktree, asked) : { ok: false, error: 'There is no such pull request.' }
      },
      commit: async (sessionId, message, stamp) => {
        const session = sessionById(sessionId)
        if (isElsewhere(session)) return { ok: false, why: 'git', error: 'What a session on another machine changed is committed on the computer.' }
        return session && !session.archived && !session.draft ? phoneCommit(session.cwd, stamp, message) : { ok: false, why: 'none' }
      },
      push: async (sessionId) => phonePush(pushedFrom(sessionId)),
      pushCommits: async (sessionId, stamp) => pushFromPhone(pushedFrom(sessionId), stamp),
      pushArrived: async (sessionId, stamp) => phonePushArrived(pushedFrom(sessionId), stamp),
      newPull: async (sessionId) => phoneNewPull(pushedFrom(sessionId), sessionById(sessionId)?.worktree, isDraftAgent(sessionById(sessionId)?.vendor)),
      makePull: async (sessionId, asked) => makePhonePull(pushedFrom(sessionId), sessionById(sessionId)?.worktree, asked),
      pullWords: async (sessionId, stamp) => phonePullWords(pushedFrom(sessionId), sessionId, stamp),
      readFolder: async (sessionId, path, phone) => {
        const session = sessionById(sessionId)
        if (isElsewhere(session)) return folderElsewhere(() => sessionById(sessionId), phone, path)
        return session && !session.archived ? phoneFolder(session.cwd, path) : null
      },
      readFile: async (sessionId, path, phone) => {
        const session = sessionById(sessionId)
        if (isElsewhere(session)) return fileElsewhere(() => sessionById(sessionId), phone, path)
        return session && !session.archived ? phoneFile(session.cwd, path) : { kind: 'none', why: 'missing' }
      },
      answerItem: async (n, answer, askedAt) => {
        const kept = answerKeptItem(n, answer, askedAt)
        if (!kept.ok) return kept
        const status = statuses.get(kept.sessionId)?.status ?? 'not-started'
        const there = !!sessionById(kept.sessionId)
        // Not running, it is started, and the answer sent once its agent is ready; running, its chat
        // may still be opening its conversation. What is told (here and in the item's log) is whether
        // it went then, not that it was taken to send.
        const starts = there && (status === 'not-started' || status === 'exited')
        if (starts) itemAnswerStarting(n)
        const act = { kind: 'message' as const, text: kept.message, ...(starts ? { start: true as const } : {}), untilSent: true as const }
        const sent = there && (await actInWindow(kept.sessionId, act, ANSWER_START_MS).catch(() => false)) === true
        itemAnswerSent(n, sent)
        return { ok: true, sent }
      },
      answerApproval: (id, answer) => {
        const asked = pendingApprovals().find((r) => r.id === id)
        const ok = answerApproval(id, answer)
        // Answered from the phone: the session's status takes it, as from the app's chat.
        if (ok && asked && !pendingApprovals().some((r) => r.sessionId === asked.sessionId)) {
          ptys.get(asked.sessionId)?.approvalAnswered()
          streamStillAsks(asked.sessionId)
        }
        return ok
      },
      chatsShown: (deviceId, ids) => {
        if (ids.length) phoneChats.set(deviceId, ids)
        else phoneChats.delete(deviceId)
        chatsShownChanged()
      },
    },
    // A test run never asks the real Tailscale, nor changes it: it has the one it is given (or none).
    ...(hiddenWindow ? { testTailscale: testTailscaleState() } : {}),
  })
  // The phone's way in through a relay, where one is set up (see relay.ts): while the page is open.
  initRelay({
    userData: app.getPath('userData'),
    mobilePort: () => (mobileStatus().open ? mobileStatus().port : 0),
    isPaired: mobilePaired,
    onChange: () => send('relay:status', relayStatus()),
  })
  powerMonitor.on('resume', relayAfterSleep)
  if (savedSettings().mobile) {
    void startMobile(mobilePort()).then((status) => {
      if (status.open && savedSettings().mobileRelay === true) setRelay(true)
    })
  } else if (mobileDevices().length) {
    // The page stays closed: a serve left from before is undone.
    void unserveMobile(mobilePort())
  }
}
