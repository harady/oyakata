// The phone's page has no bridge to the app: what the chat view asks of \`window.oyakata\` and of
// a session's terminal (see chatTerminal.ts) goes to the app over HTTP, with the phone's token.
// Only what the chat needs is here; anything else does nothing and gives nothing.

import { MOBILE_PHOTO_BYTES, type ApprovalAnswer, type ApprovalRequest, type ChatEntry, type MobileAct, type MobileStart, type SessionStatus } from '@oyakata/core'
import { setChatTerminal } from '../chatTerminal'
import { phonePhoto } from './phonePhoto'
import { shrinkPhoto, toBase64 } from './photo'
import type { RelayLink } from './relayLink'

let token = ''

/** The relay to go through, when the page came from one (see relayLink.ts); none: straight to the computer. */
let relay: RelayLink | null = null

export function setPhoneRelay(next: RelayLink | null): void {
  relay = next
}

/** The page's one way to the computer: through the relay when there is one, or straight to it. */
export function phoneFetch(path: string, init?: RequestInit): Promise<Response> {
  return relay ? relay.fetch(path, init) : fetch(path, init)
}

/** The phone's token, sent with every request. */
export function setPhoneToken(next: string): void {
  token = next
}

const headers = (json = false): Record<string, string> => ({ authorization: `Bearer ${token}`, ...(json ? { 'content-type': 'application/json' } : {}) })

async function post(path: string, body: unknown): Promise<{ ok?: boolean } | null> {
  try {
    const res = await phoneFetch(path, { method: 'POST', headers: headers(true), body: JSON.stringify(body) })
    return res.ok ? ((await res.json()) as { ok?: boolean }) : null
  } catch {
    return null
  }
}

/** Sends a reply to a session's agent; whether the computer could. */
export async function sendPhoneMessage(sessionId: string, text: string): Promise<boolean> {
  return (await post('/api/act', { session: sessionId, act: { kind: 'message', text } }))?.ok === true
}

/**
 * Sends a photo to the computer, shrunk to fit (see photo.ts): the id the app gives it, to name it by in
 * a message (it never has a path), and the small picture to show it by. Null when it could not be read
 * (a type the phone cannot draw) or sent.
 */
export async function sendPhoto(data: Uint8Array, mime: string): Promise<{ id: string; preview: string } | null> {
  const fit = await shrinkPhoto(data, mime, MOBILE_PHOTO_BYTES)
  if (!fit) return null
  try {
    const base64 = toBase64(fit.data)
    const res = await phoneFetch('/api/photo', { method: 'POST', headers: headers(true), body: JSON.stringify({ mime: fit.mime, data: base64 }) })
    const body = res.ok ? ((await res.json()) as { ok?: boolean; id?: string }) : null
    return body?.ok && typeof body.id === 'string' ? { id: body.id, preview: `data:${fit.mime};base64,${base64}` } : null
  } catch {
    return null
  }
}

/** Asks the app to start a session (see MobileStart): its id, or why it could not. */
export async function startPhoneSession(start: MobileStart): Promise<{ ok: true; sessionId: string } | { ok: false; error: string }> {
  try {
    const res = await phoneFetch('/api/new', { method: 'POST', headers: headers(true), body: JSON.stringify(start) })
    const body = (await res.json().catch(() => null)) as { ok?: boolean; sessionId?: string; error?: string } | null
    return res.ok && body?.ok && body.sessionId ? { ok: true, sessionId: body.sessionId } : { ok: false, error: body?.error ?? '' }
  } catch {
    return { ok: false, error: '' }
  }
}

/** Reads a stream of JSON lines, one object at a time, until it ends or is let go. */
async function readLines(res: Response, take: (message: Record<string, unknown>) => void): Promise<void> {
  if (!res.body) return
  const reader = res.body.pipeThrough(new TextDecoderStream()).getReader()
  let buffer = ''
  for (;;) {
    const { value, done } = await reader.read()
    if (done) return
    buffer += value
    let at: number
    while ((at = buffer.indexOf('\n')) >= 0) {
      const line = buffer.slice(0, at)
      buffer = buffer.slice(at + 1)
      if (line.trim()) take(JSON.parse(line) as Record<string, unknown>)
    }
  }
}

// --- What the sessions are doing, from the app's stream (see main.tsx) -------------------------------

const statuses = new Map<string, SessionStatus>()

export function setPhoneStatuses(list: readonly { id: string; status: SessionStatus }[]): void {
  statuses.clear()
  for (const s of list) statuses.set(s.id, s.status)
}

// --- Approvals, from the app's stream -----------------------------------------------------------------

const approvals = new Map<string, ApprovalRequest>()
const requestListeners = new Set<(request: ApprovalRequest) => void>()
const clearedListeners = new Set<(id: string, sessionId: string) => void>()

/** What the app's stream says of approvals: those open now, one opened, or one answered. */
export function takeApprovalEvent(message: Record<string, unknown>): void {
  if (message.kind === 'approvals' && Array.isArray(message.approvals)) {
    for (const r of approvals.values()) for (const l of clearedListeners) l(r.id, r.sessionId)
    approvals.clear()
    for (const r of message.approvals as ApprovalRequest[]) {
      approvals.set(r.id, r)
      for (const l of requestListeners) l(r)
    }
  } else if (message.kind === 'approval' && message.request) {
    const r = message.request as ApprovalRequest
    approvals.set(r.id, r)
    for (const l of requestListeners) l(r)
  } else if (message.kind === 'approval-cleared' && typeof message.id === 'string' && typeof message.sessionId === 'string') {
    approvals.delete(message.id)
    for (const l of clearedListeners) l(message.id, message.sessionId)
  }
}

