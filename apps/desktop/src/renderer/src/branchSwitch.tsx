// The branch checked out in the folder, at the top of its Changes panel: press it to switch to
// another, or to create one by name.

import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react'
import { isHere, type BranchChanges } from '@oyakata/core'
import { BranchRecovery, existingCheckout, type BranchTree } from './branchRecovery'
import { BranchIcon } from './agentMark'
import { MenuItem, MenuList, menuKeys } from './agents'
import { trusting } from './folderTrustAsk'
import { HEAD_CHANGED_EVENT, OPEN_BRANCHES_EVENT, headDetail, headLabel, useGitHead } from './gitHead'
import { t } from './i18n'
import { useInWindow, useMenuDismiss } from './popup'
import type { CheckoutBranches, GitOperation, SwitchBranchResult, SwitchCommit } from '../../shared/api'

/** So many branches are drawn at once: thousands hold the window up. Typing looks through them all. */
const DRAWN_MOST = 200

export function BranchSwitch(props: {
  folder: string
  busy: boolean
  /** A fresh list that shows this folder belongs to a repository. */
  refresh?: BranchChanges
  /** The folders of the agents at work now. */
  working: () => readonly string[]
  tree: BranchTree
  operation: GitOperation | null
  onSwitched: () => void
}) {
  const { folder, busy } = props
  const { head, readHead, missing } = useGitHead(folder, busy)
  // The checkout and the list arrive independently. Retry a missed lookup in either arrival order.
  useEffect(() => {
    if (missing && props.refresh) void readHead()
  }, [missing, props.refresh, readHead])
  const [from, setFrom] = useState<HTMLElement | null>(null)
  const [pending, setPending] = useState(false)
  const [failure, setFailure] = useState<Extract<SwitchBranchResult, { ok: false }> & { name: string }>()
  const [notice, setNotice] = useState('')
  const close = useCallback(() => setFrom(null), [])
  useEffect(close, [folder, close])
  const button = useRef<HTMLButtonElement>(null)
  useEffect(() => {
    const open = (event: Event) => { if ((event as CustomEvent<string>).detail === folder) setFrom(button.current) }
    window.addEventListener(OPEN_BRANCHES_EVENT, open)
    return () => window.removeEventListener(OPEN_BRANCHES_EVENT, open)
  }, [folder])
  if (!head) return null

  const pick = async (name: string, create: boolean, commit?: SwitchCommit, elsewhere?: boolean) => {
    close()
    if (!commit) setFailure(undefined)
    setNotice('')
    setPending(true)
    const ask = (confirmed: boolean): Promise<SwitchBranchResult | undefined> =>
      trusting(() => window.oyakata.switchBranch(folder, name, create, props.working(), confirmed, commit), setPending)
        .catch(() => ({ ok: false, error: 'The Git operation failed.' }))
    try {
      if (elsewhere) {
        const at = await existingCheckout(folder, name).catch(() => undefined)
        if (at) props.tree.open(at)
        else setFailure({ name, ok: false, error: 'The branch or its changes changed. Review the current state and try again.' })
        return
      }
      let result = await ask(false)
      if (result && !result.ok && result.error === 'agents-at-work') {
        if (!confirm([t('An agent is working in this folder. Switch the branch anyway?'), name].join('\n\n'))) return
        result = await ask(true)
      }
      if (!result) return
      const branch = failure?.blocked?.branch
      if (!result.ok) setFailure({ ...result, name })
      else setFailure(undefined)
      if (branch && commit && (result.ok || result.committed)) {
        setNotice(result.ok
          ? t('Switched to {name}. Your work was committed on {branch} without pushing. When you return, use Undo last commit to continue.', { name, branch })
          : t('Your work was committed on {branch}, but the branch was not switched.', { branch }))
      }
      window.dispatchEvent(new Event(HEAD_CHANGED_EVENT))
      props.onSwitched()
    } finally {
      setPending(false)
    }
  }

  return (
    <>
      <div className="changes-branch">
        <button ref={button} type="button" className="changes-branch-name" title={headDetail(head)} aria-haspopup="menu" aria-expanded={!!from} disabled={pending}
          onClick={(e) => setFrom(from ? null : e.currentTarget)}>
          <BranchIcon size={11} /><span className="loc-name">{headLabel(head)}</span><span aria-hidden="true">▾</span>
        </button>
      </div>
      {notice && <div className="changes-publish-status" role="status">{notice}
        <button className="mini" type="button" onClick={() => setNotice('')}>{t('Close')}</button>
      </div>}
      {failure?.blocked ? <BranchRecovery folder={folder} name={failure.name} tree={props.tree} review={props.operation ? { ...failure.blocked, everything: undefined } : failure.blocked}
        detail={failure.detail} busy={pending} onClose={() => setFailure(undefined)}
        onCommit={(commit) => void pick(failure.name, false, commit)} /> : failure && <div className="changes-publish-error" role="alert">
        <p>{t(failure.error !== 'Git could not switch the branch.' || !props.operation ? failure.error
          : props.operation.conflicts.length ? 'Resolve the conflicts and finish the current Git operation before switching branches.'
          : 'Finish the current Git operation before switching branches.')}</p>
        {failure.detail && <pre>{failure.detail}</pre>}
      </div>}
      {from && <BranchMenu folder={folder} from={from} onClose={close} onPick={(name, create, elsewhere) => void pick(name, create, undefined, elsewhere)} />}
    </>
  )
}

