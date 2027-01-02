// The page Oyakata serves to a phone (see src/main/mobile.ts): the sessions, as they are in the
// app, and a session's chat, to read, answer and approve in, as on the computer. Opened once with
// a pairing code (`#pair=…` in the address, from the QR code in Settings → Phone), it keeps the
// token it gets for it and sends it with every request; it never uses cookies.

import { itemMessage, withoutItemDone } from '../itemFirstMessage'
import { endedKey, mergedKey, PhoneEndedRow, PhoneMergedRow, PhoneNext } from './phoneItems'
import { answerPhoneItem, archivePhoneSession, installPhoneBridge, markItemSeen, readItemDone, markTurnRead, phoneFetch, phoneHas, phoneLink, readFromComputer, readLines, RETRY_FIRST_MS, RETRY_MOST_MS, sendPhoneMessage, sendTerminalLine, setPhoneFeatures, setPhoneRelay, setPhoneStatuses, setPhoneToken, forgetPhoneMessages, giveBackLeftWaiting, setPhoneConnected, setPhoneSeenAt, settlePhoneMessages, startPhoneSession, takeApprovalEvent, waitingMessages, watchPhoneLink } from './bridge'
import { pause, tryNow } from './linkWatch'
import { tellComputerList } from './pageList'
import { forgetRelay, keepRelay, RelayLink, relayInviteFromPage, RelayUnreached, type LinkFailure, type RelayWay } from './relayLink'
import { closeNotes, inAppTab, onNoteTapped, refreshPush, showTurnBadge, tidyItemNotes, tidyNotes, turnPushOff } from './pagePush'
import { PhoneSettings, PushOffer } from './phoneSettings'
import { ownPhoneName, tellPhoneName } from './phoneName'
import { KeptPlace, type Place } from './phonePlace'
import { StrictMode, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react'
import { createRoot } from 'react-dom/client'
import { isMobileTerminalLine, itemQuestionExcerpt, ITEM_DONE_SHOWN, mobileItemsOnlyEnded, NO_PROJECT_KEY, otherComputerTitle, PHONE_FEATURES, phoneMismatch, phoneProjectGroups, phoneStatus, phoneTurns, shownStatus, STATUS_SHORT_LABEL, type MobileItemAsk, type MobileItemDone, type MobileItemEnded, type MobileItemMerged, type MobileItemNext, type MobileSession, type MobileSnapshot, type MobileStartChoices, type PhoneAccount, type Session } from '@oyakata/core'
import { AgentMark, STATUS_ICON } from '../agentMark'
import { ApiKeyNote } from '../apiKeyNote'
import { MissingAgentNote, useMissingAgent } from '../missingAgent'
import { forgetCardDrafts } from '../cardDrafts'
import { ChatView } from '../chat'
import { forgetChatDrafts, quoteItemQuestion } from '../chatDraft'
import { draftFiles } from '../draftAttachments'
import { FolderTrustWait } from '../folderTrustWait'
import { unsentFirstMessage, waitingFirstMessage } from '../firstMessages'
import { setLanguage, systemLanguage, t } from '../i18n'
import { quietText } from '../quietText'
import { loadItem, loadJson, saveItem, saveJson } from '../storage'
import { forgetTheComputers, TOKEN_KEY, UNHEARD_KEY } from './phoneKeeps'
import { forgetAnswerDrafts } from '../answerDrafts'
import { TurnAnswer } from '../turnAnswer'
import { ItemAnswer } from '../itemAnswer'
import { agoText } from '../usage'
import { reconnectingWords, useReconnecting } from '../reconnecting'
import { ReconnectingBadge } from '../reconnectingBadge'
import { PhoneChanges } from './phoneChanges'
import { forgetKeptPhotos } from './keptPhotos'
import { firstMessageUnsure, forgetSidebarDrafts, keepFirstMessage, keepSidebarDrafts, keptFirstMessage, useSidebarDraft } from './sidebarDraft'
import { phoneChangesShown } from './phoneOver'
import { PhoneFiles } from './phoneFolder'
import { PhoneHistory } from './phoneHistory'
import { PhoneLimit } from './phoneLimit'
import { chosenToSend, NOTHING_CHOSEN, PhoneStartOptions, type StartChosen } from './phoneStartOptions'
import { dismissInstall, installApp, installDismissed, installWay, onInstallChanged } from './pageInstall'
import '../styles.css'
import './mobile.css'

// Before anything asks the app for something.
installPhoneBridge()

// Opened from a relay (the QR code for using the phone away from home): everything goes through it.
const { way: fromRelay, other: otherComputer } = relayInviteFromPage(savedToken() !== null)
if (fromRelay) setPhoneRelay(new RelayLink(fromRelay.invite))

/** The sessions as last seen, shown until the computer answers (and while it does not). */
const SEEN_KEY = 'oyakata-phone-seen'

interface Seen {
  at: number
  snapshot: MobileSnapshot
}

function lastSeen(): Seen | null {
  const kept = loadJson(SEEN_KEY) as Partial<Seen> | null | undefined
  return kept && typeof kept.at === 'number' && Array.isArray(kept.snapshot?.sessions) && Array.isArray(kept.snapshot.start?.agents) && Array.isArray(kept.snapshot.start.folders) ? (kept as Seen) : null
}

function savedToken(): string | null {
  return loadItem(TOKEN_KEY)
}

function saveToken(token: string | null): void {
  saveItem(TOKEN_KEY, token || null)
}

// Paired with another computer, or unpaired, in another tab of the browser: this one goes by that too,
// rather than keep or forget here what is the other computer's now.
window.addEventListener('storage', (e) => {
  if (e.key === TOKEN_KEY || e.key === null) location.reload()
})

/** What this page kept of the computer it was paired with: nothing of it is left, nor shown for another. */
function forgetComputer(): void {
  forgetPhoneMessages()
  forgetChatDrafts()
  forgetSidebarDrafts()
  forgetKeptPhotos()
  forgetAnswerDrafts()
  forgetCardDrafts()
  forgetTheComputers()
}

/** Trades the pairing code in the address for this phone's token, and takes the code out of the address. */
async function pairFromAddress(from: RelayWay | null): Promise<string | null> {
  const code = from ? from.code : /(?:^|[#&])pair=([A-Za-z0-9_-]+)/.exec(location.hash)?.[1]
  if (!code) return null
  if (!from) history.replaceState(null, '', location.pathname)
  const res = await phoneFetch('/api/pair', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ code, name: await ownPhoneName() }),
  })
  if (!res.ok) throw new RelayUnreached('pairing')
  const { token } = (await res.json()) as { token: string }
  saveItem(UNHEARD_KEY, null)
  // Perhaps another computer than before.
  forgetComputer()
  // Only now, so a pairing that fails leaves the one before as it was.
  if (from) keepRelay(from.invite)
  saveToken(token)
  return token
}

type Phase = { kind: 'pairing' } | { kind: 'other'; /** Whether to pair with the computer of the link opened, in place of the one before. */ answer: (change: boolean) => void } | { kind: 'unpaired'; failure?: LinkFailure } | { kind: 'live'; snapshot: MobileSnapshot | null; connected: boolean; failure?: LinkFailure } | { kind: 'mismatch'; /** Which side is too old for the other. */ old: 'page' | 'app' }

/** Refresh on return too: a push may have changed the icon while the page was away. */
function useTurnBadge(count: number | null) {
  useEffect(() => {
    if (count === null) return
    const back = () => {
      if (!document.hidden) void showTurnBadge(count)
    }
    void showTurnBadge(count)
    document.addEventListener('visibilitychange', back)
    return () => document.removeEventListener('visibilitychange', back)
  }, [count])
}