// --- Chats: each followed on a stream of its own ------------------------------------------------------

type ChatListener = (sessionId: string, entries: ChatEntry[], reset: boolean, at: number) => void
const chatListeners = new Set<ChatListener>()
const chatStreams = new Map<string, AbortController>()

function followChat(sessionId: string, from: number): void {
  chatStreams.get(sessionId)?.abort()
  const abort = new AbortController()
  chatStreams.set(sessionId, abort)
  let at = from
  void (async () => {
    // Followed again after a break, from where it got to.
    for (let wait = 1000; !abort.signal.aborted; wait = Math.min(wait * 2, 15_000)) {
      try {
        const res = await phoneFetch(`/api/chat?session=${encodeURIComponent(sessionId)}&from=${at}`, { headers: headers(), signal: abort.signal })
        if (res.ok) {
          wait = 1000
          await readLines(res, (m) => {
            if (m.kind !== 'entries') return
            at = typeof m.at === 'number' ? m.at : at
            for (const l of chatListeners) l(sessionId, (m.entries as ChatEntry[]) ?? [], m.reset === true, at)
          })
        }
      } catch {
        // Gone for a moment (the phone asleep, the app restarting): followed again below.
      }
      if (abort.signal.aborted) return
      await new Promise((r) => setTimeout(r, wait))
    }
  })()
}

// --- What a session's terminal is asked, done by the app -------------------------------------------------

function act(sessionId: string, what: MobileAct): void {
  void post('/api/act', { session: sessionId, act: what })
}

setChatTerminal({
  remote: true,
  addPhoto: (file) => phonePhoto(file, sendPhoto),
  // A photo's "path" here is the id sendPhoto gave it.
  sendMessage: (sessionId, text, _vendor, attachments = []) => {
    const photos = attachments.filter((a) => a.image).map((a) => a.path)
    if (!text.trim() && !photos.length) return false
    // Words alone are sent and forgotten; with photos the answer is waited for (one the app no longer
    // has is not sent without it), so the box keeps what it holds when it was not sent.
    if (!photos.length) {
      act(sessionId, { kind: 'message', text })
      return true
    }
    return post('/api/act', { session: sessionId, act: { kind: 'message', text, photos } }).then((answer) => answer?.ok === true)
  },
  statusOf: (sessionId) => statuses.get(sessionId) ?? 'not-started',
  sendEscape: (sessionId) => act(sessionId, { kind: 'escape' }),
  typeKeys: (sessionId, steps) => {
    act(sessionId, { kind: 'keys', steps: [...steps] })
    return true
  },
  // The screen is drawn on the computer, not here.
  screenLines: () => [],
  approvalAnswered: () => {},
  exitError: () => undefined,
})

// --- window.oyakata, as far as the chat goes -------------------------------------------------------------

const known: Record<string, unknown> = {
  platform: 'web',
  languageOverride: '',
  watchChat: async (sessionId: string, _vendor: string, _vendorSessionId: string, from?: number) => {
    followChat(sessionId, typeof from === 'number' ? from : 0)
    return true
  },
  unwatchChat: (sessionId: string) => {
    chatStreams.get(sessionId)?.abort()
    chatStreams.delete(sessionId)
  },
  onChatEntries: (listener: ChatListener) => {
    chatListeners.add(listener)
    return () => chatListeners.delete(listener)
  },
  pendingApprovals: async () => [...approvals.values()],
  lastAnswer: async (sessionId: string) => {
    const res = await phoneFetch(`/api/last?session=${encodeURIComponent(sessionId)}`, { headers: headers() })
    return res.ok ? ((await res.json()) as { text: string }).text : ''
  },
  onApprovalRequest: (listener: (request: ApprovalRequest) => void) => {
    requestListeners.add(listener)
    return () => requestListeners.delete(listener)
  },
  onApprovalCleared: (listener: (id: string, sessionId: string) => void) => {
    clearedListeners.add(listener)
    return () => clearedListeners.delete(listener)
  },
  answerApproval: async (id: string, answer: ApprovalAnswer) => (await post('/api/answer', { id, answer }))?.ok === true,
  setChatsShown: (sessionIds: string[]) => void post('/api/shown', { sessions: sessionIds }),
  copyText: (text: string) => void navigator.clipboard?.writeText(text).catch(() => {}),
  // Nothing on this phone is attached, opened or looked up on the computer.
  pickFiles: async () => [],
  pathForFile: () => '',
  saveAttachment: async () => null,
  draftAttachments: async () => [],
  addDraftAttachment: async () => null,
  removeDraftAttachments: async () => false,
  prepareDraftAttachment: async () => null,
  finishDraftSend: async () => {},
  onDraftAttachmentsChanged: () => () => {},
  imageFile: async () => null,
  chatEditorPath: async () => null,
  imagePreview: async () => null,
  openFile: async () => '',
  fileExists: async () => false,
  editors: async () => [],
  composerCommands: async () => [],
  composerFiles: async () => [],
  findFileContents: async () => ({ matches: [], partial: false }),
  watchFolder: async () => undefined,
  unwatchFolder: () => undefined,
}

/** Installs what stands in for the app's bridge on the phone's page. */
export function installPhoneBridge(): void {
  ;(window as unknown as { oyakata: unknown }).oyakata = new Proxy(known, {
    get(target, prop) {
      if (typeof prop !== 'string') return undefined
      if (prop in target) return target[prop]
      // Anything else: a listener that hears nothing, or a call that gives nothing.
      if (/^on[A-Z]/.test(prop)) return () => () => {}
      return () => Promise.resolve(null)
    },
  })
}
