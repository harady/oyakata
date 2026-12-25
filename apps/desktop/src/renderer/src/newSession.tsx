// The New session page: what a pane shows while a session is being set up.
//
// A page in the pane, with a message box at the bottom and the model and
// permission chips under it. The agent is picked from a list, a plain shell
// included. Enter starts in the preferred view and Ctrl+Enter in the other.
// The first message, if any, is sent once the agent has started, with any files
// dropped on the page or pasted into the box, as in the chat.

import { useCallback, useEffect, useRef, useState, type ClipboardEvent, type KeyboardEvent } from 'react'
import {
  keysForPlatform,
  commandKey,
  recentFolderKey,
  parentFolder,
  type SetupStep,
  folderName,
  worktreeLabel,
  isScratchFolder,
  canStartAsChat,
  chatTakesFolders,
  cleanCommitId,
  newSessionView,
  hasLaunchOptions,
  isFolderIn,
  pullRequestAsked,
  allVendors,
  setupUrlIn,
  vendorById,
  vendorProgram,
  seenText,
  askingPermission,
  filesNamedIn,
  worktreeNameFrom,
  type AgentReadiness,
  type LaunchOptions,
  type Machine,
  parsePlace,
  placePlatform,
  placeText,
  type PullRequestToWorkOn,
  githubWorkItem,
  type Session,
  type SessionView,
  type VendorId,
  sameAccountFolder,
  type VendorAccount,
  setupLine,
  acpCommandLine,
} from '@oyakata/core'
import { ApiKeyNote } from './apiKeyNote'
import { ChipMenu, MenuItem, MenuList, SessionOptionsChips, useAgentCheck, useAgentUpdate } from './agents'
import { AgentMark, BranchIcon } from './agentMark'
import { openFile } from './files'
import { machineOf } from './moveSends'
import { AttachmentList, namedImage, useAttachments, useFileDrop, type PendingAttachment } from './attachments'
import { CloneFromUrl } from './cloneFromUrl'
import { FarFolder, farFolderLabel, notInWslText, wslFolder, type WslFolder } from './farFolder'
import type { OpenedSessionLink } from '../../shared/openedSessionLink'
import { useHalfPane } from './halfPane'
import { useMissingGitHint } from './gitHead'
import { nameInside, useRepositoriesInside } from './appHooks/useRepositoriesInside'
import { FolderTrustQuestion, trustWords } from './folderTrustPath'
import { currentLanguage, t } from './i18n'
import { useSendWithModifierEnter } from './sendKeyChoice'
import { MissingAgentNote, useMissingAgent, missingMessage } from './missingAgent'
import { macSignInText, useOnMac } from './onMac'

/** No lookup: a chat that starts the same program as the terminal is looked for once, as the terminal. */
const noLookup = async (): Promise<boolean> => false
import { hasNewSessionReference, keepNewSession, keptNewSession, newSessionItem, newSessionLink, newSessionPullRequest, newSessionScratch, newSessionText, saveNewSessionItem, saveNewSessionScratch, saveNewSessionText, setNewSessionReference } from './newSessionKept'
import { PickerList, usePicker } from './composerPicker'
import { useItems } from './items'
import { withoutItemDone } from './itemFirstMessage'
import { TOGETHER_MAX } from './togetherLayout'
import { untrustedNote } from './worktreeSetupBar'
import type { StartingPoints, WorktreeList } from '../../shared/api'

export interface DraftWorktreeAttempt {
  creating: boolean
  /** Its worktree is made once those of the sessions started before it with the same message are ready. */
  waits?: true
  error?: string
  /** What is to be trusted before the worktree is made, or before the terminal of `terminal` starts, for a session in `folder`. */
  trust?: { root: string; folder: string; terminal?: VendorId }
  /** The pull request from a fork to be trusted before that, for a session in `folder`; `root`: the repository just trusted. */
  trustPullRequest?: { number: number; title: string; url: string; author?: string; head?: string; changed?: true; folder: string; root?: string }
  message: string
  view: SessionView
  attachments: readonly PendingAttachment[]
  choice?: WorktreeChoiceValue
}

/** What the person just said they trust: a repository, or a pull request from a fork at the commit they were asked about. */
export interface JustTrusted {
  root?: string
  pullRequest?: { url: string; head?: string }
}