function App() {
  const [phase, setPhase] = useState<Phase>({ kind: 'pairing' })
  // The session whose chat is open; none: the list.
  const [open, setOpen] = useState<string | null>(null)
  // The page to start a new session on, over the list.
  const [starting, setStarting] = useState<boolean | 'behind'>(false)
  /** The item the New session page was opened for, from what comes next in Your turn. */
  const [startingItem, setStartingItem] = useState<MobileItemNext>()
  // The settings page, over the list.
  const [settings, setSettings] = useState(false)
  // Whether the offer to be told of agents is still up (no second offer beside it).
  const [offeringPush, setOfferingPush] = useState(true)
  // "Your turn": the session open in it (none: the first), and those answered and not yet seen at work.
  const [picked, setPicked] = useState<string | null>(null)
  const [answered, setAnswered] = useState<ReadonlyMap<string, number>>(new Map())
  // The session a tapped note named, until the list to find it in has come.
  const [noted, setNoted] = useState<string | null>(null)
  /** A chat to open, even one that waits in "Your turn" (`#chat=…`, from the app this page is a tab of). */
  const [wantedChat, setWantedChat] = useState<string | null>(null)
  // A tapped note's item the list does not have yet (it was older than the note): put in front once it does.
  const [wantedItem, setWantedItem] = useState<number | null>(null)
  // The turns and done items told to the computer as read: the list may still have them, so a note
  // tapped since is of something newer. One that could not be marked is let go of.
  const [readSent, setReadSent] = useState<ReadonlySet<string>>(new Set())
  // Counts the rows picked by hand or by a note.
  const picks = useRef(0)
  const pickRow = (id: string | null) => {
    picks.current += 1
    setPicked(id)
  }
  /** Marks a row (`key`) as read; once it is, it is no longer the one picked (as `id`), and whatever was picked meanwhile stays, the same session waiting again too. */
  const readRow = async (key: string, id: string, mark: () => Promise<boolean>): Promise<boolean> => {
    setReadSent((all) => new Set(all).add(key))
    const at = picks.current
    const ok = await mark()
    if (ok && picks.current === at) setPicked((now) => (now === id ? null : now))
    else setReadSent((all) => new Set([...all].filter((k) => k !== key)))
    return ok
  }

  useEffect(() => {
    let stopped = false
    let abort: AbortController | null = null
    // Follows the app: one JSON object a line, the sessions each time they change, and the
    // approvals as they open and are answered. Reconnects after a break; a token the app no
    // longer knows (the phone was removed) unpairs.
    const follow = async (token: string) => {
      let wait = RETRY_FIRST_MS
      while (!stopped) {
        let failure: LinkFailure | undefined
        let live = true
        abort = new AbortController()
        try {
          const res = await phoneFetch('/api/events', { headers: { authorization: `Bearer ${token}` }, signal: abort.signal })
          if (res.status === 401) {
            // Paired with another computer in another tab meanwhile: what is kept here is that one's.
            const now = savedToken()
            if (now && now !== token) return location.reload()
            saveToken(null)
            forgetComputer()
            forgetRelay()
            setPhase({ kind: 'unpaired' })
            return
          }
          if (!res.ok || !res.body) throw new Error(`HTTP ${res.status}`)
          wait = RETRY_FIRST_MS
          // The computer answers again: the chats waiting to try again need not wait.
          tryNow()
          let first = true
          await readLines(res, (message) => {
            if (message.kind !== 'snapshot' || !message.snapshot) return takeApprovalEvent(message)
            const snapshot = message.snapshot as MobileSnapshot
            // Too far apart to understand the rest of it.
            const old = phoneMismatch(snapshot)
            if (old) return setPhase({ kind: 'mismatch', old })
            lookAsComputer(snapshot)
            // Drawn again should the app turn out to do more than it says.
            void setPhoneFeatures(snapshot, first).then((more) => {
              if (more) setPhase((p) => ({ ...p }))
              if (live) setPhoneConnected(true)
            })
            first = false
            settlePhoneMessages()
            setPhoneStatuses(snapshot.sessions)
            latest.current = { sessions: snapshot.sessions, items: waitingItems(snapshot), at: Date.now() }
            tidyNotes(snapshot.sessions, Date.now())
            if (latest.current.items) tidyItemNotes(latest.current.items, Date.now())
            saveJson(SEEN_KEY, { at: Date.now(), snapshot } satisfies Seen)
            setPhase({ kind: 'live', snapshot, connected: true })
          })
        } catch (e) {
          if (stopped) return
          if (e instanceof RelayUnreached) failure = e.stage
        }
        live = false
        setPhoneConnected(false)
        setPhase((p) => (p.kind === 'mismatch' ? p : { kind: 'live', snapshot: p.kind === 'live' ? p.snapshot : null, connected: false, failure }))
        await pause(wait)
        wait = Math.min(wait * 2, RETRY_MOST_MS)
      }
    }
    void (async () => {
      let token: string | null = null
      try {
        let from = fromRelay
        // Asked before anything is sent: what this phone holds is for the computer it is paired with.
        if (otherComputer && (await new Promise<boolean>((answer) => setPhase({ kind: 'other', answer })))) {
          from = otherComputer
          setPhoneRelay(new RelayLink(from.invite))
        }
        if (otherComputer) setPhase({ kind: 'pairing' })
        token = (await pairFromAddress(from)) ?? savedToken()
      } catch (e) {
        setPhase({ kind: 'unpaired', failure: e instanceof RelayUnreached ? e.stage : 'pairing' })
        return
      }
      if (!token) return setPhase({ kind: 'unpaired' })
      setPhoneToken(token)
      void refreshPush(token)
      // A phone paired before it could say its model says it now.
      void ownPhoneName().then((own) => tellPhoneName(token, { own }))
      // What was there last time, until the computer answers.
      const seen = lastSeen()
      if (seen) {
        lookAsComputer(seen.snapshot)
        void setPhoneFeatures(seen.snapshot, false)
        setPhoneStatuses(seen.snapshot.sessions)
        setPhoneSeenAt(seen.at)
      }
      setPhase({ kind: 'live', snapshot: seen?.snapshot ?? null, connected: false })
      watchPhoneLink()
      await follow(token)
    })()
    return () => {
      stopped = true
      abort?.abort()
    }
  }, [])

  // The sessions as the computer last said them, since the page was opened.
  const latest = useRef<{ sessions: readonly MobileSession[]; items: number[] | null; at: number } | null>(null)
  useEffect(() => {
    // Back in front: notes came meanwhile.
    const back = () => {
      if (!document.hidden && latest.current) {
        tidyNotes(latest.current.sessions, latest.current.at, true)
        if (latest.current.items) tidyItemNotes(latest.current.items, latest.current.at, true)
      }
    }
    document.addEventListener('visibilitychange', back)
    return () => document.removeEventListener('visibilitychange', back)
  }, [])
  // A chat opened here: its note has been taken up.
  useEffect(() => {
    if (open) void closeNotes((id) => id === open)
  }, [open])

  // The phone's back (a swipe, or its button) goes back to the list.
  useEffect(() => {
    const back = () => {
      // With the changes open over a chat, back leaves those first (see phoneChanges.tsx).
      if (!phoneChangesShown()) setOpen(null)
      if (!history.state?.turns) setStarting((now) => now === 'behind' ? true : now)
      setSettings(false)
    }
    window.addEventListener('popstate', back)
    return () => window.removeEventListener('popstate', back)
  }, [])
  const show = (id: string) => {
    history.pushState({ chat: id }, '')
    setOpen(id)
  }

  /** From one chat to another: back leads to the list, not to the first. */
  const showInstead = useCallback((id: string) => {
    history.replaceState({ chat: id }, '')
    setOpen(id)
  }, [])

  // Opened at a session or an item's question (`#session=…`, `#item=…`, from a tapped note), or told so by a note tapped while open.
  useEffect(() => {
    const fromAddress = () => {
      const chat = /(?:^|[#&])chat=([A-Za-z0-9_-]{1,80})/.exec(location.hash)?.[1]
      if (chat) {
        history.replaceState(null, '', location.pathname)
        return setWantedChat(chat)
      }
      const id = /(?:^|[#&])session=([A-Za-z0-9_-]{1,80})/.exec(location.hash)?.[1]
      const item = /(?:^|[#&])item=(\d{1,9})/.exec(location.hash)?.[1]
      if (!id && !item) return
      history.replaceState(history.state, '', location.pathname)
      setNoted(id ?? notedItem(Number(item)))
    }
    fromAddress()
    window.addEventListener('hashchange', fromAddress)
    const stop = onNoteTapped(setNoted, (n) => setNoted(notedItem(n)))
    return () => {
      window.removeEventListener('hashchange', fromAddress)
      stop()
    }
  }, [])

  /** Leaves the computer: it forgets this phone, and this page forgets it. */
  const unpair = async () => {
    const token = savedToken()
    if (token) {
      await turnPushOff(token).catch(() => undefined)
      // An app too old to be told, or away: the person is asked to remove the phone there too.
      const heard = await phoneFetch('/api/unpair', { method: 'POST', headers: { authorization: `Bearer ${token}` } }).then((res) => res.ok, () => false)
      saveItem(UNHEARD_KEY, heard ? null : '1')
    }
    saveToken(null)
    forgetComputer()
    forgetRelay()
    location.reload()
  }

  const sessions = phase.kind === 'live' ? (phase.snapshot?.sessions ?? []) : []
  useEffect(() => tellComputerList(phase.kind === 'live' && phase.connected, phase.kind === 'live' ? (phase.snapshot?.sessions ?? []) : [], phase.kind === 'unpaired'), [phase])
  const turns = phoneTurns(sessions).filter((s) => answered.get(s.id) !== s.since)
  // Items' questions, from a computer that has items (an older one sends none).
  const asks = phase.kind === 'live' && phoneHas('items') ? (phase.snapshot?.asks ?? []) : []
  // The items a bot did for the person, done and not yet seen, and the rest by number and time; one
  // of the rest read on its own when its note is tapped, listed while it is still one of them, with
  // that same ending (done again, it is read again).
  const listedDone = phase.kind === 'live' && phoneHas('items-done') ? (phase.snapshot?.done ?? []) : []
  const doneRest = phase.kind === 'live' && phoneHas('items-done') ? (phase.snapshot?.doneRest ?? []) : []
  // What comes after items that ended, and those whose pull requests were merged.
  const endedNow = phase.kind === 'live' && phoneHas('items-next') ? (phase.snapshot?.ended ?? []) : []
  const merged = phase.kind === 'live' && phoneHas('items-next') ? (phase.snapshot?.merged ?? []) : []
  const itemRows = mobileItemsOnlyEnded({ done: listedDone, doneRest, ended: endedNow }).length + merged.length
  const [doneAlone, setDoneAlone] = useState<MobileItemDone | null>(null)
  const readPast = doneAlone && doneRest.some((r) => r.n === doneAlone.n && r.at === doneAlone.at) && !listedDone.some((d) => d.n === doneAlone.n) ? doneAlone : null
  const done = readPast ? [...listedDone, readPast] : listedDone
  // One of the rest of those done waits for its row, as on the computer.
  const ended = endedNow.filter((e) => e.n === readPast?.n || !doneRest.some((r) => r.n === e.n))
  const doneMore = doneRest.length - (readPast ? 1 : 0)
  /** Puts item n in front: true when done now; false when it is not listed, listed with an ending already marked as read, or being read on its own (wanted until then). */
  const takeItem = (n: number): boolean => {
    const ask = asks.find((a) => a.n === n)
    const ended = done.find((d) => d.n === n)
    const rest = doneRest.find((r) => r.n === n)
    if (ask) setPicked(askKey(ask))
    else if (ended && !readSent.has(doneKey(ended))) setPicked(doneKey(ended))
    else if (rest && !readSent.has(doneKey(rest))) {
      // Read for the ending the list has now: one read before, of an older ending, is not used. It is
      // wanted until then; refused (the list is older than its note), it is read again when the list
      // has a newer ending.
      void readItemDone(n, rest.at).then((item) => {
        if (!item) return
        setDoneAlone(item)
        setPicked(doneKey(item))
        setWantedItem((w) => (w === n ? null : w))
      })
      return false
    } else return false
    return true
  }

  // A tapped note: its session comes to the front of "Your turn" when it waits there, else its chat.
  const listed = phase.kind === 'live' && phase.snapshot !== null
  useEffect(() => {
    if (!noted || !listed) return
    setNoted(null)
    keepSidebarDrafts()
    const item = notedItemOf(noted)
    if (item !== null) setWantedItem(takeItem(item) ? null : item)
    else if (turns.some((s) => s.id === noted && !readSent.has(turnKey(s)))) pickRow(noted)
    else return show(noted)
    // Your turn takes the place of a chat, or opens over an unfinished first message.
    if (starting) {
      // Only a chat or Settings sits directly over the list. Back from Changes or Files would reveal the chat.
      if (starting === 'behind' && (history.state?.chat || history.state?.settings)) history.back()
      else if (open || settings) history.replaceState({ turns: true }, '')
      else if (starting !== 'behind') history.pushState({ turns: true }, '')
      setStarting('behind')
    }
    setSettings(false)
    setOpen(null)
  }, [noted, listed])
  // A chat the app asked for opens as it is, whether or not it waits for the person.
  useEffect(() => {
    if (!wantedChat || !listed) return
    setWantedChat(null)
    if (!sessions.some((s) => s.id === wantedChat)) return
    setSettings(false)
    if (open) showInstead(wantedChat)
    else show(wantedChat)
  }, [wantedChat, listed])
  const itemsNow = [...asks.map(askKey), ...done.map(doneKey), ...doneRest.map((r) => `${r.n}:${r.at}`)].join(' ')
  useEffect(() => {
    if (wantedItem !== null && takeItem(wantedItem)) setWantedItem(null)
    // A done item picked and done again since (a note of the newer ending, say): its newer row is picked.
    // One marked as read is left until the computer has answered.
    if (picked?.startsWith('done:') && !readSent.has(picked) && !done.some((d) => doneKey(d) === picked)) {
      const n = Number(picked.split(':')[1])
      const newer = done.find((d) => d.n === n)
      if (newer) setPicked(doneKey(newer))
      else if (!takeItem(n)) setWantedItem(n)
    }
  }, [wantedItem, itemsNow, readSent])
  const opened = open ? sessions.find((s) => s.id === open) : undefined
  // On the list, PhoneTurns includes rows held while an answer is being sent. Elsewhere use
  // the live list directly. A saved offline list must not replace a newer badge from a push.
  const live = phase.kind === 'live' && phase.connected
  const showTurns = starting !== true && !settings && !opened && (turns.length > 0 || phoneHas('items'))
  // The tab of another computer's Oyakata is named after this one, with how many wait for the person.
  const computerName = phase.kind === 'live' ? phase.snapshot?.computer?.name : undefined
  const needsApproval = live ? turns.filter((s) => s.status === 'needs-approval').length : 0
  const waiting = live ? turns.length - needsApproval + asks.length + done.length + doneMore + itemRows : 0
  useEffect(() => {
    if (!inAppTab || !computerName) return
    const title = otherComputerTitle(computerName, { needsApproval, waiting })
    // A step in the tab's history has a title of its own, none at first and an old one when it is gone
    // back to: once the page has moved, the same one is said again, for the app to read it.
    const say = () => {
      document.title = ''
      document.title = title
    }
    let later: ReturnType<typeof setTimeout> | undefined
    const moved = () => {
      clearTimeout(later)
      later = setTimeout(say)
    }
    say()
    window.navigation.addEventListener('currententrychange', moved)
    return () => {
      clearTimeout(later)
      window.navigation.removeEventListener('currententrychange', moved)
    }
  }, [computerName, needsApproval, waiting])
  useTurnBadge(phase.kind === 'unpaired' ? 0 : live && !showTurns ? turns.length + asks.length + done.length + doneMore + itemRows : null)
  // Nothing that would be sent can be pressed, and what is shown is marked as old.
  const off = useStillLost(phase.kind === 'live' && !phase.connected)
  const link = phase.kind === 'live' && <span className={`phone-link ${phase.connected ? 'on' : ''}`}>{phase.connected ? t('Connected') : t('Reconnecting…')}</span>
  const lost = (linkShown: boolean) => off && phase.kind === 'live' && <LinkLost failure={phase.failure} shown={phase.snapshot !== null} linkShown={linkShown} />
  const stopStarting = () => { setStarting(false); setStartingItem(undefined) }
  const startSession = (item?: MobileItemNext) => {
    // New session brings the draft forward. Starting a specific item opens its own form.
    if (starting === 'behind' && history.state?.turns) history.back()
    if (item || starting !== 'behind') setStartingItem(item)
    setStarting(true)
  }
  // Where the list was when a chat, Settings or the form took its place.
  const listPlace = useRef<Place | null>(null)
  const chat = opened && <ChatScreen off={off} session={opened} lost={lost(false)} onBack={() => history.back()} onOpenSession={showInstead} />
  const preferences = settings && phase.kind === 'live' && !opened && (
    <PhoneSettings computer={phase.snapshot?.computer} older={phase.snapshot !== null && !PHONE_FEATURES.every(phoneHas)} onBack={() => history.back()} onUnpair={unpair} />
  )
  const lastComputer = phase.kind === 'other' && lastSeen()?.snapshot.computer?.name
  const form = starting && phase.kind === 'live' && phase.snapshot && (
    <NewSession hidden={starting === 'behind' || !!chat || !!preferences} key={startingItem?.n ?? 'new'} off={off} connected={phase.connected} choices={phase.snapshot.start} link={link} lost={lost(true)} from={startingItem} onBack={() => {
      if (!startingItem) keepFirstMessage('')
      stopStarting()
    }} onStarted={(id) => { stopStarting(); show(id) }} onResumed={showInstead} />
  )
  const list = !chat && !preferences && (!form || starting === 'behind') && (
    <KeptPlace place={listPlace} className={`phone ${off ? 'off' : ''}`}>
      <header className="phone-head">
        {/* Which computer this is; an app too old to say has no line. */}
        <span className="phone-title">
          Oyakata
          {phase.kind === 'live' && phase.snapshot?.computer?.name && <span className="phone-computer-name">{phase.snapshot.computer.name}</span>}
        </span>
        {link}
        {phase.kind === 'live' && phase.snapshot && <button className="phone-new" disabled={off} onClick={() => startSession()}>{t('New session')}</button>}
        {phase.kind === 'live' && (
          <button type="button" className="phone-gear" aria-label={t('Settings')} title={t('Settings')} onClick={() => { history.pushState({ settings: true }, ''); setSettings(true) }}>⚙</button>
        )}
        {lost(true)}
      </header>
      {phase.kind === 'mismatch' && (
        <div className="phone-note" role="alert">
          <p>{phase.old === 'app' ? t('Oyakata on the computer is too old for this page. Update it there.') : t('This page is too old for Oyakata on the computer. Reload it.')}</p>
          {phase.old === 'page' && <button type="button" className="phone-new" onClick={() => location.reload()}>{t('Reload')}</button>}
        </div>
      )}
      {phase.kind === 'pairing' && <p className="phone-note">{t('Pairing…')}</p>}
      {phase.kind === 'other' && (
        <div className="phone-note" role="alertdialog" aria-labelledby="phone-other">
          <p id="phone-other">{lastComputer
            ? t('This link is for another computer. This phone is paired with {computer}.', { computer: lastComputer })
            : t('This link is for another computer than the one this phone is paired with.')}</p>
          <p>{t('Pair with it instead only if you know whose it is. To come back, you would scan a new pairing code on the current computer.')}</p>
          <div className="phone-other-answers">
            <button type="button" className="phone-new" onClick={() => phase.answer(false)}>{t('Stay with the current computer')}</button>
            <button type="button" className="phone-new" onClick={() => phase.answer(true)}>{t('Pair with the other computer')}</button>
          </div>
        </div>
      )}
      {phase.kind === 'unpaired' && (
        <div className="phone-note">
          {phase.failure && <LinkLost failure={phase.failure} shown={false} linkShown={false} />}
          {loadItem(UNHEARD_KEY) === '1' && <p className="warn">{inAppTab ? t('The other computer did not hear that this device left. Remove it there too: Settings → Phone.') : t('The computer did not hear that this phone left. Remove it there too: Settings, Phone.')}</p>}
          {phase.failure !== 'pairing' && <p>{inAppTab ? t('This tab is not paired. On the other computer, open Settings → Phone and copy a new link, then choose View → Open another computer… here.') : t('This phone is not paired. On the computer, open Oyakata, Settings, Phone, and scan the pairing code shown there.')}</p>}
        </div>
      )}
      {phase.kind === 'live' && phase.snapshot && <PushOffer onShown={setOfferingPush} />}
      {phase.kind === 'live' && phase.snapshot && !offeringPush && <InstallOffer />}
      {/* Kept while items can be asked: a question answered here is held in it until it is sent. */}
      {showTurns && (
        <PhoneTurns
          live={live}
          off={off}
          turns={turns}
          asks={asks}
          done={done}
          doneMore={doneMore}
          ended={ended}
          merged={merged}
          onStart={startSession}
          picked={picked}
          onPick={pickRow}
          onRead={readRow}
          onOpen={show}
          onSent={(s) => {
            setAnswered((all) => new Map(all).set(s.id, s.since))
            setPicked(null)
          }}
        />
      )}
      {turns.length > 0 && <h2 className="phone-heading">{t('All sessions')}</h2>}
      {phase.kind === 'live' && phase.snapshot && <SessionList sessions={sessions} off={off} onOpen={show} />}
    </KeptPlace>
  )
  const page = chat || preferences || list
  // Keep the same form mounted under a notification or another conversation. Back reveals the draft.
  return form ? <><div hidden={!!page}>{form}</div>{page}</> : page
}

/**
 * Whether the connection has been gone for a moment: one that comes back at once, as when the page
 * is opened or the screen comes on, changes nothing on the page.
 */
function useStillLost(lost: boolean): boolean {
  const [still, setStill] = useState(false)
  useEffect(() => {
    if (!lost) return setStill(false)
    const later = setTimeout(() => setStill(true), 1_500)
    return () => clearTimeout(later)
  }, [lost])
  return lost && still
}

/** The time of day, with the day when it was not today. */
function seenAt(at: number): string {
  const when = new Date(at)
  const day = when.toDateString() === new Date().toDateString() ? {} : ({ month: 'numeric', day: 'numeric' } as const)
  return when.toLocaleString(document.documentElement.lang || undefined, { ...day, hour: '2-digit', minute: '2-digit' })
}

/** A short explanation and one action. Only use local text, even on the first pairing attempt. */
function connectionAdvice(stage?: LinkFailure): [string, string?] {
  if (!navigator.onLine) return inAppTab ? [t('This computer is offline.'), t('Check its network connection.')] : [t('This phone is offline.'), t('Check your Wi-Fi or mobile data connection.')]
  switch (stage) {
    case 'relay':
      return [t('The relay could not be reached.'), t('Check your internet connection and the relay address.')]
    case 'computer':
      return [t('The computer is not connected to the relay.'), t('Wake the computer and open Oyakata.')]
    case 'handshake':
      return [t('Connected to the relay, but the computer did not answer.'), t('Check the computer’s internet connection and open Oyakata.')]
    case 'app':
      return [t('Oyakata on the computer is not responding.'), t('Check Settings → Phone on the computer and try again.')]
    case 'busy':
      return [t('The relay is too busy for this computer now.')]
    case 'pairing':
      return inAppTab ? [t('Could not pair with the other computer.'), t('Copy a new link there and open it here.')] : [t('Could not pair this phone.'), t('Scan a new pairing code on the computer.')]
    default:
      return ['']
  }
}

/**
 * That nothing new comes, since when what is shown was so, and why. Where the page's head already
 * says it reconnects (`linkShown`), that is not said twice.
 */
function LinkLost(props: { failure?: LinkFailure; shown: boolean; linkShown: boolean }) {
  const at = phoneLink.lastHeard() || (lastSeen()?.at ?? 0)
  const [reason, action] = connectionAdvice(props.failure)
  const why = reason || (props.linkShown ? '' : t('Reconnecting…'))
  const seen = props.shown && at > 0 ? t('Not connected. Last seen at {time}.', { time: seenAt(at) }) : ''
  if (!why && !seen) return null
  return (
    <p className="phone-lost" role="status">
      {why || seen}
      {action && <span>{action}</span>}
      {why && seen && <span>{seen}</span>}
    </p>
  )
}

/** Offers to keep the page on the home screen as an app, until it is, or the offer is put away. */
function InstallOffer() {
  const [, setSeen] = useState(0)
  useEffect(() => onInstallChanged(() => setSeen((n) => n + 1)), [])
  const way = installWay()
  if (way === 'none' || installDismissed()) return null
  return (
    <aside className="phone-offer phone-install-offer">
      <p>{way === 'share' ? t('To install Oyakata as an app, tap Share, then Add to Home Screen.') : t('Keep Oyakata on this phone as an app.')}</p>
      {way === 'prompt' && <button type="button" className="phone-offer-yes" onClick={() => void installApp()}>{t('Install app')}</button>}
      <button type="button" className="phone-offer-no" onClick={dismissInstall}>{t('Not now')}</button>
    </aside>
  )
}

function StatusBadge(props: { of: MobileSession }) {
  const status = shownStatus(phoneStatus(props.of), props.of.turnEnd)
  return (
    <span className={`status st-${status}`}>
      <span className="st-icon" aria-hidden="true">
        {STATUS_ICON[status]}
      </span>
      {status === 'working' && props.of.quiet !== undefined ? quietText(props.of.quiet).short : t(STATUS_SHORT_LABEL[status])}
    </span>
  )
}

/** The items whose notes may stand (asked, or done and not seen), from an app that tells of items; null from one that does not. */
function waitingItems(snapshot: MobileSnapshot): number[] | null {
  if (!snapshot.can?.includes('items')) return null
  return [...(snapshot.asks ?? []), ...(snapshot.done ?? []), ...(snapshot.doneRest ?? [])].map((i) => i.n)
}

/** Right after the rows of "Your turn" moved, a tap may be the second one on a row that has gone. */
const ROWS_SETTLE_MS = 500
const turnKey = (s: MobileSession) => `${s.id} ${s.since}`
const askKey = (a: MobileItemAsk) => `item:${a.n}:${a.at}`
const doneKey = (d: Pick<MobileItemDone, 'n' | 'at'>) => `done:${d.n}:${d.at}`
/** A tapped note of an item's question, kept where a tapped note's session is (session ids have no colon). */
const notedItem = (n: number) => `item:${n}`
const notedItemOf = (noted: string): number | null => (noted.startsWith('item:') ? Number(noted.slice(5)) : null)

/** The sessions waiting for the person, one open at a time with the way to answer it (see turnAnswer.tsx). */
function PhoneTurns(props: {
  live: boolean
  /** The computer is out of reach: nothing can be sent. */
  off: boolean
  turns: readonly MobileSession[]
  asks: readonly MobileItemAsk[]
  done: readonly MobileItemDone[]
  doneMore: number
  /** The items that ended with others to come after them (one of `done` among them has them in its row), and those whose pull requests were merged. */
  ended: readonly MobileItemEnded[]
  merged: readonly MobileItemMerged[]
  /** Opens the New session page for an item; nothing starts until it is sent. */
  onStart: (item: MobileItemNext) => void
  picked: string | null
  onPick: (id: string | null) => void
  /** Marks a row as read with `mark`, and lets go of it if it is still the one picked; whether it was marked. */
  onRead: (key: string, id: string, mark: () => Promise<boolean>) => Promise<boolean>
  onOpen: (id: string) => void
  onSent: (session: MobileSession) => void
}) {
  // Questions answered here and not yet given to the session that asked, or that could not be: kept
  // until then, as on the computer (yourTurn.tsx), so what became of the answer can be seen.
  const [held, setHeld] = useState<ReadonlyMap<number, MobileItemAsk>>(new Map())
  const asks = [...props.asks, ...[...held.values()].filter((h) => !props.asks.some((a) => a.n === h.n))]
  // A done item picked is open alone (it is read, not answered), and so is a question about what comes next.
  const endedRows = mobileItemsOnlyEnded({ done: props.done, ended: props.ended })
  const doneOpen = [...props.done.map(doneKey), ...endedRows.map(endedKey), ...props.merged.map(mergedKey)].some((key) => key === props.picked)
  const open = doneOpen ? undefined : (props.turns.find((s) => s.id === props.picked) ?? (asks.find((a) => askKey(a) === props.picked) ? null : props.turns[0]))
  const openAsk = open || doneOpen ? null : (asks.find((a) => askKey(a) === props.picked) ?? asks[0])
  const now = Date.now()
  const nextOf = (d: MobileItemDone) => props.ended.find((e) => e.n === d.n)
  // With no turn or question to open, the first of these that asks something is.
  const firstAsked = open || openAsk ? undefined : [...props.done.filter(nextOf).map(doneKey), ...endedRows.map(endedKey), ...props.merged.map(mergedKey)][0]
  const openRow = doneOpen ? props.picked : firstAsked
  // Finished turns being marked as read (until their row goes), or that could not be.
  const [marks, setMarks] = useState<ReadonlyMap<string, 'sent' | 'failed'>>(new Map())
  const movedAt = useRef(0)
  const rows = props.turns.map(turnKey).join('\n')
  // The done items listed: the first ITEM_DONE_SHOWN, and one picked past them (from a note).
  const pickedPast = props.done.slice(ITEM_DONE_SHOWN).find((d) => doneKey(d) === props.picked)
  const doneShown = [...props.done.slice(0, ITEM_DONE_SHOWN), ...(pickedPast ? [pickedPast] : [])]
  const doneLater = props.done.length - doneShown.length + props.doneMore
  // When each done row came where it is: a tap on one that just came under the finger is not what was meant.
  // Where each is in the whole list: a row above it gone moves it too.
  const above = props.turns.length + asks.length
  const doneRows = doneShown.map(doneKey)
  // Its Mark as read cannot be pressed meanwhile, so a tap that would be ignored is not offered.
  const doneSince = useRef(new Map<string, { at: number; index: number }>())
  const [settling, setSettling] = useState<ReadonlySet<string>>(new Set())
  useLayoutEffect(() => {
    const was = doneSince.current
    const moved = doneRows.filter((key, i) => was.get(key)?.index !== above + i)
    doneSince.current = new Map(doneRows.map((key, i) => [key, was.get(key)?.index === above + i ? was.get(key)! : { at: Date.now(), index: above + i }]))
    if (!moved.length) return
    setSettling((all) => new Set([...all, ...moved]))
    // Each row settled is let go, whatever moved since (a row that moved again has a time of its own).
    setTimeout(() => setSettling((all) => new Set([...all].filter((key) => {
      const since = doneSince.current.get(key)
      return !!since && Date.now() - since.at < ROWS_SETTLE_MS
    }))), ROWS_SETTLE_MS + 20)
  }, [doneRows.join(' '), above])
  // How an item ended, in full, read once its row is opened (the list has its start only).
  const [results, setResults] = useState<ReadonlyMap<string, string>>(new Map())
  const pickedDone = props.done.find((d) => doneKey(d) === openRow)
  useEffect(() => {
    if (!pickedDone?.cut || results.has(doneKey(pickedDone))) return
    const key = doneKey(pickedDone)
    // Its ending as shown, not a newer one.
    void readItemDone(pickedDone.n, pickedDone.at).then((full) => { if (full) setResults((all) => new Map(all).set(key, full.result ?? '')) })
  }, [openRow])
  useLayoutEffect(() => {
    movedAt.current = Date.now()
    setMarks((all) => (all.size ? new Map([...all].filter(([key]) => rows.split('\n').includes(key))) : all))
  }, [rows])
  const markRead = async (s: MobileSession) => {
    // The next row has just come up under the finger: not what was meant.
    if (Date.now() - movedAt.current < ROWS_SETTLE_MS) return
    const key = turnKey(s)
    setMarks((all) => new Map(all).set(key, 'sent'))
    const ok = await props.onRead(key, s.id, () => markTurnRead(s))
    if (!ok) setMarks((all) => (all.has(key) ? new Map(all).set(key, 'failed') : all))
  }
  const doneRead = async (d: MobileItemDone) => {
    if (Date.now() - (doneSince.current.get(doneKey(d))?.at ?? 0) < ROWS_SETTLE_MS) return
    const key = doneKey(d)
    setMarks((all) => new Map(all).set(key, 'sent'))
    const ok = await props.onRead(key, key, () => markItemSeen(d.n, d.at))
    if (!ok) setMarks((all) => (all.has(key) ? new Map(all).set(key, 'failed') : all))
  }
  const count = props.turns.length + asks.length + props.done.length + props.doneMore + endedRows.length + props.merged.length
  useTurnBadge(props.live ? count : null)
  if (count === 0) return null
  return (
    <section className="phone-turns" aria-label={t('Your turn')}>
      <h2 className="phone-heading">{t('Your turn')} <span className="turn-count">{count}</span></h2>
      <ol className="turn-list">
        {props.turns.map((s) => (
          <li key={s.id} data-place={`turn:${s.id}`} className={s === open ? 'open' : ''}>
            <div className="turn-row">
              <button type="button" className="turn-pick" aria-expanded={s === open} onClick={() => props.onPick(s.id)}>
                <AgentMark vendor={s.vendor} size={16} />
                <span className="turn-title">{s.title}</span>
                <span className="turn-meta">{[s.trustFolder ? t('Waiting for you to trust the folder') : s.folder, agoText(s.since, now)].join(' · ')}</span>
              </button>
              {/* As on the computer (yourTurn.tsx): only a finished turn. A reply begun is kept. */}
              {s.status !== 'needs-approval' && phoneHas('mark-read') && (
                <button type="button" className="mini" disabled={props.off || marks.get(turnKey(s)) === 'sent'} onClick={() => void markRead(s)}>{t('Mark as read')}</button>
              )}
              <button type="button" className="mini" onClick={() => props.onOpen(s.id)}>{t('Open')}</button>
            </div>
            {marks.get(turnKey(s)) === 'failed' && <p className="warn" role="status">{t('It could not be marked as read.')}</p>}
            {s === open && (
              <fieldset className="phone-answer" disabled={props.off}>
                <TurnAnswer key={s.id} session={s} status={s.status} since={s.since} send={(text) => sendPhoneMessage(s.id, text, s.since)} onSent={() => props.onSent(s)} />
              </fieldset>
            )}
          </li>
        ))}
        {asks.map((a) => (
          <li key={askKey(a)} data-place={askKey(a)} className={a === openAsk ? 'open' : ''}>
            <div className="turn-row">
              <button type="button" className="turn-pick" aria-expanded={a === openAsk} onClick={() => props.onPick(askKey(a))}>
                <span className="item-mark" aria-hidden>#{a.n}</span>
                <span className="turn-title">{a.title}</span>
                <span className="turn-meta">{[t('Item'), a.byTitle, agoText(a.at, now)].filter(Boolean).join(' · ')}</span>
              </button>
              {/* While the session that asked is there: opened with the question quoted, as on the computer. */}
              {a.byTitle && (
                <button type="button" className="mini" onClick={() => {
                  const files = draftFiles(a.by)
                  quoteItemQuestion(a.by, itemQuestionExcerpt(a, a.question), files.loading || files.files.length > 0)
                  props.onOpen(a.by)
                }}>{t('Open')}</button>
              )}
            </div>
            {a === openAsk && (
              <ItemAnswer
                key={askKey(a)}
                item={{ n: a.n, ask: a }}
                // Being written in: it stays open, whatever comes to wait above it.
                onWriting={() => props.onPick(askKey(a))}
                answer={(given) => answerPhoneItem(a.n, a.at, given)}
                onAnswering={() => {
                  setHeld((was) => new Map(was).set(a.n, a))
                  props.onPick(askKey(a))
                }}
                onSettled={(sent) => {
                  if (!sent) return
                  setHeld((was) => {
                    const next = new Map(was)
                    next.delete(a.n)
                    return next
                  })
                  props.onPick(null)
                }}
              />
            )}
          </li>
        ))}
        {doneShown.map((d, i) => (
          <li key={doneKey(d)} data-place={doneKey(d)} className={doneKey(d) === openRow ? 'open' : ''}>
            <div className="turn-row">
              <button type="button" className="turn-pick" aria-expanded={doneKey(d) === openRow} onClick={() => props.onPick(doneKey(d))}>
                <span className="item-mark" aria-hidden>#{d.n}</span>
                <span className="turn-title">{d.title}</span>
                <span className="turn-meta">{[t('Item'), t('Done'), agoText(d.at, now)].join(' · ')}</span>
              </button>
              <button type="button" className="mini" disabled={props.off || settling.has(doneKey(d)) || marks.get(doneKey(d)) === 'sent'} onClick={() => void doneRead(d)}>{t('Mark as read')}</button>
            </div>
            {marks.get(doneKey(d)) === 'failed' && <p className="warn" role="status">{t('It could not be marked as read.')}</p>}
            {doneKey(d) === openRow && <p className="turn-done">{results.get(doneKey(d)) ?? d.result ?? t('Done')}</p>}
            {doneKey(d) === openRow && nextOf(d) && <PhoneNext of={nextOf(d)!} off={props.off} above={`${above} ${i}`} onStart={props.onStart} />}
          </li>
        ))}
        {endedRows.map((e, i) => (
          <PhoneEndedRow key={endedKey(e)} of={e} open={endedKey(e) === openRow} now={now} off={props.off} above={`${above + doneShown.length + i}`} onPick={() => props.onPick(endedKey(e))} onStart={props.onStart} />
        ))}
        {props.merged.map((m, i) => (
          <PhoneMergedRow key={mergedKey(m)} of={m} open={mergedKey(m) === openRow} now={now} off={props.off} above={`${above + doneShown.length + endedRows.length + i}`} onPick={() => props.onPick(mergedKey(m))} onSettled={() => props.onPick(null)} />
        ))}
      </ol>
      {doneLater > 0 && <p className="turn-more">{t('{n} more items done; they show here as these are read.', { n: doneLater })}</p>}
    </section>
  )
}

const HOLD_TO_SELECT_MS = 500
const UNDO_SHOWN_MS = 8000

function SessionList(props: { sessions: readonly MobileSession[]; off: boolean; onOpen: (id: string) => void }) {
  // Picking several (a long press starts it), to put away together or to mark read; null while not picking.
  const [picked, setPicked] = useState<ReadonlySet<string> | null>(null)
  const [busy, setBusy] = useState(false)
  const [note, setNote] = useState('')
  const [undo, setUndo] = useState<{ ids: string[] } | null>(null)
  const hold = useRef<{ timer: number; id: string } | null>(null)
  const justHeld = useRef(false)
  const canPick = phoneHas('archive') && !props.off
  const stopHold = () => {
    if (hold.current) window.clearTimeout(hold.current.timer)
    hold.current = null
  }
  useEffect(() => stopHold, [])
  useEffect(() => {
    if (!undo) return
    const timer = window.setTimeout(() => setUndo(null), UNDO_SHOWN_MS)
    return () => window.clearTimeout(timer)
  }, [undo])
  // A session that left the list (put away elsewhere) is no longer picked.
  useEffect(() => {
    setPicked((now) => {
      if (!now) return now
      const here = new Set(props.sessions.map((s) => s.id))
      const kept = [...now].filter((id) => here.has(id))
      return kept.length === now.size ? now : kept.length ? new Set(kept) : null
    })
  }, [props.sessions])
  const toggle = (id: string) =>
    setPicked((now) => {
      const next = new Set(now ?? [])
      if (!next.delete(id)) next.add(id)
      return next.size ? next : null
    })
  const chosen = props.sessions.filter((s) => picked?.has(s.id))
  const archive = async () => {
    if (!chosen.length || busy) return
    const working = chosen.some((s) => !['not-started', 'exited', 'waiting', 'quiet'].includes(s.status))
    if (!window.confirm(working ? t('Archive {count} selected sessions? Any running processes stop. Worktree files are kept.', { count: chosen.length }) : t('Archive {count} selected sessions', { count: chosen.length }) + '?')) return
    setBusy(true)
    setNote('')
    const done: string[] = []
    for (const s of chosen) if (await archivePhoneSession(s.id)) done.push(s.id)
    setBusy(false)
    setPicked(null)
    if (done.length) setUndo({ ids: done })
    if (done.length < chosen.length) setNote(t('Some sessions could not be archived.'))
  }
  const markRead = async () => {
    if (!chosen.length || busy) return
    setBusy(true)
    setNote('')
    const turns = new Set(phoneTurns(chosen).filter((s) => s.status !== 'needs-approval').map((s) => s.id))
    let failed = 0
    for (const s of chosen) if (turns.has(s.id) && !(await markTurnRead(s))) failed++
    setBusy(false)
    setPicked(null)
    if (failed) setNote(t('Some sessions could not be marked as read.'))
  }
  const back = async () => {
    const ids = undo?.ids ?? []
    setUndo(null)
    for (const id of ids) await archivePhoneSession(id, true)
  }
  const rows = (sessions: readonly MobileSession[]) => (
    <ul className="phone-sessions">
      {sessions.map((s) => (
        <li key={s.id} data-place={s.id}>
          <button
            className={`phone-session ${s.unread ? 'unread' : ''} ${picked?.has(s.id) ? 'picked' : ''}`}
            data-vendor={s.vendor}
            aria-pressed={picked ? picked.has(s.id) : undefined}
            onPointerDown={() => {
              // A long press that ended off its row sent no click, so the one still waited for would be this tap's.
              justHeld.current = false
              if (!canPick || picked) return
              stopHold()
              hold.current = {
                id: s.id,
                timer: window.setTimeout(() => {
                  hold.current = null
                  justHeld.current = true
                  setPicked(new Set([s.id]))
                }, HOLD_TO_SELECT_MS),
              }
            }}
            onPointerUp={stopHold}
            onPointerLeave={stopHold}
            onPointerCancel={stopHold}
            onContextMenu={(e) => canPick && e.preventDefault()}
            onClick={() => {
              if (justHeld.current) {
                justHeld.current = false
                return
              }
              if (picked) toggle(s.id)
              else props.onOpen(s.id)
            }}>
            {picked && <span className="ps-check" aria-hidden="true">{picked.has(s.id) ? '✓' : ''}</span>}
            <AgentMark vendor={s.vendor} size={18} />
            <span className="ps-text">
              <span className="ps-title">{s.title}</span>
              <span className="ps-detail">
                {s.agent} · {s.folder}
              </span>
              <WaitingCount sessionId={s.id} />
              {s.trustFolder && <span className="ps-detail ps-waits">{t('Waiting for you to trust the folder')}</span>}
            </span>
            {s.reconnecting ? <ReconnectingBadge /> : <StatusBadge of={s} />}
          </button>
        </li>
      ))}
    </ul>
  )
  // By project, as the sidebar on the computer lists them, once there are two or more.
  const groups = phoneProjectGroups(props.sessions)
  return (
    <>
      {groups ? (
        groups.map((g) => (
          <section key={g.key} className="phone-project">
            <h3>{g.key === NO_PROJECT_KEY ? t('No project') : g.name}</h3>
            {rows(g.sessions)}
          </section>
        ))
      ) : (
        rows(props.sessions)
      )}
      {note && <p className="phone-note" role="status">{note}</p>}
      {picked && (
        <div className="phone-pickbar" role="toolbar">
          <span className="pb-count">{t('{count} selected', { count: chosen.length })}</span>
          <button type="button" className="mini" disabled={busy} onClick={() => void markRead()}>{t('Mark as read')}</button>
          <button type="button" className="mini danger" disabled={busy} onClick={() => void archive()}>{t('Archive')}</button>
          <button type="button" className="mini" disabled={busy} onClick={() => setPicked(null)}>{t('Cancel')}</button>
        </div>
      )}
      {undo && !picked && (
        <div className="phone-pickbar" role="status">
          <span className="pb-count">{t('Archived {count} sessions', { count: undo.ids.length })}</span>
          <button type="button" className="mini" onClick={() => void back()}>{t('Undo')}</button>
        </div>
      )}
    </>
  )
}

/** Only a paired computer that advertises this check knows whether its CLI is there. */
async function missingOnComputer(vendor: MobileSession['vendor']): Promise<boolean> {
  if (!phoneHas('agent-presence')) return false
  const reply = await readFromComputer('/api/agent?vendor=' + encodeURIComponent(vendor))
  return (reply as { missing?: boolean } | undefined)?.missing === true
}

/**
 * Starts a session from the phone, in the smallest way: an agent, one of the folders last worked in,
 * and the first message. The rest (model, permission, branch) is what a new session has on the
 * computer by default, unless chosen under Options: the app starts it as it starts a scheduled run.
 */
function NewSession(props: { hidden: boolean; off: boolean; connected: boolean; choices: MobileStartChoices; from?: MobileItemNext; link: React.ReactNode; lost: React.ReactNode; onBack: () => void; onStarted: (id: string) => void; onResumed: (id: string) => void }) {
  const { agents, elsewhere = [] } = props.choices
  const folders = [...props.choices.folders, ...elsewhere.map((f) => ({ path: f.path, name: `${f.name} · ${f.machine}`, git: undefined }))]
  const [vendor, setVendor] = useState(agents[0]?.id ?? '')
  const [folder, setFolder] = useState((folders.find((f) => f.path === props.from?.folder) ?? folders[0])?.path ?? '')
  // Opened from an item (what comes next, in Your turn): the session is linked to it when it starts.
  const [item, setItem] = useState(props.from)
  const [prompt, setPrompt] = useState(() => (props.from ? itemMessage(props.from, !!props.from.takes) : keptFirstMessage()))
  // Left from before the page was loaded, with no answer to its start.
  const [unsure, setUnsure] = useState(() => !props.from && firstMessageUnsure())
  /** Start was pressed, and the first message is not kept while the answer is awaited. */
  const letGo = useRef(false)
  // Every change to the first message, typed or made by a button, is what is kept.
  const write = (text: string) => {
    setPrompt(text)
    setUnsure(false)
    letGo.current = false
    // An item's form begins with the item's own words each time.
    if (!props.from) keepFirstMessage(text)
  }
  // In a new worktree: offered for a folder in a Git repository, off at first.
  const [fresh, setFresh] = useState(false)
  const [options, setOptions] = useState(NOTHING_CHOSEN)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  // Past conversations, over this page: what is written here stays. The phone's back leaves them.
  const [past, setPast] = useState(false)
  useEffect(() => {
    const back = () => setPast(false)
    window.addEventListener('popstate', back)
    return () => window.removeEventListener('popstate', back)
  }, [])
  const chosen = agents.find((a) => a.id === vendor)?.id
  // For a folder on another machine, the agent there is looked for as it starts.
  const agent = useMissingAgent(elsewhere.some((f) => f.path === folder) ? undefined : chosen, '', missingOnComputer)
  const worktree = fresh && phoneHas('new-worktree') && folders.some((f) => f.path === folder && f.git)
  // The account it runs on: its project's until another is chosen here. Not on another machine, which has its own.
  const hasOwn = phoneHas('start-account') && !elsewhere.some((f) => f.path === folder)
  const accounts = agents.find((a) => a.id === vendor)?.accounts ?? []
  const [picked, setPicked] = useState<PhoneAccount | '' | null>(null)
  // As it was when the folder was picked: a choice made on the computer meanwhile does not change it under the person.
  const offeredIn = (path: string) => props.choices.folders.find((f) => f.path === path)?.accounts?.[vendor as (typeof agents)[number]['id']] ?? ''
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const offered = useMemo(() => offeredIn(folder), [vendor, folder])
  const account = (hasOwn && (picked ?? offered)) || undefined
  /** The options for another account: its models and efforts are its own. */
  const optionsFor = (next: PhoneAccount | '' | undefined, kept: StartChosen): StartChosen => ((next || undefined)?.mark === account?.mark ? kept : { ...kept, model: '', effort: '' })
  // Taken off the list on the computer since: still said, and refused by it.
  const listed = account && !accounts.some((a) => a.mark === account.mark) ? [...accounts, account] : accounts
  const ready = !agent.missing && !props.off && !!vendor && !!folder && !!prompt.trim() && !busy
  // A reply belongs to this draft only while it stays in front and unchanged. A notification
  // can cover the form without unmounting it, and coming back must not revive a pending retry.
  const pending = useRef<AbortController | null>(null)
  useLayoutEffect(() => {
    setBusy(false)
    setError('')
    // The form changed before the answer came: its words are kept again.
    if (letGo.current) keepFirstMessage(prompt, true)
    letGo.current = false
    return () => {
      pending.current?.abort()
      pending.current = null
    }
  }, [props.hidden, past, vendor, folder, prompt, fresh, options, account?.mark, item])
  const start = async () => {
    if (pending.current) return
    const request = new AbortController()
    pending.current = request
    setBusy(true)
    setError('')
    setUnsure(false)
    // Loaded again from here on, the page does not offer what was sent as the next session's words.
    if (!props.from) {
      keepFirstMessage('')
      letGo.current = true
    }
    const result = await startPhoneSession({ vendor: vendor as (typeof agents)[number]['id'], folder, prompt, ...(worktree ? { worktree: true as const } : {}), ...chosenToSend(options, worktree), ...(account ? { account: account.mark } : {}), ...(item ? { item: item.n } : {}) }, request.signal)
    if (request.signal.aborted) return
    pending.current = null
    setBusy(false)
    letGo.current = false
    if (result.ok) return props.onStarted(result.sessionId)
    if (!props.from) keepFirstMessage(prompt, result.unsure)
    setError(t(result.error || 'It could not be started.', { machine: result.machine ?? '' }))
  }
  if (past) return <PhoneHistory connected={props.connected} link={<>{props.link}{props.lost}</>} onBack={() => history.back()} onOpen={(id) => { setPast(false); props.onResumed(id) }} />
  return (
    <div className="phone">
      <header className="phone-head">
        <button className="phone-back" onClick={props.onBack} aria-label={t('Back')}>‹</button>
        <span className="phone-chat-title">{t('New session')}</span>
        {props.link}
        {phoneHas('history') && <button type="button" className="phone-new" disabled={props.off} onClick={() => { history.pushState({ past: true }, ''); setPast(true) }}>{t('History')}</button>}
        {props.lost}
      </header>
      {folders.length === 0 ? <p className="phone-note">{t('Start a session on the computer first; its folder shows here.')}</p> : (
        <form className="phone-new-form" onSubmit={(e) => { e.preventDefault(); if (ready) void start() }}>
          <label>{t('Agent')}
            <select value={vendor} onChange={(e) => { setVendor(e.currentTarget.value as typeof vendor); setPicked(null); setError(''); setOptions({ ...NOTHING_CHOSEN, from: options.from }) }}>
              {agents.map((a) => <option key={a.id} value={a.id}>{a.label}</option>)}
            </select>
          </label>
          {hasOwn && (accounts.length > 0 || account) && (
            <label>{t('Account')}
              <select value={account?.mark ?? ''} onChange={(e) => {
                const next = listed.find((a) => a.mark === e.currentTarget.value) ?? ''
                setPicked(next)
                setOptions(optionsFor(next, options))
                setError('')
              }}>
                <option value="">{t('Default account')}</option>
                {listed.map((a) => <option key={a.mark} value={a.mark}>{a.name}</option>)}
              </select>
            </label>
          )}
          <label>{t('Folder')}
            <select value={folder} onChange={(e) => { setFolder(e.currentTarget.value); setError(''); setOptions(elsewhere.some((f) => f.path === e.currentTarget.value) ? { ...NOTHING_CHOSEN, permission: options.permission } : optionsFor(picked ?? offeredIn(e.currentTarget.value), { ...options, from: '' })) }}>
              {folders.map((f) => <option key={f.path} value={f.path}>{f.name}</option>)}
            </select>
          </label>
          {phoneHas('new-worktree') && folders.some((f) => f.path === folder && f.git) && (
            <label className="phone-worktree">
              <input type="checkbox" checked={fresh} onChange={(e) => setFresh(e.currentTarget.checked)} />
              {t('New worktree')}
            </label>
          )}
          {/* The label does not hold the note: a tap on its words would press the note's button. */}
          <div className="phone-first-message">
            <label htmlFor="phone-first-message">{t('First message')}</label>
            {item && (
              <div className="composer-note" role="note">
                <span>{t('Will be linked to item #{n}: {title}', { n: item.n, title: item.title })}</span>
                <button type="button" className="mini" onClick={() => { write(withoutItemDone(prompt, item.n)); setItem(undefined) }}>{t('Do not link')}</button>
              </div>
            )}
            <ApiKeyNote text={prompt} onChange={write} />
            <textarea id="phone-first-message" rows={5} value={prompt} onChange={(e) => {
              write(e.currentTarget.value)
            }} />
          </div>
          {phoneHas('start-options') && chosen && <PhoneStartOptions vendor={chosen} folder={folder} account={account?.mark ?? ''} worktree={worktree} chosen={options} onChange={(next) => { setOptions(next); setError('') }} />}
          {agent.missing && chosen ? <MissingAgentNote vendor={chosen} onCheck={() => void agent.check()} /> : (error || unsure) && <p className="warn" role="status">{error || t('It is not known whether it started. Look at the list of sessions before you start it again.')}</p>}
          <button type="submit" className="phone-start" disabled={!ready}>{busy ? t('Starting…') : t('Start')}</button>
        </form>
      )}
    </div>
  )
}

/** Wait between replies so even a slow computer has at most one read in progress. */
const TERMINAL_POLL_MS = 3_000

/** The draft stays on the phone. Only the button sends it, never Enter, a poll or a reconnect. */
function TerminalComposer({ id, disabled }: { id: string; disabled: boolean }) {
  const [sending, setSending] = useState(false)
  const [draft, setDraft] = useSidebarDraft('terminal:' + id, !sending)
  const [failed, setFailed] = useState(false)
  const valid = isMobileTerminalLine(draft)
  const send = async () => {
    if (disabled || sending || !valid) return
    setSending(true)
    const ok = await sendTerminalLine(id, draft)
    setSending(false)
    setFailed(!ok)
    if (ok) setDraft('')
  }
  return (
    <div className="composer">
      {failed && <div className="composer-note ask" role="alert">{t('Send not confirmed. Check the terminal before sending again.')}</div>}
      {draft && !valid && <div className="composer-note ask" role="status">{t('Enter one line of text, up to 4096 characters.')}</div>}
      <ApiKeyNote text={draft} onChange={setDraft} />
      <div className="composer-box">
        <textarea
          rows={1} dir="auto" autoCapitalize="off" autoCorrect="off" spellCheck={false}
          aria-label={t('Message {agent}', { agent: t('Terminal') })}
          placeholder={t('Message {agent}…', { agent: t('Terminal') })}
          value={draft} disabled={disabled || sending}
          onChange={(e) => { setDraft(e.target.value); setFailed(false) }}
        />
        <button type="button" className="primary send" disabled={disabled || sending || !valid} onClick={() => void send()} aria-label={t('Send')}>↑</button>
      </div>
    </div>
  )
}

/** Why there is no terminal to show, and what to do about it on the computer, when that is known. */
function unavailableTerminal(status?: MobileSession['status']): string {
  if (status === 'not-started') return t('This terminal is unavailable. Open it on the computer to use it.')
  if (status === 'exited') return t('This terminal has ended. Restart it on the computer.')
  return t('This terminal is unavailable.')
}

function PhoneTerminal({ id, status, off }: { id: string; status: MobileSession['status']; off: boolean }) {
  // null: the computer has no terminal to show; false: it did not answer.
  const [text, setText] = useState<string | null | false>()
  const reconnecting = useReconnecting(id)
  const output = useRef<HTMLPreElement>(null)
  const atEnd = useRef(true)
  useEffect(() => {
    if (off) return
    const path = `/api/terminal?session=${encodeURIComponent(id)}`
    let active: AbortController | undefined
    let timer: ReturnType<typeof setTimeout> | undefined
    const stop = () => {
      clearTimeout(timer)
      active?.abort()
      active = undefined
    }
    const read = async (signal: AbortSignal) => {
      if (signal.aborted || document.visibilityState !== 'visible') return
      if (!phoneChangesShown()) {
        const reply = await readFromComputer(path, signal) as { text?: unknown } | undefined
        if (signal.aborted) return
        setText(!reply ? false : typeof reply.text === 'string' ? reply.text : null)
      }
      timer = setTimeout(() => void read(signal), TERMINAL_POLL_MS)
    }
    const follow = () => {
      if (document.visibilityState !== 'visible') return stop()
      if (active) return
      active = new AbortController()
      void read(active.signal)
    }
    follow()
    document.addEventListener('visibilitychange', follow)
    window.addEventListener('pagehide', stop)
    window.addEventListener('pageshow', follow)
    return () => {
      stop()
      document.removeEventListener('visibilitychange', follow)
      window.removeEventListener('pagehide', stop)
      window.removeEventListener('pageshow', follow)
    }
  }, [id, off])
  // Follow the bottom until the person scrolls up to read earlier lines.
  useLayoutEffect(() => {
    if (!output.current) atEnd.current = true
    else if (atEnd.current) output.current.scrollTop = output.current.scrollHeight
  }, [text])
  return (
    <section className="phone-terminal" aria-busy={text === undefined && !off}>
      <div className="phone-terminal-bar">
        <strong>{t('Terminal')}</strong>
        {!phoneHas('terminal-message') && <span>{t('Read only')}</span>}
      </div>
      {text ? (
        <pre ref={output} dir="ltr" onScroll={({ currentTarget: el }) => {
          atEnd.current = el.scrollHeight - el.scrollTop - el.clientHeight < 2
        }}>{text}</pre>
      ) : (
        <p className="phone-note" role="status">{reconnecting ? reconnectingWords(reconnecting) : text === undefined ? t('Loading output…') : text === null || text === false ? unavailableTerminal(text === false ? undefined : status) : t('No output available.')}</p>
      )}
      {phoneHas('terminal-message') && <TerminalComposer id={id} disabled={off || typeof text !== 'string'} />}
    </section>
  )
}

/** In the list, what waits in a session's chat to be sent (see waitingMessages.ts): one that is stopped needs the person. */
function WaitingCount(props: { sessionId: string }) {
  const list = useSyncExternalStore(waitingMessages.subscribe, () => waitingMessages.of(props.sessionId))
  if (!list.length) return null
  const stopped = list[0]?.state === 'stopped'
  return <span className={`ps-detail ps-waiting${stopped ? ' ps-waits' : ''}`}>{t(stopped ? 'Messages not sent: {count}' : 'Messages waiting to be sent: {count}', { count: list.length })}</span>
}

/** A session's chat, or its last terminal screen when it has no chat. */
function ChatScreen(props: { off: boolean; session: MobileSession; lost: React.ReactNode; onBack: () => void; onOpenSession: (id: string) => void }) {
  const s = props.session
  const agent = useMissingAgent(s.status === 'exited' || s.status === 'not-started' ? s.vendor : undefined, '', missingOnComputer)
  // What the chat view reads of a session: the conversation it follows is looked up by the app.
  const session = { id: s.id, vendor: s.vendor, title: s.title, cwd: '', createdAt: 0, ...(s.vendorSessionId ? { vendorSessionId: s.vendorSessionId } : {}) } as Session
  return (
    <div className={`phone phone-chat ${props.off ? 'off' : ''}`}>
      <header className="phone-head">
        <button className="phone-back" onClick={props.onBack} aria-label={t('Back')}>
          ‹
        </button>
        <span className="phone-chat-title">{s.title}</span>
        {s.reconnecting ? <ReconnectingBadge /> : <StatusBadge of={s} />}
        {props.lost}
      </header>
      {agent.missing && <MissingAgentNote vendor={s.vendor} onCheck={() => void agent.check()} />}
      {/* An app that cannot read them there says so, as no line at all reads as nothing changed. */}
      {s.machine && !phoneHas('read-elsewhere') ? (
        <p className="phone-elsewhere">{t('This session runs on {machine}. Its changes, files and pull request are not shown here. See them on the computer.', { machine: s.machine })}</p>
      ) : (
        <div className="phone-lines">
          {phoneHas('changes') && <PhoneChanges key={`changes-${s.id}`} session={s} />}
          {phoneHas('read-files') && <PhoneFiles key={`files-${s.id}`} session={s} />}
        </div>
      )}
      <PhoneLimit key={`limit-${s.id}`} session={s} off={props.off} onOpenSession={props.onOpenSession} />
      {s.hasChat && (s.vendorSessionId || waitingFirstMessage(s.id) || unsentFirstMessage(s.id) !== null) ? (
        <div className="phone-chat-body">
          <ChatView key={session.id} session={session} status={s.status} overSsh={s.overSsh} agentMissing={agent.missing} onShowTerminal={() => {}} />
        </div>
      ) : s.trustFolder ? (
        <div className="phone-note"><FolderTrustWait folder={s.trustFolder} /></div>
      ) : !s.hasChat && phoneHas('terminal-screen') ? (
        <PhoneTerminal key={s.id} id={s.id} status={s.status} off={props.off || agent.missing} />
      ) : (
        <p className="phone-note">{s.hasChat ? t('Its chat shows once it has a conversation.') : t('This session has no chat. Open it on the computer.')}</p>
      )}
    </div>
  )
}

giveBackLeftWaiting()

/** The page speaks the computer's language, and colors changed lines as its settings say. */
function lookAsComputer(snapshot: MobileSnapshot): void {
  setLanguage(snapshot.language)
  if (snapshot.diffColors === 'blue-orange') document.documentElement.dataset.diffColors = 'blue-orange'
  else delete document.documentElement.dataset.diffColors
}

// The phone's language until the computer's is known.
setLanguage(systemLanguage().startsWith('ja') ? 'ja' : 'en')

// The phone's own light or dark.
const dark = matchMedia('(prefers-color-scheme: dark)')
const theme = () => document.documentElement.setAttribute('data-theme', dark.matches ? 'dark' : 'light')
theme()
dark.addEventListener('change', theme)

// Keeps the page's files, to open it with no network (see public/mobile-sw.js). Not in a tab of the app: it needs
// neither that nor notes, and with two tabs opening at once a worker now and then never started, nor did its page.
if (!inAppTab && 'serviceWorker' in navigator && window.isSecureContext) void navigator.serviceWorker.register('/mobile-sw.js', { scope: '/' }).catch(() => {})

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <App />
  </StrictMode>,
)
