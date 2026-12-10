import { useEffect, useId, useRef, useState } from 'react'
import { STATUS_LABEL, type Session, type SessionStatus } from '@oyakata/core'
import type { SessionResourcesSnapshot } from '../../shared/api'
import { t } from './i18n'

export function SessionResources(props: {
  sessions: readonly Session[]
  statuses: Readonly<Record<string, SessionStatus>>
  onClose: () => void
  onShowSession: (id: string) => void
}) {
  const dialog = useRef<HTMLDialogElement>(null)
  const title = useId()
  const [read, setRead] = useState(0)
  const [stopping, setStopping] = useState(false)
  const [restarting, setRestarting] = useState(false)
  const [restartError, setRestartError] = useState<string>()
  const [result, setResult] = useState<{ read: number; snapshot: SessionResourcesSnapshot | null }>()
  useEffect(() => { dialog.current?.showModal() }, [])
  useEffect(() => {
    let live = true
    void window.oyakata.sessionResources().then(
      (snapshot) => { if (live) setResult({ read, snapshot }) },
      () => { if (live) setResult({ read, snapshot: null }) },
    )
    return () => { live = false }
  }, [read])
  const snapshot = result?.snapshot
  const room = snapshot?.room
  const pids = new Map(snapshot?.processes.map(({ id, pid }) => [id, pid]))
  const running = props.sessions.filter((session) => !session.draft && !session.archived && pids.has(session.id))
  const busy = result?.read !== read
  const language = document.documentElement.lang || undefined
  const memoryNumber = new Intl.NumberFormat(language, { maximumFractionDigits: 1 })
  const stopAll = async () => {
    if (!running.length || stopping) return
    if (!confirm(t('Stop {count} running sessions? Their conversations can be resumed later.', { count: running.length }))) return
    setStopping(true)
    await Promise.allSettled(running.map((session) => window.oyakata.stopProcess(session.id)))
    setStopping(false)
    setRead((n) => n + 1)
  }
  // For a session host that has stuck: offered with no session running too, as then a new one may
  // not start.
  const restartHost = async () => {
    if (restarting || stopping) return
    if (!confirm(t('Restart the session host? Every running session stops and starts again, continuing its conversation. One in the middle of a turn is asked to go on.'))) return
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
          <button type="button" className="mini" onClick={() => void stopAll()} disabled={busy || stopping || restarting || !running.length}>{t('Stop all')}</button>
          <button type="button" className="mini" onClick={() => void restartHost()} disabled={stopping || restarting}>{t(restarting ? 'Restarting…' : 'Restart session host')}</button>
          <button type="button" className="mini" onClick={() => setRead(read + 1)} disabled={busy}>{t('Refresh')}</button>
          <button type="button" className="mini" onClick={close} autoFocus aria-label={t('Close')} title={t('Close')}>×</button>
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
      {snapshot ? (
        <section aria-label={t('Running sessions')} aria-busy={busy}>
          {running.length ? (
            <table>
              <thead>
                <tr><th scope="col">{t('Session')}</th><th scope="col">{t('Status')}</th><th scope="col">{t('PID')}</th></tr>
              </thead>
              <tbody>
                {running.map((session) => (
                  <tr key={session.id}>
                    <td>
                      <button type="button" className="mini" onClick={() => { close(); props.onShowSession(session.id) }}>{session.title}</button>
                      <span className="session-resource-folder" title={session.cwd}>{session.cwd}</span>
                    </td>
                    <td>{t(STATUS_LABEL[props.statuses[session.id] ?? 'running'])}</td>
                    <td>{pids.get(session.id)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          ) : <p className="hint" role="status">{t('No session processes are running.')}</p>}
        </section>
      ) : <p className="hint" role="status">{t(busy ? 'Loading…' : 'Could not read session resources.')}</p>}
    </dialog>
  )
}