export function NewSessionPage(props: {
  worktreeDraft?: { name: string }
  session: Session
  attempt?: DraftWorktreeAttempt
  /** How the settings have an agent start. */
  defaultView: (vendor: VendorId) => SessionView
  defaultAgent: VendorId
  /** Folders of earlier sessions, most recent first. */
  folders: string[]
  /** The other folders of the project a folder is, which its agent is given too. */
  otherFoldersOf: (folder: string) => string[]
  commandFor: (vendor: VendorId) => string
  /** Whether an agent is in the list (one found here and not used can be left out in the settings). */
  shownFor: (vendor: VendorId) => boolean
  onPickVendor: (vendor: VendorId) => void
  onSetDefaultAgent: (vendor: VendorId) => void
  onPickFolder: (cwd: string) => void
  onOptions: (launch: LaunchOptions) => void
  /** The chosen agent's accounts beside its usual one (see core's accounts.ts), and choosing one (null: the usual one). */
  accounts: readonly VendorAccount[]
  onPickAccount: (account: VendorAccount | null) => void
  /** The accounts of another agent the message also goes to, and the one it would start with here. */
  accountsOf: (vendor: VendorId) => { accounts: readonly VendorAccount[]; offered?: VendorAccount }
  /** Starts the session; resolves to why it could not (its worktree could not be made), or null. */
  onStart: (message: string, view: SessionView, attachments: readonly PendingAttachment[], useWorktree: boolean, choice?: WorktreeChoiceValue, trusted?: JustTrusted) => Promise<string | null>
  /** Starts it as a chat, and one for each of `others` with the same message, each in a new worktree; resolves as onStart. */
  onStartTogether: (others: readonly VendorId[], message: string, attachments: readonly PendingAttachment[], choice?: WorktreeChoiceValue, trusted?: JustTrusted) => Promise<string | null>
  onToggleWorktree: (on: boolean) => void
  onSetup: (step: SetupStep) => void
  /** The agent was asked, and is installed (signed in too, when 'ready'). */
  onAgentFound: (readiness: AgentReadiness) => void
  /** Opens the settings where the chosen agent's command is set. */
  onAgentSettings: () => void
  /** Opens a terminal beside the page with a command typed, which the person enters. */
  onTerminal: (title: string, line: string) => void
}) {
  const { session, attempt } = props
  const [defaultMenu, setDefaultMenu] = useState<{ vendor: VendorId; anchor: HTMLButtonElement } | null>(null)
  const account = session.account?.folder
  const command = props.commandFor(session.vendor)
  const program = useMissingAgent(session.vendor, command)
  // Each agent's checks asked again and answered, so its row and its next step read the new answer
  // (whichever agent is chosen by then), and the agents asked again and not yet answered.
  const [checkedAgain, setCheckedAgain] = useState<Partial<Record<VendorId, number>>>({})
  const [checkingAgain, setCheckingAgain] = useState<ReadonlySet<VendorId>>(new Set())
  const checkAgain = async () => {
    const vendor = session.vendor
    setCheckingAgain((s) => new Set(s).add(vendor))
    try {
      if (hasLaunchOptions(vendor)) {
        await window.oyakata.checkAgent(vendor, command, true, undefined, true, account).catch(() => undefined)
        program.reread()
      } else {
        await program.check(true)
      }
      // A chat that starts another program looks for that one again too.
      if (ownChat) await chatProgram.check(true)
    } finally {
      setCheckingAgain((s) => {
        const next = new Set(s)
        next.delete(vendor)
        return next
      })
      setCheckedAgain((c) => ({ ...c, [vendor]: (c[vendor] ?? 0) + 1 }))
      // The agent may be one of those listed as not installed: the list is looked at again too.
      findExtrasAgain()
    }
  }
  const place = session.cwd ? parsePlace(session.cwd) : null
  const there = place?.machine ?? null
  const windowsThere = !!there && placePlatform(session.cwd, '') === 'win32'
  const chat = canStartAsChat(session.vendor)
  const primaryView = chat ? newSessionView(undefined, session.vendor, props.defaultView(session.vendor)) : 'terminal'
  const alternateView = primaryView === 'chat' ? 'terminal' : 'chat'
  // A chat may start another program than the terminal (an agent of one's own with a chat command):
  // each button looks for the one it starts.
  const chatCommand = acpCommandLine(session.vendor, command)?.command
  const ownChat = !!chatCommand && chatCommand !== command
  const chatProgram = useMissingAgent(session.vendor, chatCommand ?? command, ownChat ? undefined : noLookup)
  const programFor = (view: SessionView) => (view === 'chat' && ownChat ? chatProgram : program)
  // Only a fresh program lookup can block a start. The sign-in answer may predate installation.
  // On another machine, whether the program is here says nothing.
  const missing = !there && programFor(primaryView).missing
  // Either way's program, when only the other way's is missing (see the Check again beside it).
  const someMissing = missing || (!there && chat && programFor(alternateView).missing)
  // Chosen though not installed, and installed in a terminal meanwhile: coming back to the window
  // looks again (not more than every ten seconds), as the note's Check again does.
  const checkAgainRef = useRef(checkAgain)
  checkAgainRef.current = checkAgain
  const lastFocusCheck = useRef(0)
  useEffect(() => {
    if (!someMissing) return
    const onFocus = () => {
      if (Date.now() - lastFocusCheck.current < 10_000) return
      lastFocusCheck.current = Date.now()
      void checkAgainRef.current()
    }
    window.addEventListener('focus', onFocus)
    return () => window.removeEventListener('focus', onFocus)
  }, [someMissing])
  // As it was left, when another tab was shown in its place meanwhile.
  const [left] = useState(() => keptNewSession(session.id))
  const [text, setTextShown] = useState(() => newSessionText(session.id) ?? attempt?.message ?? '')
  const [referenced, setReferenced] = useState(() => hasNewSessionReference(session.id))
  const setText = (value: string) => {
    if (referenced && !value) {
      setReferenced(false)
      setNewSessionReference(session.id, false)
    }
    setTextShown(value)
    saveNewSessionText(session.id, value)
  }
  // Opened from an item: the session is linked to it when it starts (see draftStart.ts).
  const [itemNumber, setItemNumber] = useState(() => newSessionItem(session.id))
  // Opened from a link outside the app: its message is not the person's own.
  const [link] = useState(() => newSessionLink(session.id))
  const item = useItems().find((i) => i.n === itemNumber)
  const ref = useRef<HTMLTextAreaElement>(null)
  const label = vendorById(session.vendor).label
  const viewLabel = (view: SessionView) => view === 'chat' ? t('Start chat') : t('Start in the terminal')
  const shell = session.vendor === 'shell'
  const [madeScratch, setMadeScratch] = useState(() => newSessionScratch(session.id))
  const [makingScratch, setMakingScratch] = useState(false)
  const scratchSelected = !!madeScratch && session.cwd === madeScratch
  // A folder carried over from another session must never be shared.
  const carriedScratch = !!session.cwd && isScratchFolder(session.cwd) && !scratchSelected
  const folderReady = !!session.cwd && !carriedScratch
  const ready = folderReady && !missing
  const [folderQuery, setFolderQuery] = useState('')
  const [cloning, setCloning] = useState(false)
  const [picksFar, setPicksFar] = useState<boolean | WslFolder>(false)
  // A folder chosen in the system's dialog that no session can run in, and why.
  const [notTaken, setNotTaken] = useState<string | null>(null)
  useEffect(() => setNotTaken(null), [session.cwd, picksFar])
  const asSearchText = (path: string) => path.replace(/\\/g, '/').toLowerCase()
  const folderNeedle = asSearchText(folderQuery.trim())
  // Files for the agent to start with. A plain shell takes none (a pasted path would run as a
  // command): files given to it are refused, and said so.
  const { attachments, loading, addFiles, remove } = useAttachments(left?.attachments ?? attempt?.attachments)
  const [refused, setRefused] = useState(false)
  const takeFiles = (files: File[]) => {
    if (shell) setRefused(true)
    else addFiles(files)
  }
  const { dropping, handlers: dropHandlers } = useFileDrop(takeFiles)
  // A folder of this computer is not on the machine the session is to run on.
  const runsOn = machineOf(session.cwd ?? '')
  const folderNotThere = runsOn && !shell ? attachments.find((a) => a.folder) : undefined
  const files = shell ? [] : runsOn ? attachments.filter((a) => !a.folder) : attachments
  useEffect(() => {
    if (!shell) setRefused(false)
  }, [shell])
  // Started while a pasted image is still being saved: it starts once the file is in.
  const [queued, setQueued] = useState<SessionView | null>(null)
  // A worktree is offered for a folder in a git repository: a new one, or one there already
  // (undefined while that is being found out, null outside git).
  const [trees, setTrees] = useState<WorktreeList | null | undefined>(undefined)
  // The folder's machine is not connected, so they are not known: 'connecting' once the person has it connected here.
  const [apart, setApart] = useState<boolean | 'connecting'>(false)
  const listed = useRef(0)
  const listTrees = useCallback((cwd: string | undefined, clear: boolean) => {
    const asked = ++listed.current
    if (clear) {
      setTrees(cwd ? undefined : null)
      setApart(false)
    }
    if (cwd) void window.oyakata.listWorktrees(cwd).then((list) => {
      if (asked !== listed.current) return
      setTrees(list)
      setApart(false)
    }, () => asked === listed.current && setApart((was) => was || true))
  }, [])
  useEffect(() => listTrees(session.cwd, true), [session.cwd, listTrees])
  const elsewhere = !!there
  useEffect(() => (elsewhere ? window.oyakata.onFoldersElsewhere(() => listTrees(session.cwd, false)) : undefined), [elsewhere, session.cwd, listTrees])
  const connectThere = async (machine: Machine) => {
    setApart('connecting')
    const answer = await window.oyakata.connectMachine(machine, false).catch(() => null)
    setApart((was) => was && true)
    // What it needs, or why it cannot be reached, is said where a machine is chosen.
    if (answer?.ok) listTrees(session.cwd, false)
    else setPicksFar(true)
  }
  // A new worktree's name and starting point, as chosen in its menu (unset: chosen for it).
  // One chosen for another folder, or before a name was asked for, is not taken up again.
  const leftChoice = left?.cwd === session.cwd && left.worktreeDraft === props.worktreeDraft ? left.choice : undefined
  // Opened from a pull request: on its branch, while it is in that repository.
  const [forPullRequest] = useState(() => newSessionPullRequest(session.id))
  const pullRequestChoice: WorktreeChoiceValue | undefined = forPullRequest && forPullRequest.root === session.cwd ? { name: '', from: '', mode: 'pullRequest', pullRequest: forPullRequest.url } : undefined
  const [choice, setChoice] = useState<WorktreeChoiceValue>(leftChoice ?? attempt?.choice ?? pullRequestChoice ?? { name: props.worktreeDraft?.name ?? '', from: '' })
  const seededChoice = useRef(props.worktreeDraft)
  const [points, setPoints] = useState<StartingPoints | null>(null)
  const choiceFolder = useRef(session.cwd)
  useEffect(() => {
    if (choiceFolder.current === session.cwd) return
    choiceFolder.current = session.cwd
    setChoice({ name: '', from: '' })
    setPoints(null)
  }, [session.cwd])
  useEffect(() => {
    if (seededChoice.current === props.worktreeDraft) return
    seededChoice.current = props.worktreeDraft
    if (props.worktreeDraft) setChoice({ name: props.worktreeDraft.name, from: '' })
  }, [props.worktreeDraft])
  // The other agents that get the same message, in the order chosen.
  const [alsoChosen, setAlsoChosen] = useState<readonly VendorId[]>(left?.also ?? [])
  useEffect(
    () => keepNewSession(session.id, { attachments, choice, cwd: session.cwd, worktreeDraft: props.worktreeDraft, also: alsoChosen }),
    [session.id, attachments, choice, session.cwd, props.worktreeDraft, alsoChosen],
  )
  const listPoints = () => {
    if (session.cwd) void window.oyakata.worktreeStartingPoints(session.cwd).then(setPoints, () => undefined)
  }
  const repository = trees === undefined ? undefined : (trees?.root ?? null)
  const gitHint = useMissingGitHint(!!session.cwd && !there && repository === null)
  // A folder that only holds repositories has no worktree of its own: the menu says so and leads to one that has.
  const { [session.cwd]: inside = [] } = useRepositoriesInside(repository === null && session.cwd && !there ? [session.cwd] : [], true, false)
  const worktree = Boolean(session.useWorktree) && typeof repository === 'string'
  // A folder outside git switches it off: it would read as off, yet be tried on starting.
  const { useWorktree } = session
  const { onToggleWorktree } = props
  useEffect(() => {
    if (repository === null && useWorktree) onToggleWorktree(false)
  }, [repository, useWorktree, onToggleWorktree])
  const onPullRequest = worktree && choice.mode === 'pullRequest' && choice.pullRequest === forPullRequest?.url ? forPullRequest : undefined
  // Several agents get one message only where each has a worktree of its own, made for it from one
  // starting point: they would undo each other's changes in one folder. On this computer, for now.
  // Nor for a link's message: the others would start in the modes the person has them in.
  const canGoTogether = !link && chat && !there && !missing && typeof repository === 'string' && !choice.mode && !forPullRequest
  const also = canGoTogether && worktree ? alsoChosen.filter((v) => v !== session.vendor) : []
  // With several there is no chip to say it: the account of each agent that has more than one.
  const alsoAccounts = also.length === 0 ? '' : [session.vendor, ...also].flatMap((v) => {
    const { accounts, offered } = v === session.vendor ? { accounts: props.accounts, offered: session.account } : props.accountsOf(v)
    return accounts.length || offered ? [`${vendorById(v).label}: ${offered?.name ?? t('Default account')}`] : []
  }).join(' · ')
  const toggleAlso = (vendor: VendorId) => {
    if (also.includes(vendor)) return setAlsoChosen(also.filter((v) => v !== vendor))
    if (inTree && trees) props.onPickFolder(trees.root)
    if (!worktree) props.onToggleWorktree(true)
    setAlsoChosen([...also, vendor])
  }
  // The worktree there already that the chosen folder is in, if any.
  const inTree = !worktree && session.cwd ? trees?.worktrees.find((w) => isFolderIn(session.cwd, w.path)) : undefined
  // A worktree's folder is listed as its repository's main folder (the worktree itself is chosen
  // in the worktree menu below).
  const shownFolder = inTree && trees ? trees.root : session.cwd
  // Where this app's own history has few folders, those the agents' recent conversations began in
  // (still there, read only) follow, up to RECENT_FOLDERS in all, so a first session is not left
  // with an empty list.
  const [agentFolders, setAgentFolders] = useState<readonly string[]>([])
  const haveFew = props.folders.length < RECENT_FOLDERS
  useEffect(() => {
    if (!haveFew) return
    let live = true
    void window.oyakata.recentAgentFolders().then((list) => live && setAgentFolders(list)).catch(() => undefined)
    return () => {
      live = false
    }
  }, [haveFew])
  // A project-less session's own folder is not a place to pick again.
  const ownFolders = (haveFew ? withAgentFolders(props.folders, agentFolders, RECENT_FOLDERS) : props.folders).filter((f) => !isScratchFolder(f))
  const folders = shownFolder && !isScratchFolder(shownFolder) && !ownFolders.includes(shownFolder) ? [shownFolder, ...ownFolders] : ownFolders
  const { onPickFolder: pickFolderProp } = props
  const swapFolder = ownFolders[0]
  useEffect(() => {
    if (carriedScratch && swapFolder) pickFolderProp(swapFolder)
  }, [carriedScratch, swapFolder, pickFolderProp])
  // Chosen from the list, by click or by Enter in the search: the folder already chosen through
  // its worktree stays on that worktree.
  const pickListedFolder = (f: string | undefined) => {
    if (f && !(inTree && f === shownFolder)) props.onPickFolder(f)
    setFolderQuery('')
  }
  const matchingFolders = folders.filter((folder) => asSearchText(folder).includes(folderNeedle))
  // Making the worktree takes a moment (the default branch is fetched first).
  const [starting, setStarting] = useState(false)
  const picker = usePicker(session, text, (next) => {
    setNewSessionReference(session.id, true)
    setReferenced(true)
    setText(next)
  }, ref, false, undefined, shell || there || !folderReady || starting ? 'off' : 'references')
  const [failed, setFailed] = useState<string | null>(null)
  const failure = failed ?? attempt?.error

  useHalfPane(ref, !attempt?.creating)
  useEffect(() => {
    // An Enter meant for elsewhere must not start what a link brought.
    if (!attempt?.creating && !link) ref.current?.focus()
  }, [attempt?.creating, link])

  // A new worktree asked for, and whether the folder is in git still being found out: starting waits.
  const checking = Boolean(session.useWorktree) && repository === undefined
  const start = (view: SessionView, trusted?: JustTrusted) => {
    if (!folderReady || starting || attempt?.creating) return
    if (checking || (loading && !shell)) return setQueued(view)
    setFailed(null)
    setStarting(true)
    // Several start as chats, however this agent alone would.
    void (there ? Promise.resolve(false) : programFor(also.length ? 'chat' : view).check()).then((absent) => absent ? null
      : also.length ? props.onStartTogether(also, text, files, choice, trusted)
        : props.onStart(text, view, files, worktree, worktree ? choice : undefined, trusted)).then((error) => {
      setStarting(false)
      if (error) setFailed(error)
    })
  }
  useEffect(() => {
    if (queued === null || loading || checking) return
    setQueued(null)
    start(queued)
  })
  const modifierSends = useSendWithModifierEnter()
  const onKeyDown = (e: KeyboardEvent<HTMLTextAreaElement>) => {
    if (picker.onKeyDown(e)) return
    // Enter while composing Japanese (or any IME) confirms the conversion; it must not start.
    if (e.key !== 'Enter' || e.shiftKey || e.nativeEvent.isComposing || e.keyCode === 229) return
    // With Ctrl+Enter (Cmd+Enter on macOS) sending, Enter alone is a new line, and Ctrl+Alt+Enter
    // starts the other view, as Ctrl+Enter does otherwise.
    if (modifierSends && !commandKey(e)) return
    e.preventDefault()
    start(chat && !also.length && (modifierSends ? e.altKey : commandKey(e)) ? alternateView : primaryView)
  }
  // A screenshot or a copied file pasted into the box is attached, not pasted as text.
  const onPaste = (e: ClipboardEvent<HTMLTextAreaElement>) => {
    const pasted = Array.from(e.clipboardData.files)
    if (!pasted.length) return
    e.preventDefault()
    takeFiles(pasted)
  }
  const startWithoutProject = () => {
    if (scratchSelected || makingScratch) return
    if (madeScratch) return pickListedFolder(madeScratch)
    setMakingScratch(true)
    void window.oyakata.createScratchFolder().then((p) => {
      setMadeScratch(p)
      saveNewSessionScratch(session.id, p)
      pickListedFolder(p)
    }).catch(() => undefined).finally(() => setMakingScratch(false))
  }
  const chooseFolder = () => void window.oyakata.pickFolder().then(async (p) => {
    if (!p) return
    const wsl = await wslFolder(p)
    setNotTaken(typeof wsl === 'string' ? notInWslText(wsl) : null)
    if (typeof wsl === 'string') return
    if (wsl) {
      setCloning(false)
      return setPicksFar(wsl)
    }
    props.onPickFolder(p)
    setFolderQuery('')
  })
  const { found: foundExtras, again: findExtrasAgain } = useFoundExtras(props.commandFor)
  const missingExtras = foundExtras ? allVendors().filter((v) => v.extra && !foundExtras.has(v.id) && v.id !== session.vendor) : []

  if (attempt?.waits) {
    return <div className="new-page worktree-creating" role="status"><AgentMark vendor={session.vendor} size={16} />{t('{agent} starts once the one before it is ready.', { agent: label })}</div>
  }
  if (attempt?.creating) {
    return <div className="new-page worktree-creating" role="status"><BranchIcon />{t('Creating a worktree…')}</div>
  }

  return (
    <div className={`new-page${dropping ? ' dropping' : ''}`} data-session-id={session.id} {...dropHandlers}>
      <div className="new-scroll">
        <div className="new-picks">
          <h2 className="new-guidance">{t('Pick an agent and a folder to start.')}</h2>
          <section className="new-card" aria-label={t('Agent')}>
            <h3>{t('Agent')}</h3>
            <div className="pick-list" role="radiogroup" aria-label={t('Agent')}>
              {/* Those left out in the settings are not listed (unless chosen already). */}
              {allVendors().filter((v) => !((link || referenced) && v.id === 'shell') && (((!v.extra || foundExtras?.has(v.id)) && props.shownFor(v.id)) || v.id === session.vendor)).map((v) => (
                <AgentOption
                  key={`${v.id} ${checkedAgain[v.id] ?? 0}`}
                  vendor={v.id}
                  command={props.commandFor(v.id)}
                  account={v.id === session.vendor ? account : undefined}
                  checked={v.id === session.vendor}
                  isDefault={v.id === props.defaultAgent}
                  elsewhere={!!there}
                  onPick={() => {
                    setAlsoChosen([])
                    props.onPickVendor(v.id)
                  }}
                  onMenu={(anchor) => setDefaultMenu({ vendor: v.id, anchor })}
                  also={canGoTogether && v.id !== session.vendor && canStartAsChat(v.id)
                    ? { on: also.includes(v.id), full: also.length + 1 >= TOGETHER_MAX, toggle: () => toggleAlso(v.id) }
                    : undefined}
                />
              ))}
            </div>
            {/* For a folder on another machine, what its agent needs there is said under the folder. */}
            {!there && <AgentNextStep
              key={`${session.vendor} ${props.commandFor(session.vendor)} ${account ?? ''} ${checkedAgain[session.vendor] ?? 0}`}
              vendor={session.vendor}
              command={command}
              account={account}
              missing={missing}
              checking={checkingAgain.has(session.vendor)}
              checkedAgain={!!checkedAgain[session.vendor]}
              onCheckAgain={checkAgain}
              onSetup={props.onSetup}
              onAgentFound={props.onAgentFound}
              onSettings={props.onAgentSettings}
            />}
            {/* Other well-known agents not found here, out of the way: a long list would only be in the way. */}
            {missingExtras.length > 0 && (
              <details className="other-agents">
                <summary>{t('Other agents')}</summary>
                <ul>
                  {missingExtras.map((v) => (
                    <li key={v.id}>
                      <button type="button" className="pick-item agent missing" title={t('Runs {command}', { command: props.commandFor(v.id) })} onClick={() => props.onPickVendor(v.id)}>
                        <AgentMark vendor={v.id} size={16} />
                        <span className="pi-text">
                          <span className="pi-label">{v.label}</span>
                        </span>
                        {!there && <span className="pi-hint">{t('Not installed')}</span>}
                      </button>
                    </li>
                  ))}
                </ul>
              </details>
            )}
          </section>
          {defaultMenu && (
            <DefaultAgentMenu anchor={defaultMenu.anchor} onClose={() => setDefaultMenu(null)} onPick={() => props.onSetDefaultAgent(defaultMenu.vendor)} />
          )}
          <section className="new-card" aria-label={t('Folder')}>
            <h3>{t('Folder')}</h3>
            {(folders.length > 1 || folderQuery) && (
              <input
                type="search"
                className="pick-filter"
                aria-label={t('Filter folders')}
                placeholder={t('Filter folders')}
                value={folderQuery}
                onChange={(e) => setFolderQuery(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key !== 'Enter' || e.nativeEvent.isComposing || e.keyCode === 229 || !folderNeedle || !matchingFolders[0]) return
                  e.preventDefault()
                  pickListedFolder(matchingFolders[0])
                }}
              />
            )}
            <div className="pick-list" role="radiogroup" aria-label={t('Folder')}>
              {matchingFolders.map((f) => {
                const far = parsePlace(f)
                return (
                <button
                  key={f}
                  className="pick-item"
                  role="radio"
                  aria-checked={f === shownFolder}
                  title={f}
                  onClick={() => pickListedFolder(f)}
                >
                  <span className="pi-text">
                    <span className="pi-label">{folderName(f)}</span>
                    {/* Cut at its start, and still read from left to right (its first slash too). */}
                    <span className="pi-detail"><bdi dir="ltr">{far?.path ?? f}</bdi></span>
                  </span>
                  {far?.machine && <span className="pi-hint">{far.machine.name}</span>}
                  {f === shownFolder && (
                    <span className="pi-check" aria-hidden="true">
                      ✓
                    </span>
                  )}
                </button>
                )
              })}
              {folderNeedle && matchingFolders.length === 0 && <p className="hint" role="status">{t('No matching folders')}</p>}
              <button className="pick-item more" role="radio" aria-checked={scratchSelected} disabled={makingScratch} onClick={startWithoutProject}>
                <span className="pi-text">
                  <span className="pi-label">{t('No project')}</span>
                  <span className="pi-detail">{t('A folder of its own, for a short talk')}</span>
                </span>
                {scratchSelected && <span className="pi-check" aria-hidden="true">✓</span>}
              </button>
              <button className="pick-item more" onClick={chooseFolder}>
                <span className="pi-text">
                  <span className="pi-label">{t('Choose a folder…')}</span>
                </span>
              </button>
              {notTaken && <p className="hint clone-error" role="alert">{notTaken}</p>}
              <button className="pick-item more" aria-expanded={cloning} onClick={() => { setCloning((open) => !open); setPicksFar(false) }}>
                <span className="pi-text">
                  <span className="pi-label">{t('Clone from URL…')}</span>
                </span>
              </button>
              {cloning && (
                <CloneFromUrl
                  startIn={parentFolder(folders[0])}
                  onClose={() => setCloning(false)}
                  onDone={(folder) => {
                    setCloning(false)
                    props.onPickFolder(folder)
                    setFolderQuery('')
                  }}
                />
              )}
              <button className="pick-item more" aria-expanded={!!picksFar} onClick={() => { setPicksFar((open) => !open); setCloning(false) }}>
                <span className="pi-text">
                  <span className="pi-label">{farFolderLabel()}</span>
                </span>
                <span className="pi-hint">{t('Beta')}</span>
              </button>
              {picksFar && (
                <FarFolder
                  key={picksFar === true ? '' : placeText(picksFar.machine, picksFar.path)}
                  start={picksFar === true ? undefined : picksFar}
                  onClose={() => setPicksFar(false)}
                  onDone={(folder) => {
                    setPicksFar(false)
                    props.onPickFolder(folder)
                    setFolderQuery('')
                  }}
                  onTerminal={props.onTerminal}
                />
              )}
            </div>
            {/* Beside the choice it is about; an agent that is not here has its own guidance above, so the two do not compete. */}
            {!shell && shownFolder && <OtherFolders folder={shownFolder} folders={props.otherFoldersOf(shownFolder)} agent={label} givable={primaryView !== 'chat' || chatTakesFolders(session.vendor)} worktree={worktree && !there} ownBranch={!choice.mode} />}
            {there && !shell && <FarAgentNote key={`${there.kind}:${there.name} ${session.vendor}`} machine={there} system={windowsThere ? 'win32' : 'linux'} vendor={session.vendor} onSetup={props.onSetup} onAgentFound={props.onAgentFound} />}
            {!folderReady && !missing && !picksFar && <p className="new-note" role="note">{t('Choose a folder to start in.')}</p>}
          </section>
        </div>
      </div>
      {dropping && (
        <div className="chat-drop" aria-hidden="true">
          {shell ? t('Files cannot be attached to a shell.') : t('Drop to attach')}
        </div>
      )}
      <div className="composer new-composer">
        {shell && (refused || attachments.length > 0) && (
          <div className="composer-note ask" role="status">
            {t('Files cannot be attached to a shell.')}
          </div>
        )}
        {runsOn && folderNotThere && (
          <div className="composer-note ask" role="status">
            {t('{file} is a folder. Only files can be sent to {machine}.', { file: folderNotThere.name, machine: runsOn.name })}
          </div>
        )}
        {attempt?.trust && attempt.trust.folder === session.cwd && (attempt.trust.terminal ? attempt.trust.terminal === session.vendor : worktree) && (
          <FolderTrustQuestion folder={attempt.trust.root} disabled={starting} onTrust={() => start(attempt.view, { root: attempt.trust?.root })}
            words={attempt.trust.terminal ? trustWords(session.vendor) : t('Agents read the instructions in this folder and can run what is in it. Trust it only if you know where it came from.')} />
        )}
        {attempt?.trustPullRequest && attempt.trustPullRequest.folder === session.cwd && worktree && choice.mode === 'pullRequest' && (
          <div className="composer-note folder-trust" role="alertdialog" aria-label={t('Trust this pull request?')}>
            <strong>{t('Do you trust the files in this pull request?')}</strong>
            {attempt.trustPullRequest.changed && <span>{t('It has changed since you answered.')}</span>}
            {/* Anyone can write a title: what would not be seen in it is spelled out. */}
            <span>#{attempt.trustPullRequest.number} {seenText(attempt.trustPullRequest.title)}{attempt.trustPullRequest.author && ` · @${attempt.trustPullRequest.author}`}{attempt.trustPullRequest.head && ` · ${attempt.trustPullRequest.head.slice(0, 7)}`}</span>
            <code className="folder-trust-path">{attempt.trustPullRequest.url}</code>
            <span>{t('It comes from a fork. Agents read the instructions on its branch and can run what is in it. Trust it only if you have looked at it or know who wrote it.')}</span>
            <button type="button" className="primary" disabled={starting} onClick={() => start(attempt.view, { root: attempt.trustPullRequest?.root, pullRequest: attempt.trustPullRequest })}>{t('Trust this pull request')}</button>
          </div>
        )}
        {failure && (
          <div className="composer-note ask">
            <span role="alert">{t('Could not create the worktree: {error}', { error: failure })}</span>
            {attempt?.error && worktree && (
              <button className="mini" disabled={starting} onClick={() => start(attempt.view)}>{t('Retry')}</button>
            )}
          </div>
        )}
        {item && (
          <div className="composer-note" role="note">
            <span>{t('Will be linked to item #{n}: {title}', { n: item.n, title: item.title })}</span>
            <button type="button" className="mini" onClick={() => {
              saveNewSessionItem(session.id, null)
              setText(withoutItemDone(text, item.n))
              setItemNumber(undefined)
              ref.current?.focus()
            }}>{t('Do not link')}</button>
          </div>
        )}
        {onPullRequest && (
          <div className="composer-note" role="note">
            <span>{t('Starts in a new worktree on the branch of pull request #{n}: {title}', { n: onPullRequest.number, title: seenText(onPullRequest.title) })}</span>
          </div>
        )}
        {also.length > 0 && (
          <div className="composer-note" role="status">
            <span>{t('Sends the same message to {count} agents. Each starts in a new worktree of its own, and uses its own plan or credit.', { count: also.length + 1 })}{alsoAccounts && <><br />{alsoAccounts}</>}</span>
          </div>
        )}
        {link && <LinkNote link={link} text={text} vendor={session.vendor} folderChosen={!!session.cwd} />}
        <ApiKeyNote text={text} onChange={(value) => { setText(value); ref.current?.focus() }} />
        <div className="composer-box">
          <PickerList picker={picker} />
          {/* Only pictures open here: a tab for a file would take this page's place, and what is typed with it. */}
          <AttachmentList attachments={files} onRemove={remove} onOpen={(a) => openFile(a.path)} canOpen={(a) => a.image || namedImage(a)} />
          <textarea
            ref={ref}
            rows={2}
            value={text}
            placeholder={shell ? t('A command to run (optional)') : t('Describe a task for {agent} (optional)', { agent: label })}
            aria-label={shell ? t('Command to run') : t('First message to {agent}', { agent: label })}
            onChange={(e) => { setText(e.target.value); picker.onCaret() }}
            onSelect={picker.onCaret}
            onKeyDown={onKeyDown}
            onPaste={onPaste}
          />
          <button
            className="primary start"
            disabled={!ready || starting}
            title={missing ? missingMessage(session.vendor) : ready ? undefined : t('Choose a folder first')}
            onClick={() => start(primaryView)}
          >
            {starting && worktree ? t('Creating a worktree…') : also.length ? t('Start {count} chats', { count: also.length + 1 }) : chat ? viewLabel(primaryView) : t('Start')} {!starting && <kbd>{modifierSends ? keysForPlatform('Ctrl+↵') : '↵'}</kbd>}
          </button>
        </div>
        <div className="new-foot">
          {chat && !also.length ? (
            <span className="new-alternate">
              <button className="link-button" disabled={!folderReady || (!there && programFor(alternateView).missing) || starting}
                title={!there && programFor(alternateView).missing ? missingMessage(session.vendor) : undefined} onClick={() => start(alternateView)}>
                {viewLabel(alternateView)} <kbd>{keysForPlatform(modifierSends ? 'Ctrl+Alt+↵' : 'Ctrl+↵')}</kbd>
              </button>
              {/* Only the other way's program is missing (an agent of one's own whose chat starts another one):
                  the note above says nothing, so it is looked for again from here once installed. */}
              {!missing && !there && programFor(alternateView).missing && (
                <button className="link-button" disabled={checkingAgain.has(session.vendor)} title={missingMessage(session.vendor)} onClick={() => void checkAgain()}>
                  {checkingAgain.has(session.vendor) ? t('Checking…') : t('Check again')}
                </button>
              )}
            </span>
          ) : (
            <span />
          )}
          <span className="new-chips">
            {/* With which of the agent's accounts: shown only once one was added in the settings. */}
            {!also.length && (props.accounts.length > 0 || session.account) && (
              <ChipMenu className={`account-chip ${session.account ? 'on' : ''}`} title={t('Account')} label={session.account?.name ?? t('Default account')}>
                {(close) => (
                  <MenuList>
                    {[null, ...props.accounts].map((a, i) => (
                      <MenuItem
                        key={a?.folder ?? ''}
                        label={a?.name ?? t('Default account')}
                        detail={a?.folder ?? t('The one {agent} uses outside Oyakata', { agent: label })}
                        digit={i + 1}
                        checked={sameAccountFolder(a?.folder, account)}
                        onPick={() => {
                          props.onPickAccount(a)
                          close()
                        }}
                      />
                    ))}
                  </MenuList>
                )}
              </ChipMenu>
            )}
            {/* Its own folder and branch, so agents working on one repository do not step on each other. */}
            <ChipMenu
              scrolls
              className={`worktree-chip ${worktree || inTree ? 'on' : ''}`}
              disabled={(!repository && !(repository === null && inside.length) && !(there && apart)) || starting}
              title={gitHint ?? (repository === null && !inside.length ? t('A worktree needs a folder in a git repository') : t('Worktree'))}
              label={
                <>
                  <BranchIcon /> {worktree ? t('New worktree') : inTree ? worktreeLabel(inTree) : t('Worktree')}
                </>
              }
              onOpen={() => {
                listTrees(session.cwd, false)
                listPoints()
              }}
            >
              {(close) =>
                there && !trees ? (
                  <MenuList>
                    <p className="hint worktree-elsewhere" role="note">{t('Not connected to {machine}, so its worktrees are not known.', { machine: there.name })}</p>
                    <MenuItem
                      label={apart === 'connecting' ? t('Connecting…') : t('Connect')}
                      unavailable={apart === 'connecting'}
                      digit={1}
                      onPick={() => void connectThere(there)}
                    />
                  </MenuList>
                ) : repository === null && inside.length ? (
                  <MenuList>
                    <p className="hint worktree-elsewhere" role="note">
                      {t('{folder} is in no git repository, so it gets no worktree. Start in one of its repositories instead. To use the others too, first add them to that one in Settings > Repository preferences > Other folders.', { folder: folderName(session.cwd) })}
                    </p>
                    {inside.map((path, i) => (
                      <MenuItem
                        key={path}
                        label={nameInside(path, session.cwd)}
                        detail={t('Start in this repository')}
                        digit={i + 1}
                        onPick={() => {
                          props.onPickFolder(path)
                          close()
                        }}
                      />
                    ))}
                  </MenuList>
                ) : trees && (
                  <MenuList>
                    <MenuItem
                      label={t('None')}
                      detail={t('In {repo} itself', { repo: folderName(trees.root) })}
                      digit={1}
                      checked={!worktree && !inTree}
                      onPick={() => {
                        if (inTree) props.onPickFolder(trees.root)
                        setAlsoChosen([])
                        props.onToggleWorktree(false)
                        close()
                      }}
                    />
                    <MenuItem
                      label={t('New worktree')}
                      detail={t('Its own folder and branch, created from the default branch')}
                      digit={2}
                      checked={worktree}
                      onPick={() => {
                        if (inTree) props.onPickFolder(trees.root)
                        props.onToggleWorktree(true)
                        // It stays open: the new worktree's name and starting point are chosen below.
                      }}
                    />
                    {worktree && <WorktreeChoice value={choice} points={points} folder={session.cwd} onChange={setChoice} />}
                    {trees.worktrees.length > 0 && <p className="menu-heading">{t('Existing worktrees')}</p>}
                    {trees.worktrees.map((w, i) => (
                      <MenuItem
                        key={w.path}
                        label={worktreeLabel(w)}
                        detail={w.branch || t('No branch (detached HEAD)')}
                        digit={i + 3}
                        checked={inTree?.path === w.path}
                        onPick={() => {
                          props.onToggleWorktree(false)
                          props.onPickFolder(w.path)
                          close()
                        }}
                      />
                    ))}
                  </MenuList>
                )
              }
            </ChipMenu>
            {!also.length && hasLaunchOptions(session.vendor) && (
              <SessionOptionsChips
                onUpdate={props.onSetup}
                session={session}
                status="not-started"
                startsAsChat={primaryView === 'chat'}
                command={props.commandFor(session.vendor)}
                onApply={(launch) => props.onOptions(launch)}
              />
            )}
          </span>
        </div>
      </div>
    </div>
  )
}

