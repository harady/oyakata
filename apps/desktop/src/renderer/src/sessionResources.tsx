import { useEffect, useId, useRef, useState } from 'react'
import { continuesAfterRestart, parsePlace, STATUS_LABEL, type Session, type SessionStatus } from '@oyakata/core'
import type { SessionResourcesSnapshot, SessionUsage } from '../../shared/api'
import { shownStatusOf } from './terminalPool'
import { settingsSource } from './terminalState'
import { t } from './i18n'
import { NotStoppedList, useNotStopped } from './notStopped'

export function SessionResources(props: {
  sessions: readonly Session[]
  statuses: Readonly<Record<string, SessionStatus>>
  onClose: () => void
  onShowSession: (id: string) => void
}) {
  const dialog = useRef<HTMLDialogElement>(null)
  const closeButton = useRef<HTMLButtonElement>(null)
  const title = useId()
  const [read, setRead] = useState(0)
  const [stopping, setStopping] = useState<true | string>()
  const [stopError, setStopError] = useState<string>()
  const [usage, setUsage] = useState<Record<number, SessionUsage> | null>()
  const [restarting, setRestarting] = useState(false)
  const [restartError, setRestartError] = useState<string>()
  const [result, setResult] = useState<{ read: number; snapshot: SessionResourcesSnapshot | null }>()
  useEffect(() => {
    dialog.current?.showModal()
    // Opening it puts the focus on its first button that can be pressed, which restarts the session host.
    closeButton.current?.focus()
  }, [])
  useEffect(() => {
    let live = true
    void window.oyakata.sessionResources().then(
      (snapshot) => {
        if (!live) return
        setResult({ read, snapshot })
        // Read apart, as it takes longer: the list, and what stops them, do not wait for it.
        void window.oyakata.sessionUsage(snapshot.processes.map(({ pid }) => pid)).then(
          (used) => { if (live) setUsage(used) },
          () => { if (live) setUsage(null) },
        )
      },
      () => { if (live) setResult({ read, snapshot: null }) },
    )
    return () => { live = false }
  }, [read])
  const late = useNotStopped()
  const snapshot = result?.snapshot
  const room = snapshot?.room
  const pids = new Map(snapshot?.processes.map(({ id, pid }) => [id, pid]))
  const elsewhere = new Set(snapshot?.elsewhere)
  const shown = props.sessions.filter((session) => !session.draft && !session.archived)
  const usedBy = (session: Session) => usage?.[pids.get(session.id) ?? -1]
  // The one that takes the most memory first; those of other machines, which are not measured, last.
  const running = shown.filter((session) => pids.has(session.id)).sort((a, b) => (usedBy(b)?.bytes ?? 0) - (usedBy(a)?.bytes ?? 0))
  const listed = [...running, ...shown.filter((session) => elsewhere.has(session.id) && !pids.has(session.id))]
  const busy = result?.read !== read
  const language = document.documentElement.lang || undefined
  const memoryNumber = new Intl.NumberFormat(language, { maximumFractionDigits: 1 })
  const cpuNumber = new Intl.NumberFormat(language, { style: 'percent', maximumFractionDigits: 1 })
  const memoryText = (bytes: number) => bytes >= 2 ** 30 ? `${memoryNumber.format(bytes / 2 ** 30)} GiB` : `${Math.round(bytes / 2 ** 20)} MiB`
  /** A session's figure: "…" while it is being read, a dash when it could not be. */
  const used = (session: Session, say: (usage: SessionUsage) => string) => {
    const own = usedBy(session)
    return own ? say(own) : usage === undefined ? '…' : '–'
  }
  const stopAll = async () => {
    if (!running.length || stopping) return
    if (!confirm(t('Stop {count} running sessions? Their conversations can be resumed later.', { count: running.length }))) return
    setStopping(true)
    await Promise.allSettled(running.map((session) => window.oyakata.endProcess(session.id)))
    setStopping(undefined)
    setRead((n) => n + 1)
  }
  const stopOne = async (session: Session) => {
    if (stopping) return
    const status = props.statuses[session.id]
    const ends = session.vendor === 'shell'
      ? t('Stop "{title}"? Its shell and everything started in it end now.', { title: session.title })
      : t('Stop "{title}"? Its agent and everything the agent started, such as builds and servers, end now. The conversation can be resumed later.', { title: session.title })
    if (!confirm(status === 'working' || status === 'needs-approval' || status === 'background' ? `${t('It is in the middle of its work.')}\n${ends}` : ends)) return
    setStopping(session.id)
    setStopError(undefined)
    if (!(await window.oyakata.endProcess(session.id).catch(() => false))) setStopError(session.title)
    setStopping(undefined)
    setRead((n) => n + 1)
  }
  // For a session host that has stuck: offered with no session running too, as then a new one may
  // not start.
  const restartHost = async () => {
    if (restarting || stopping) return
    if (!confirm(continuesAfterRestart(settingsSource())
      ? t('Restart the session host? Every running session stops and starts again, continuing its conversation. One in the middle of a turn is asked to go on.')
      : t('Restart the session host? Every running session stops and starts again, continuing its conversation.'))) return
    setRestarting(true)
    setRestartError(undefined)
    const reply = await window.oyakata.restartSessionHost().catch(() => null)
    setRestarting(false)
    if (!reply?.ok) setRestartError(reply ? reply.error : 'Could not restart the session host.')
    setRead((n) => n + 1)
  }
  const close = () => {
    dialog.current?.close()
    props.onClose()
  }
  return (
    <dialog
      ref={dialog}
      className="modal session-resources"
      aria-labelledby={title}
      onCancel={(event) => { event.preventDefault(); close() }}
    >
      <header className="modal-head">
        <h1 id={title}>{t('Resource manager')}</h1>
        <div className="session-resource-actions">
          <button type="button" className="mini" onClick={() => void stopAll()} disabled={busy || !!stopping || restarting || !running.length}>{t('Stop all')}</button>
          <button type="button" className="mini" onClick={() => void restartHost()} disabled={!!stopping || restarting}>{t(restarting ? 'Restarting…' : 'Restart session host')}</button>
          <button type="button" className="mini" onClick={() => setRead(read + 1)} disabled={busy}>{t('Refresh')}</button>
          <button type="button" className="mini" ref={closeButton} onClick={close} aria-label={t('Close')} title={t('Close')}>×</button>
        </div>
      </header>
      {room && (
        <dl className="session-resource-totals">
          <div><dt>{t('System CPU')}</dt><dd>{new Intl.NumberFormat(language, { style: 'percent' }).format(room.busy)}</dd></div>
          <div>
            <dt>{t('System memory available')}</dt>
            <dd>{t('{free} of {total} GiB', { free: memoryNumber.format(room.freeMB / 1024), total: memoryNumber.format(room.totalMB / 1024) })}</dd>
          </div>
        </dl>
      )}
      {restartError && <p className="hint" role="alert">{t(restartError)}</p>}
      {stopError !== undefined && !late.some(({ title }) => title === stopError) && <p className="hint" role="alert">{t('"{title}" has not stopped yet.', { title: stopError })}</p>}
      <NotStoppedList list={late} />
      {snapshot ? (
        <section aria-label={t('Running sessions')} aria-busy={busy}>
          {listed.length ? (
            <table>
              <thead>
                <tr><th scope="col">{t('Session')}</th><th scope="col">{t('Status')}</th><th scope="col" className="number">{t('Memory')}</th><th scope="col" className="number">{t('CPU')}</th><th scope="col" className="number">{t('PID')}</th><td /></tr>
              </thead>
              <tbody>
                {listed.map((session) => (
                  <tr key={session.id}>
                    <td>
                      <button type="button" className="mini" onClick={() => { close(); props.onShowSession(session.id) }}>{session.title}</button>
                      <span className="session-resource-folder" title={session.cwd}>{session.cwd}</span>
                    </td>
                    <td>{t(STATUS_LABEL[shownStatusOf(session.id, props.statuses[session.id] ?? 'running')])}</td>
                    {pids.has(session.id) ? <>
                      <td className="number">{used(session, (u) => memoryText(u.bytes))}</td>
                      <td className="number">{used(session, (u) => cpuNumber.format(u.cpu))}</td>
                      <td className="number">{pids.get(session.id)}</td>
                    </> : <td className="number" colSpan={3}>{t('On {machine}', { machine: parsePlace(session.cwd)?.machine?.name ?? '' })}</td>}
                    <td>
                      <button type="button" className="mini" onClick={() => void stopOne(session)} disabled={!!stopping || restarting} aria-label={t('Stop {title}', { title: session.title })}>{t(stopping === session.id ? 'Stopping…' : 'Stop')}</button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          ) : <p className="hint" role="status">{t('No session processes are running.')}</p>}
          {running.length > 0 && <p className="hint">{usage === null ? t('What the sessions take could not be read.') : t('Memory and CPU include everything a session has started. CPU is its share of the whole computer. Choose Refresh to measure again.')}</p>}
        </section>
      ) : <p className="hint" role="status">{t(busy ? 'Loading…' : 'Could not read session resources.')}</p>}
    </dialog>
  )
}
