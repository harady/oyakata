import { useCallback, useEffect, useRef, useState } from 'react'
import { acpCommandLine, AGENT_REMOVED, isHere, isRemovedAgent, newSessionView, setupLine, setupUrlIn, vendorById, vendorCommand, vendorProgram, type AppState, type SessionView, type VendorId } from '@oyakata/core'
import { currentLanguage, t } from './i18n'

/** A failed lookup is not evidence that an agent is absent. Never test a shell this way. */
async function missing(vendor: VendorId, command: string, refresh = false): Promise<boolean> {
  if (vendor === 'shell' || !command) return false
  return window.oyakata.agentMissing(vendor, command, refresh).catch(() => false)
}

export function missingMessage(vendor: VendorId): string {
  return t('{program} is not installed here.', { program: vendorProgram(vendor) })
}

/**
 * Before allocating a session or a worktree. Do not send the configured command to a phone. In a
 * folder of another machine (`cwd`), nothing is said: it is looked for there, as it starts.
 * `view`: what it starts as, when not as a new session does; a chat can start a program of its own.
 */
export async function startProblem(settings: AppState['settings'], vendor: VendorId, cwd?: string, view: SessionView = newSessionView(settings, vendor)): Promise<string | null> {
  if (isRemovedAgent(vendor)) return t(AGENT_REMOVED)
  if (cwd && !isHere(cwd)) return null
  const own = vendorCommand(settings, vendor)
  const command = (view === 'chat' && acpCommandLine(vendor, own)?.command) || own
  if (!(await missing(vendor, command))) return null
  // It may have been installed since the app read its PATH: look again, with that read again, before saying no.
  return (await missing(vendor, command, true)) ? missingMessage(vendor) : null
}

/** Recheck the executable, even for agents with no sign-in check. Ignore answers for an earlier selection. */
export function useMissingAgent(vendor: VendorId | undefined, command: string, lookup = missing) {
  const [absent, setAbsent] = useState<string>()
  const key = vendor + '\n' + command
  const latest = useRef(0)
  const selection = useRef(0)
  const [revision, setRevision] = useState(0)
  const check = useCallback(async (refresh = false) => {
    const request = ++latest.current
    const of = selection.current
    const unavailable = !!vendor && (await lookup(vendor, command, refresh))
    // If the selection changed while a start was waiting, do not launch the old draft.
    if (of !== selection.current) return true
    // Asked again meanwhile for the same one: the newer answer is the one shown, and this one still serves the start that waits for it.
    if (request === latest.current) setAbsent(unavailable ? key : undefined)
    return unavailable
  }, [vendor, command, key, lookup])
  useEffect(() => () => { ++selection.current }, [check])
  useEffect(() => void check(), [check, revision])
  return { missing: absent === key, check, reread: () => setRevision((n) => n + 1) }
}

/** `onSettings`: given once it was looked for again and still not found; opens the settings where its command is set. */
export function MissingAgentNote(props: { vendor: VendorId; onInstall?: () => void; onCheck: () => void; checking?: boolean; onSettings?: () => void }) {
  const v = vendorById(props.vendor)
  const guide = setupUrlIn(v, currentLanguage())
  const install = props.onInstall && setupLine(props.vendor, 'install', window.oyakata.platform, v.command)
  // One installed with npm: without Node.js its command would only fail in the terminal.
  const npm = useMissingAgent(install?.startsWith('npm ') ? props.vendor : undefined, 'npm')
  return (
    <div className="agent-next" role="status">
      {props.onSettings ? (
        <>
          {t('{program} is still not found. If it is installed, enter its full path in Settings.', { program: vendorProgram(props.vendor) })}{' '}
          <button type="button" className="mini" onClick={props.onSettings}>{t('Open settings')}</button>
        </>
      ) : missingMessage(props.vendor)}{' '}
      {npm.missing ? (
        <>
          {t('Installing it needs Node.js.')}{' '}
          <a href="https://nodejs.org/en/download" target="_blank" rel="noreferrer">{t('Get Node.js')}</a>
        </>
      ) : install && (
        <button type="button" className="mini" title={t('Opens a terminal with the command typed. You press Enter.')} onClick={props.onInstall}>
          {t('Install')}
        </button>
      )}{' '}
      {guide && <a href={guide} target="_blank" rel="noreferrer">{t('Setup guide')}</a>}{' '}
      <button type="button" className="link-button" disabled={props.checking} onClick={() => { props.onCheck(); if (npm.missing) void npm.check(true) }}>{t('Check again')}</button>
    </div>
  )
}