/** What the person is to know before starting a message that is not theirs. */
function LinkNote(props: { link: OpenedSessionLink; text: string; vendor: VendorId; folderChosen: boolean }) {
  const { link, vendor } = props
  const agent = vendorById(vendor).label
  const files = filesNamedIn(props.text)
  return (
    <div className="composer-note link-note" role="note">
      <span>{t('This message came from a link outside Oyakata. Read all of it before you start.')}</span>
      {link.cleaned && <span>{t('Characters that cannot be seen were taken out of it.')}</span>}
      {files.length > 0 && (
        <span>{t('Files it can make the agent read:')} {files.map((file) => <code key={file}>{file}</code>)}</span>
      )}
      {link.repo && !link.folder && !props.folderChosen && (
        <span>{t('The link is for {repo}, which is none of the projects you trust here. Choose a folder.', { repo: link.repo })}</span>
      )}
      {!askingPermission(vendor) && <span>{t('{agent} has no permission mode to choose here: it asks as its own settings say.', { agent })}</span>}
    </div>
  )
}

/**
 * Where the worktrees of a session in `folder` and of the project's `others` go side by side, and
 * which of the others `../` from them does not reach (see worktreesTogether in main). Null while it
 * is asked, and when `folder` is null.
 */
function useWorktreesTogether(folder: string | null, others: string[]): { base: string | null; apart: string[]; noTree: string[]; untrusted: string[] } | null {
  const [found, setFound] = useState<{ key: string; base: string | null; apart: string[]; noTree: string[]; untrusted: string[] } | null>(null)
  const key = folder === null ? '' : [folder, ...others].join('\n')
  useEffect(() => {
    if (folder === null || !others.length) return
    let gone = false
    void window.oyakata.worktreesTogether(folder, others).then((r) => { if (!gone) setFound({ key, ...r }) }, () => {})
    return () => { gone = true }
    // eslint-disable-next-line react-hooks/exhaustive-deps -- key holds folder and others
  }, [key])
  return found && found.key === key ? found : null
}

