import { useEffect, useState } from 'react'
import { panesOf, tabsOf, type AppState } from '@oyakata/core'
import type { InstructionFile } from '../../shared/api'
import { openFile, type ChatFileOrigin } from './files'
import { t } from './i18n'

/** A session of the folder in its pane, so a file of the folder opens in the app's own editor. */
export function originIn(state: AppState, folder: string): ChatFileOrigin | undefined {
  for (const workbench of state.workbenches) {
    for (const pane of panesOf(workbench.layout)) {
      const sessionId = tabsOf(pane).find((id) => state.sessions.some((s) => s.id === id && s.cwd === folder && !s.draft))
      if (sessionId) return { workbenchId: workbench.id, paneId: pane.id, sessionId }
    }
  }
  return undefined
}

const SCOPES: readonly { scope: InstructionFile['scope']; title: string }[] = [
  { scope: 'project', title: 'Instruction files of the project' },
  { scope: 'user', title: 'Instruction files for every project' },
  { scope: 'memory', title: 'What Claude Code has learned here' },
]

/**
 * The instruction files and learned memory of a folder, listed to open. A file of the project opens
 * in the app's editor; the others open as a file link does. A missing AGENTS.md or CLAUDE.md can be
 * made here, empty.
 */
export function InstructionFiles({ state, folder }: { state: AppState; folder: string }) {
  const [files, setFiles] = useState<InstructionFile[] | null | undefined>()
  const [problem, setProblem] = useState('')
  const load = (stillChosen = () => true) => window.oyakata.instructionFiles(folder).then((list) => { if (stillChosen()) setFiles(list) }, () => { if (stillChosen()) setFiles(null) })
  useEffect(() => {
    let chosen = true
    setFiles(undefined)
    setProblem('')
    void load(() => chosen)
    return () => { chosen = false }
  }, [folder])
  if (files === undefined) return null
  if (files === null) return <p className="hint" role="status">{t('Instruction files could not be read.')}</p>
  const open = async (file: InstructionFile) => {
    setProblem(await openFile(file.path, folder, file.scope === 'project' ? originIn(state, folder) : undefined))
  }
  const create = async (file: InstructionFile) => {
    if (await window.oyakata.createInstructionFile(folder, file.name as 'AGENTS.md' | 'CLAUDE.md')) {
      await load()
      await open({ ...file, exists: true })
    } else setProblem(t('The file could not be created.'))
  }
  return (
    <div className="instruction-files">
      {SCOPES.map(({ scope, title }) => {
        const rows = files.filter((file) => file.scope === scope)
        return rows.length ? (
          <div key={scope}>
            <h4>{t(title)}</h4>
            <ul>
              {rows.map((file) => (
                <li key={file.path}>
                  <code title={file.path}>{file.name}</code>{' '}
                  {file.exists
                    ? <button type="button" className="mini" aria-label={t('Open {name}', { name: file.name })} onClick={() => void open(file)}>{t('Open')}</button>
                    : <button type="button" className="mini" aria-label={t('Create {name}', { name: file.name })} onClick={() => void create(file)}>{t('Create')}</button>}
                </li>
              ))}
            </ul>
          </div>
        ) : null
      })}
      {problem && <p className="hint" role="status">{problem}</p>}
    </div>
  )
}
