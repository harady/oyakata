import { useEffect, useId, useState } from 'react'
import type { ClaudeTask, ClaudeTaskStatus } from '@oyakata/core'
import { t } from './i18n'

const STATUS_LABEL: Record<ClaudeTaskStatus, string> = {
  running: 'Running',
  completed: 'Completed',
  failed: 'Failed',
  stopped: 'Stopped',
}

export function ChatTasks({ sessionId }: { sessionId: string }) {
  const [tasks, setTasks] = useState<ClaudeTask[]>([])
  const [open, setOpen] = useState(false)
  const [selected, select] = useState<string>()
  const panelId = useId()

  useEffect(() => {
    let received = false
    let disposed = false
    const off = window.oyakata.onStreamTasks((id, list) => {
      if (id !== sessionId) return
      received = true
      setTasks(list)
    })
    void window.oyakata.streamTasks(sessionId).then((list) => {
      if (!disposed && !received) setTasks(list)
    }).catch(() => {})
    return () => {
      disposed = true
      off()
    }
  }, [sessionId])

  if (!tasks.length) return null
  const running = tasks.filter((task) => task.status === 'running')
  const rows = [...running, ...tasks.filter((task) => task.status !== 'running')]
  return (
    <div className="chat-tasks">
      <button type="button" className="mini chat-tasks-toggle" aria-expanded={open} aria-controls={open ? panelId : undefined} onClick={() => setOpen(!open)}>
        {running.length ? t('Background tasks ({count} running)', { count: running.length }) : t('Background tasks')}
      </button>
      {open && (
        <ul id={panelId} className="chat-tasks-list" aria-label={t('Background tasks')}>
          {rows.map((task) => (
            <TaskRow
              key={task.runId ? task.id + ':' + task.runId : task.id}
              sessionId={sessionId}
              task={task}
              selected={selected === task.id}
              onSelect={() => select(selected === task.id ? undefined : task.id)}
            />
          ))}
        </ul>
      )}
    </div>
  )
}

function TaskRow({ sessionId, task, selected, onSelect }: {
  sessionId: string
  task: ClaudeTask
  selected: boolean
  onSelect: () => void
}) {
  const [stopping, setStopping] = useState(false)
  const [failed, setFailed] = useState(false)
  const detailId = useId()
  const status = t(STATUS_LABEL[task.status])
  const kind = t(task.kind === 'agent' ? 'Subagent' : 'Shell command')
  const name = task.description || kind
  const stop = async () => {
    setFailed(false)
    setStopping(true)
    try {
      setFailed(!(await window.oyakata.streamStopTask(sessionId, task.id)))
    } catch {
      setFailed(true)
    } finally {
      setStopping(false)
    }
  }
  return (
    <li className="chat-task">
      <div className="chat-task-heading">
        <button type="button" className="chat-task-name" aria-expanded={selected} aria-controls={selected ? detailId : undefined} onClick={onSelect}>
          <span className="chat-task-name-text">{name}</span>
          <span className="chat-task-meta">{kind} · {status}</span>
        </button>
        {task.status === 'running' && (
          <button type="button" className="mini" aria-label={t('Stop task {task}', { task: name })} disabled={stopping} onClick={() => void stop()}>
            {stopping ? t('Stopping…') : t('Stop')}
          </button>
        )}
      </div>
      {failed && task.status === 'running' && <div className="chat-task-meta" role="alert">{t('Could not stop the task.')}</div>}
      {selected && <TaskOutput id={detailId} sessionId={sessionId} task={task} />}
    </li>
  )
}

function TaskOutput({ id, sessionId, task }: { id: string; sessionId: string; task: ClaudeTask }) {
  const [shellOutput, setShellOutput] = useState<string | null>()
  const { kind, status, hasShellOutput, id: taskId } = task
  const running = status === 'running'

  useEffect(() => {
    if (!hasShellOutput) return
    let disposed = false
    let timer: ReturnType<typeof setTimeout> | undefined
    const read = async () => {
      const output = await window.oyakata.streamTaskOutput(sessionId, taskId).catch(() => null)
      if (disposed) return
      setShellOutput(output)
      if (running) timer = setTimeout(() => void read(), 1_000)
    }
    void read()
    return () => {
      disposed = true
      clearTimeout(timer)
    }
  }, [hasShellOutput, running, sessionId, taskId])

  const output = kind === 'shell' ? shellOutput : task.output
  return (
    <div id={id} className="chat-task-detail">
      {output ? <pre>{output}</pre> : (
        <div className="chat-task-meta">
          {hasShellOutput && output === undefined ? t('Loading output…') : running ? t('Waiting for output…') : t('No output available.')}
        </div>
      )}
    </div>
  )
}