/** The project's other folders, under the one the session starts in. */
function OtherFolders(props: { folder: string; folders: string[]; agent: string; givable: boolean; worktree: boolean; ownBranch: boolean }) {
  const withTrees = props.givable && props.worktree && props.ownBranch
  const together = useWorktreesTogether(withTrees ? props.folder : null, props.folders)
  if (!props.folders.length) return null
  const folders = props.folders.map(folderName).join(', ')
  const apart = together?.apart.map(folderName).join(', ')
  const noTree = together?.noTree.map(folderName).join(', ')
  // Side by side, the worktrees are in a folder outside the repositories: never made without a word.
  const trees = !withTrees
    ? t('These are changed where they are: only the folder above gets a worktree.')
    : together?.base
      ? t('Those in a repository of their own get a worktree of the same name, side by side in a folder of its name in {place}.', { place: together.base })
      : t('Those in a repository of their own get a worktree of the same name.')
  return (
    <p className="hint new-other-folders" role="note" title={props.folders.join('\n')}>
      {props.givable ? t('Also works in: {folders}', { folders }) : t('A chat with {agent} cannot be given the project’s other folders: {folders}', { agent: props.agent, folders })}
      {props.givable && props.worktree && <><br />{trees}</>}
      {withTrees && apart && <><br />{t('From inside the worktrees, ../ does not reach {folders}: their worktrees cannot be put beside this one’s.', { folders: apart })}</>}
      {withTrees && noTree && <><br />{t('From inside the worktrees, ../ does not reach {folders}: they get no worktree.', { folders: noTree })}</>}
      {withTrees && !!together?.untrusted.length && <><br />{untrustedNote(together.untrusted)}</>}
    </p>
  )
}