function BranchMenu(props: { folder: string; from: HTMLElement; onClose: () => void; onPick: (name: string, create: boolean, elsewhere?: boolean) => void }) {
  const { from, onClose } = props
  const ref = useRef<HTMLDivElement>(null)
  const list = useRef<HTMLDivElement>(null)
  const at = from.getBoundingClientRect()
  const place = useInWindow(ref, at.left, at.bottom + 4)
  // A press on the button that opened it is left to the button, whose click closes it.
  const inside = useRef<HTMLElement>({ contains: (node: Node) => Boolean(ref.current?.contains(node) || from.contains(node)) } as HTMLElement)
  useMenuDismiss(inside, onClose, from)
  const [found, setFound] = useState<CheckoutBranches | null>()
  const [query, setQuery] = useState('')
  const input = useRef<HTMLInputElement>(null)
  useLayoutEffect(() => input.current?.focus(), [])
  useEffect(() => {
    let live = true
    void window.oyakata.checkoutBranches(props.folder).then((found) => live && setFound(found), () => live && setFound(null))
    return () => {
      live = false
    }
  }, [props.folder])

  const typed = query.trim()
  const names = found ? [...found.local, ...found.remote] : []
  const shown = names.filter((n) => n.toLowerCase().includes(typed.toLowerCase()))
  // The one checked out, and one typed in full, are there wherever they stand among the rest.
  const drawn = [...shown.slice(DRAWN_MOST).filter((n) => n === found?.current || n === typed), ...shown.slice(0, DRAWN_MOST)]
  const used = (name: string) => found?.inUse.includes(name) === true
  const creates = !!found && !!typed && !names.includes(typed)
  const choose = (name: string) => (name === found?.current ? onClose() : props.onPick(name, false, used(name)))
  return (
    <div ref={ref} className="options-menu tab-menu loc-menu with-search" role="menu" aria-label={t('Switch branch')}
      style={place} onKeyDown={(e) => menuKeys(e.nativeEvent)}>
      <MenuList>
        <input ref={input} className="menu-search" type="text" spellCheck={false}
          placeholder={t('Search or create a branch…')} aria-label={t('Search or create a branch…')}
          value={query} onChange={(e) => setQuery(e.target.value)}
          onKeyDown={(e) => {
            if (e.nativeEvent.isComposing || e.nativeEvent.keyCode === 229) return
            if (e.key === 'ArrowDown') {
              e.preventDefault()
              list.current?.querySelector<HTMLElement>('.menu-item')?.focus()
            } else if (e.key === 'Enter') {
              e.preventDefault()
              // A name typed in full is that branch; one no branch has in its name is made.
              const match = names.includes(typed) ? typed : shown.find((n) => !used(n))
              if (match) choose(match)
              else if (creates && !shown.length) props.onPick(typed, true)
            }
          }} />
        <div ref={list} className="menu-scroll">
          {drawn.map((name) => (
            <MenuItem key={name} label={name} checked={name === found?.current}
              detail={used(name) ? t('Open the existing worktree') : found?.remote.includes(name) ? t('Remote branch') : undefined}
              onPick={() => choose(name)} />
          ))}
          {shown.length > drawn.length && <p className="menu-note">{t('{n} more not shown', { n: shown.length - drawn.length })}</p>}
          {creates && <MenuItem label={t('Create and switch to "{name}"', { name: typed })} onPick={() => props.onPick(typed, true)} />}
          {/* Read at once here; from another machine it takes long enough to be said. */}
          {found === undefined && !isHere(props.folder) && <p className="menu-note" role="status">{t('Loading…')}</p>}
          {found === null && <p className="menu-note">{t('No Git repository found.')}</p>}
          {found && !shown.length && !creates && <p className="menu-note">{t('No matching branches')}</p>}
        </div>
      </MenuList>
    </div>
  )
}