/**
 * A new worktree's name and the branch or commit it starts from. Or a branch that
 * is there, to work on as it is (`branch`), or a GitHub pull request's (`pullRequest`, as typed).
 */
export interface WorktreeChoiceValue {
  name: string
  from: string
  commit?: string
  /** What the worktree is on, when not a new branch. */
  mode?: 'branch' | 'pullRequest'
  branch?: string
  pullRequest?: string
  githubLink?: string
}
/** The branches listed to start from, at most: more are found by searching. */
const LISTED_BRANCHES = 30

/**
 * A new worktree's branch, in the worktree menu below New worktree: a new one (its name, optional,
 * one is chosen; and its starting point, the remote's default branch unless a branch or commit is
 * picked), or one that is there, worked on as it is. Keys typed here stay here: the menu's own
 * keys (digits, arrows) do not take them.
 */
function WorktreeChoice(props: { value: WorktreeChoiceValue; points: StartingPoints | null; folder: string | undefined; onChange: (v: WorktreeChoiceValue) => void }) {
  const [query, setQuery] = useState('')
  const keep = (e: KeyboardEvent<HTMLInputElement>) => {
    if (e.key !== 'Escape') e.stopPropagation()
  }
  const plain = worktreeNameFrom(props.value.name)
  const onBranch = props.value.mode === 'branch'
  const invalidLink = !!props.value.githubLink?.trim() && !githubWorkItem(props.value.githubLink)
  const def = props.points?.default ?? null
  const chosen = onBranch ? (props.value.branch ?? null) : props.value.commit ? null : props.value.from || def
  // To work on as it is, only a branch no worktree has checked out (those are listed below, under
  // the worktrees there already); a remote's, when no worktree has its local branch of that name.
  const inUse = new Set(props.points?.inUse ?? [])
  const free = (b: string) => !inUse.has(b) && !inUse.has(b.replace(/^[\w.-]+\//, ''))
  const all = (props.points?.branches ?? []).filter((b) => !onBranch || free(b))
  const ordered = def && !onBranch ? [def, ...all.filter((b) => b !== def)] : all
  const search = query.trim().toLowerCase()
  const found = ordered.filter((b) => b.toLowerCase().includes(search)).slice(0, LISTED_BRANCHES)
  const typedCommit = onBranch ? undefined : cleanCommitId(search)
  const commit = typedCommit ?? (!onBranch && !search ? props.value.commit : undefined)
  const pick = (b: string) => props.onChange(onBranch ? { ...props.value, branch: b } : { ...props.value, from: b === def ? '' : b, commit: undefined })
  const pickCommit = (id: string) => props.onChange({ ...props.value, from: '', commit: id })
  const searchKeys = (e: KeyboardEvent<HTMLInputElement>) => {
    keep(e)
    if (typedCommit && e.key === 'Enter' && !e.nativeEvent.isComposing && e.keyCode !== 229) {
      e.preventDefault()
      pickCommit(typedCommit)
    }
  }
  return (
    <div className="worktree-choice" onMouseDown={(e) => e.stopPropagation()}>
      <div className="wc-mode" role="radiogroup" aria-label={t('Branch for this worktree')}>
        {([undefined, 'branch', 'pullRequest'] as const).map((mode) => (
          <button key={mode ?? 'new'} type="button" role="radio" aria-checked={props.value.mode === mode} className={props.value.mode === mode ? 'on' : ''} onClick={() => props.onChange({ ...props.value, mode })}>
            {mode === 'branch' ? t('Existing branch') : mode === 'pullRequest' ? t('Pull request') : t('New branch')}
          </button>
        ))}
      </div>
      {props.value.mode === 'pullRequest' ? (
        <PullRequestChoice folder={props.folder} text={props.value.pullRequest ?? ''} onText={(text) => props.onChange({ ...props.value, pullRequest: text })} keep={keep} />
      ) : (
        <>
      {onBranch ? (
        <p className="wc-hint">{t('New commits go on this branch. The branch stays when the session is removed.')}</p>
      ) : (
        <>
      <label className="wc-field">
        <span className="wc-label">{t('Name')}</span>
        <input
          value={props.value.name}
          placeholder={t('Automatic name')}
          spellCheck={false}
          aria-label={t('Worktree name')}
          onChange={(e) => props.onChange({ ...props.value, name: e.target.value })}
          onKeyDown={keep}
        />
      </label>
      {props.value.name.trim() !== '' && <p className="wc-hint">{plain ? t('Its folder and branch: {name}', { name: plain }) : t('No letters or digits: a name will be chosen')}</p>}
        </>
      )}
      <div className="wc-field">
        <span className="wc-label">{onBranch ? t('Branch') : t('Create from')}</span>
        <input value={query} placeholder={onBranch ? t('Search branches…') : t('Search branches or paste a commit ID…')} spellCheck={false} aria-label={onBranch ? t('Search branches') : t('Search branches or enter a commit ID')} onChange={(e) => setQuery(e.target.value)} onKeyDown={searchKeys} />
      </div>
      <div className="wc-branches" role="listbox" aria-label={onBranch ? t('Branch') : t('Create from')}>
        {commit && (
          <button type="button" role="option" aria-selected={commit === props.value.commit} className={commit === props.value.commit ? 'on' : ''} onClick={() => pickCommit(commit)}>
            {t('Commit {id}', { id: commit })}
          </button>
        )}
        {found.map((b) => (
          <button key={b} type="button" role="option" aria-selected={b === chosen} className={b === chosen ? 'on' : ''} onClick={() => pick(b)}>
            {b === def && !onBranch ? t('{ref} (default)', { ref: b }) : b}
          </button>
        ))}
        {!commit && found.length === 0 && <p className="wc-hint">{props.points ? t('No branches found.') : t('Checking…')}</p>}
      </div>
        </>
      )}
      <label className="wc-field">
        <span className="wc-label">{t('GitHub issue or PR URL (optional)')}</span>
        <input
          value={props.value.githubLink ?? ''}
          aria-invalid={invalidLink || undefined}
          placeholder="https://github.com/…"
          inputMode="url"
          spellCheck={false}
          onChange={(event) => props.onChange({ ...props.value, githubLink: event.currentTarget.value })}
          onKeyDown={keep}
        />
      </label>
      {invalidLink && <p className="wc-hint">{t('Enter a GitHub issue or PR URL.')}</p>}
    </div>
  )
}

const PULL_REQUEST_STATES: Record<PullRequestToWorkOn['state'], string> = { open: 'Open for review', draft: 'Draft', merged: 'Merged', closed: 'Closed' }

/**
 * A GitHub pull request to work on, named by its number or its page (pasted, or `gh pr checkout`):
 * looked up as it is typed, and shown (its title, its state, its branch) before it is started on.
 */
function PullRequestChoice(props: { folder: string | undefined; text: string; onText: (text: string) => void; keep: (e: KeyboardEvent<HTMLInputElement>) => void }) {
  const { folder, text } = props
  const asked = pullRequestAsked(text)
  const [seen, setSeen] = useState<{ text: string; result: Awaited<ReturnType<typeof window.oyakata.worktreePullRequest>> } | null>(null)
  useEffect(() => {
    if (!folder || !pullRequestAsked(text)) return
    let live = true
    // Looked up once the typing stops for a moment.
    const timer = setTimeout(() => void window.oyakata.worktreePullRequest(folder, text).then((result) => live && setSeen({ text, result })), 300)
    return () => {
      live = false
      clearTimeout(timer)
    }
  }, [folder, text])
  const result = seen?.text === text ? seen.result : null
  return (
    <>
      <p className="wc-hint">{t('Works on the pull request’s own branch, or for one from a fork, on a local branch named pr-<number>. The branch stays when the session is removed.')}</p>
      <label className="wc-field">
        <span className="wc-label">{t('Pull request')}</span>
        <input value={text} placeholder={t('#42 or its URL')} spellCheck={false} aria-label={t('Pull request number or URL')} onChange={(e) => props.onText(e.target.value)} onKeyDown={props.keep} />
      </label>
      <div className="wc-pull-request" aria-live="polite">
        {text.trim() === '' ? null : !asked ? (
          <p className="wc-hint">{t('Enter a pull request number (#42) or URL.')}</p>
        ) : !result ? (
          <p className="wc-hint">{t('Looking it up…')}</p>
        ) : result.ok ? (
          <>
            <p className="wc-pr-title">
              #{result.pullRequest.number} {seenText(result.pullRequest.title)}
            </p>
            <p className="wc-hint">
              {t(PULL_REQUEST_STATES[result.pullRequest.state])} ·{' '}
              {result.pullRequest.fork ? t('From a fork: on a branch of its own, {branch}', { branch: `pr-${result.pullRequest.number}` }) : result.pullRequest.branch}
            </p>
          </>
        ) : (
          <p className="wc-hint wc-error">{t(result.error)}</p>
        )}
      </div>
    </>
  )
}

/**
 * The other well-known agents whose program is here (by the command each starts with, or its chat
 * command: an agent of one's own may start a chat with another program), looked for all at once;
 * null until known.
 */
function useFoundExtras(commandFor: (vendor: VendorId) => string): { found: ReadonlySet<VendorId> | null; again: () => void } {
  const extras = allVendors().filter((v) => v.extra)
  const key = [...extras.map((v) => commandFor(v.id)), ...extras.map((v) => acpCommandLine(v.id, commandFor(v.id))?.command ?? '')].join('\n')
  const [found, setFound] = useState<ReadonlySet<VendorId> | null>(null)
  const [rounds, setRounds] = useState(0)
  const asked = useRef(0)
  useEffect(() => {
    let live = true
    const commands = key.split('\n')
    const listed = allVendors().filter((v) => v.extra)
    // The first look may use what was found before; a look asked for again does not.
    void window.oyakata.findAgents(commands.filter(Boolean), rounds > 0).then((names) => {
      if (!live) return
      const first = (c: string | undefined) => c?.trim().split(/\s+/)[0] ?? ''
      const here = (c: string | undefined) => !!first(c) && names.includes(first(c))
      setFound(new Set(listed.filter((_, i) => here(commands[i]) || here(commands[listed.length + i])).map((v) => v.id)))
    })
    return () => {
      live = false
    }
  }, [key, rounds])
  const again = useCallback(() => {
    asked.current = Date.now()
    setRounds((n) => n + 1)
  }, [])
  // Coming back to the app (from a terminal where something was installed) looks again, not more than every ten seconds.
  useEffect(() => {
    const onFocus = () => {
      if (Date.now() - asked.current < 10_000) return
      again()
    }
    window.addEventListener('focus', onFocus)
    return () => window.removeEventListener('focus', onFocus)
  }, [again])
  return { found, again }
}

function DefaultAgentMenu(props: { anchor: HTMLButtonElement; onClose: () => void; onPick: () => void }) {
  const menu = useRef<HTMLButtonElement>(null)
  useEffect(() => { menu.current?.focus() }, [])
  const bounds = props.anchor.getBoundingClientRect()
  const closeWithFocus = () => {
    props.onClose()
    props.anchor.focus()
  }
  return (
    <div
      className="options-menu"
      role="menu"
      aria-label={t('Agent options')}
      style={{
        left: `clamp(8px, ${bounds.left}px, calc(100vw - 268px))`,
        ...(window.innerHeight - bounds.bottom < 55 ? { bottom: window.innerHeight - bounds.top + 4 } : { top: bounds.bottom + 4 }),
      }}
      onBlur={(e) => { if (!e.currentTarget.contains(e.relatedTarget)) props.onClose() }}
      onKeyDown={(e) => {
        if (e.key !== 'Escape') return
        e.preventDefault()
        e.stopPropagation()
        closeWithFocus()
      }}
    >
      <button ref={menu} type="button" className="menu-item" role="menuitem" onClick={() => { props.onPick(); closeWithFocus() }}>
        {t('Set as default')}
      </button>
    </div>
  )
}

/** How many folders the list offers at most when the agents' own history fills it (as Claude Code's desktop app offers). */
const RECENT_FOLDERS = 8

/** The app's own folders, then the agents' that are not among them, up to `limit` in all. */
function withAgentFolders(own: readonly string[], agents: readonly string[], limit: number): string[] {
  const seen = new Set(own.map((folder) => recentFolderKey(folder)))
  const out = [...own]
  for (const folder of agents) {
    if (out.length >= limit) break
    const key = recentFolderKey(folder)
    if (seen.has(key)) continue
    seen.add(key)
    out.push(folder)
  }
  return out
}

/**
 * An agent whose own CLI is run only once chosen (Antigravity) is looked at for its program alone
 * while listed (`notRun`). Chosen, it is asked in full (the chips of the page ask the same, once,
 * by the same answer) and `reread` reads what it said, so its row and next step never stay at
 * "could not check" until a button is pressed.
 */
function useAskedOnceChosen(vendor: VendorId, command: string, notRun: boolean, chosen: boolean, reread: () => void) {
  useEffect(() => {
    if (!notRun || !chosen) return
    let live = true
    void window.oyakata
      .checkAgent(vendor, command, false, undefined, false)
      .catch(() => undefined)
      .then(() => live && reread())
    return () => {
      live = false
    }
  }, [vendor, command, notRun, chosen, reread])
}

/** Whether an agent can be started now, in words beside it (nothing when it can). */
const READINESS_NOTE: Record<AgentReadiness, () => string> = {
  ready: () => '',
  'needs-sign-in': () => t('Not signed in'),
  'not-installed': () => t('Not installed'),
  // Its own check gave no answer: it may still start, so it is not called missing.
  unknown: () => t('Could not check'),
  checking: () => t('Checking…'),
}

/**
 * Under the list, for the agent chosen when it cannot be started yet: what to do next, in a line,
 * with the vendor's own page. The app runs none of it: the person signs in or installs in their
 * own terminal. An agent whose check gave no answer can be checked again, and has the guide too.
 */
function AgentNextStep(props: { vendor: VendorId; command: string; account?: string; missing: boolean; checking: boolean; checkedAgain: boolean; onCheckAgain: () => void; onSetup: (step: SetupStep) => void; onAgentFound: (readiness: AgentReadiness) => void; onSettings: () => void }) {
  const { check, reread } = useAgentCheck(props.vendor, props.command, undefined, true, props.account)
  useAskedOnceChosen(props.vendor, props.command, check?.notRun === true, true, reread)
  const v = vendorById(props.vendor)
  const readiness = props.missing ? 'not-installed' : check?.readiness === 'not-installed' ? 'unknown' : check?.readiness
  const newer = useAgentUpdate(props.vendor, props.command, check?.installed)
  // Back in the window after signing in in a terminal: asked again, at most every 10 seconds.
  const lastAsked = useRef(0)
  const { checking, onCheckAgain } = props
  const settingUp = setupAsked.has(props.vendor)
  const askable = !check?.notRun && (readiness === 'needs-sign-in' || readiness === 'unknown' || (readiness === 'not-installed' && settingUp))
  // Back on this page from the setup's terminal, a tab of the same window: asked again, as above.
  useEffect(() => {
    const asked = setupAsked.get(props.vendor)
    if (asked === undefined || !readiness) return
    if (readiness === 'ready') setupAsked.delete(props.vendor)
    else if (askable && !checking && Date.now() - asked >= 10_000) {
      setupAsked.set(props.vendor, Date.now())
      onCheckAgain()
    }
    // Once for each answer read, not each time the page draws.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [readiness])
  useTellFound(props.missing || check?.notRun ? undefined : readiness, props.onAgentFound)
  const setUp = (step: SetupStep) => {
    setupAsked.set(props.vendor, Date.now())
    props.onSetup(step)
  }
  useEffect(() => {
    if (!askable) return
    const onFocus = () => {
      if (checking || Date.now() - lastAsked.current < 10_000) return
      lastAsked.current = Date.now()
      onCheckAgain()
    }
    window.addEventListener('focus', onFocus)
    return () => window.removeEventListener('focus', onFocus)
  }, [askable, checking, onCheckAgain])
  if (props.missing) {
    // Looked for again after Install or Check again was pressed, and still not found: it may be
    // installed where the app does not look.
    const checkAgain = () => {
      setupAsked.set(props.vendor, Date.now())
      onCheckAgain()
    }
    return <MissingAgentNote vendor={props.vendor} onInstall={() => setUp('install')} checking={checking} onCheck={checkAgain} onSettings={settingUp && props.checkedAgain ? props.onSettings : undefined} />
  }
  // Only its program was looked at so far: nothing is said until it is asked (see the effect that does).
  if (!hasLaunchOptions(props.vendor) || !readiness || check?.notRun) return null
  const update = newer && check?.installed && (
    <>
      {t('{agent} {version} is available.', { agent: vendorProgram(props.vendor), version: newer.version })}{' '}
      <button type="button" className="mini" title={t('Opens a terminal with the command typed. You press Enter.')} onClick={() => props.onSetup(newer.step)}>
        {t('Update')}
      </button>
    </>
  )
  const guide = setupUrlIn(v, currentLanguage())
  const page = guide ? (
    <a href={guide} target="_blank" rel="noreferrer">
      {t('Setup guide')}
    </a>
  ) : null
  if (readiness === 'needs-sign-in') {
    // What the Sign in button types, by the agent's usual name (not a path set in the settings), so the sentence says the same as the terminal.
    const signInLine = setupLine(props.vendor, 'sign-in', window.oyakata.platform, v.command)
    return (
      <p className="agent-next" role="note">
        {signInLine ? t('Run {command} in a terminal to sign in.', { command: signInLine }) : t('Sign in to {program} in a terminal.', { program: vendorProgram(props.vendor) })}{' '}
        {signInLine && (
          <button type="button" className="mini" title={t('Opens a terminal with the command typed. You press Enter.')} onClick={() => setUp('sign-in')}>
            {t('Sign in')}
          </button>
        )}{' '}
        {update}{' '}
        {page}
      </p>
    )
  }
  if (readiness === 'unknown') {
    return (
      <p className="agent-next" role="note">
        {check?.timedOut ? t('{program} did not answer in time.', { program: vendorProgram(props.vendor) }) : t('Could not check {program}.', { program: vendorProgram(props.vendor) })}{' '}
        <button type="button" className="link-button" disabled={props.checking} onClick={props.onCheckAgain}>
          {props.checking ? t('Checking…') : t('Check again')}
        </button>{' '}
        {update}{' '}
        {page}
      </p>
    )
  }
  return update ? <p className="agent-next" role="note">{update}</p> : null
}

/**
 * Under the folder, when it is on another machine: what the chosen agent needs there before it can
 * start. Asked again when the window is come back to, as after signing in.
 */
function FarAgentNote(props: { machine: Machine; system: 'linux' | 'win32'; vendor: VendorId; onSetup: (step: SetupStep) => void; onAgentFound: (readiness: AgentReadiness) => void }) {
  const { machine, vendor } = props
  const [readiness, setReadiness] = useState<AgentReadiness | null>(null)
  useTellFound(readiness, props.onAgentFound)
  const needs = readiness === 'not-installed' ? 'install' : readiness === 'needs-sign-in' ? 'sign-in' : null
  useEffect(() => {
    let live = true
    let asked = 0
    const ask = (): void => {
      if (Date.now() - asked < 10_000) return
      asked = Date.now()
      void window.oyakata.machineAgent(machine, vendor).then((r) => live && setReadiness(r)).catch(() => undefined)
    }
    ask()
    window.addEventListener('focus', ask)
    return () => {
      live = false
      window.removeEventListener('focus', ask)
    }
    // The machine by its name: the object is made anew each time the page draws.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [machine.kind, machine.name, vendor])
  const onMac = useOnMac(needs === 'sign-in' ? machine : null)
  if (!needs) return null
  const { name } = machine
  const agent = vendorById(vendor).label
  return (
    <p className="agent-next" role="note">
      {needs === 'install' ? t('{agent} is not installed on {name}.', { agent, name }) : t('{agent} is not signed in on {name}.', { agent, name })}{' '}
      {onMac && <>{macSignInText()} </>}
      {setupLine(vendor, needs, props.system, vendorById(vendor).command) && (
        <button type="button" className="mini" title={t('Opens a terminal on {name} with the command typed. You press Enter.', { name })} onClick={() => props.onSetup(needs)}>
          {needs === 'install' ? t('Install') : t('Sign in')}
        </button>
      )}
    </p>
  )
}

/** Tells of an agent found to be installed: once for each answer, and again when the page is come back to. */
function useTellFound(readiness: AgentReadiness | null | undefined, onFound: (readiness: AgentReadiness) => void): void {
  useEffect(() => {
    if (readiness === 'ready' || readiness === 'needs-sign-in') onFound(readiness)
    // Not each time the page draws, though `onFound` is made anew then.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [readiness])
}

/** The agents whose setup was started, or which were checked again, from this page, and when each was last asked about. */
const setupAsked = new Map<VendorId, number>()

/** One agent in the list, with whether it can be started now, in words. */
/** `elsewhere`: the folder chosen is on another machine, so what this computer has says nothing. */
function AgentOption(props: { vendor: VendorId; command: string; account?: string; checked: boolean; isDefault: boolean; elsewhere: boolean; onPick: () => void; onMenu: (anchor: HTMLButtonElement) => void; also?: { on: boolean; full: boolean; toggle: () => void } }) {
  const { check, reread } = useAgentCheck(props.vendor, props.command, undefined, true, props.account)
  useAskedOnceChosen(props.vendor, props.command, check?.notRun === true, props.checked, reread)
  const v = vendorById(props.vendor)
  const note =
    props.vendor === 'shell'
      ? t('A plain terminal')
      : !hasLaunchOptions(props.vendor) || props.elsewhere
        ? ''
        : check?.notRun
          ? // Its program is here and nothing more was asked yet: said only once chosen, while it is asked.
            props.checked ? t('Checking…') : ''
          : READINESS_NOTE[check?.readiness ?? 'checking']()
  const also = check?.installed === false ? undefined : props.also
  const option = (
    <button
      className={`pick-item agent ${also?.on ? 'also' : ''} ${check?.installed === false && !props.elsewhere && props.vendor !== 'shell' && hasLaunchOptions(props.vendor) ? 'missing' : ''}`}
      role="radio"
      aria-checked={props.checked}
      data-vendor={props.vendor}
      title={props.vendor === 'shell' ? undefined : t('Runs {command}', { command: props.command })}
      onClick={props.onPick}
      onContextMenu={(e) => {
        e.preventDefault()
        if (!props.isDefault) props.onMenu(e.currentTarget)
      }}
      onKeyDown={(e) => {
        if (e.key !== 'ContextMenu' && !(e.shiftKey && e.key === 'F10')) return
        e.preventDefault()
        if (!props.isDefault) props.onMenu(e.currentTarget)
      }}
    >
      <AgentMark vendor={props.vendor} size={16} />
      <span className="pi-text">
        <span className="pi-label">{props.vendor === 'shell' ? t('Shell') : v.label}</span>
        {(v.experimentalChat || v.acp) && <span className="pi-hint">{t('Chat in beta')}</span>}
        {note && <span className="pi-hint">{note}</span>}
      </span>
      {props.isDefault && <span className="pi-hint">{t('Default')}</span>}
      {props.checked && (
        <span className="pi-check" aria-hidden="true">
          ✓
        </span>
      )}
    </button>
  )
  // One tree whether it can be added or not: the row chosen by keyboard keeps the focus.
  return (
    <div className="pick-row">
      {option}
      {also && (
        <button
          type="button"
          className={`also-toggle ${also.on ? 'on' : ''}`}
          aria-pressed={also.on}
          aria-label={t('Also send to {agent}', { agent: v.label })}
          title={also.on ? t('Leave out {agent}', { agent: v.label }) : also.full ? t('Up to {count} agents at once', { count: TOGETHER_MAX }) : t('Also send to {agent}', { agent: v.label })}
          disabled={also.full && !also.on}
          onClick={also.toggle}
        >
          {also.on ? '✓' : t('+ Also send')}
        </button>
      )}
    </div>
  )
}
