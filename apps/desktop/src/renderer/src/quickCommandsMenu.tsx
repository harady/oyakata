import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { cleanCommandPreviewUrl, cleanQuickCommand, QUICK_COMMAND_MAX, QUICK_COMMAND_NAME_MAX, type QuickCommand } from '@oyakata/core'
import type { ProjectPreview, ProjectPreviews, StartedPreview } from '../../shared/api'
import { FolderTrustPath } from './folderTrustPath'
import { sentences, t } from './i18n'
import { useInWindow, useMenuDismiss } from './popup'

export interface QuickCommandsTarget {
  sessionId: string
  x: number
  y: number
  mode: 'run' | 'insert'
}

export function QuickCommandsMenu(props: {
  target: QuickCommandsTarget
  folder: string
  commands: readonly [string, QuickCommand][]
  previewFolder?: string
  /** `trust`: the folder the person just said they trust, to start it. */
  onPreview: (preview: ProjectPreview, trust?: string) => boolean
  onUse: (command: QuickCommand) => boolean
  onSave: (id: string | undefined, command: QuickCommand) => void
  onDelete: (id: string) => void
  terminalOutput?: {
    copyRecent: () => void
    selectAll: () => void
    jumpToLatest: () => void
  }
  onClose: () => void
}) {
  const { x, y, mode } = props.target
  const menu = useRef<HTMLDivElement>(null)
  const [opener] = useState(() => document.activeElement)
  const [draft, setDraft] = useState<{ id?: string; name: string; command: string; global?: true; previewUrl?: string }>()
  const [failed, setFailed] = useState(false)
  const [previews, setPreviews] = useState<ProjectPreviews>({ entries: [] })
  /** The preview picked in a folder not trusted yet: asked about before it starts. */
  const [asking, setAsking] = useState<StartedPreview>()
  const command = draft && cleanQuickCommand({ ...draft, folder: draft.global ? undefined : props.folder })
  const invalidPreview = !!draft?.previewUrl?.trim() && !cleanCommandPreviewUrl(draft.previewUrl)
  const editing = !!draft
  const startPreview = (preview: ProjectPreview, trust?: string) => {
    if (props.onPreview(preview, trust)) onClose()
    else {
      setAsking(undefined)
      setFailed(true)
    }
  }
  const count = props.commands.length + previews.entries.length
  const problems = previews.problems ?? []
  const previewFolder = props.previewFolder
  useEffect(() => {
    if (!previewFolder) return
    let open = true
    void window.oyakata.projectPreviews(previewFolder).then(
      (result) => { if (open) setPreviews(result) },
      () => { if (open) setPreviews({ entries: [], invalid: true }) },
    )
    return () => { open = false }
  }, [previewFolder])
  const position = useInWindow(menu, x, y)
  useLayoutEffect(() => {
    if (!editing && !menu.current?.contains(document.activeElement)) {
      menu.current?.querySelector<HTMLButtonElement>('button')?.focus()
    }
  }, [editing, count, asking])
  const { onClose, terminalOutput } = props
  const pick = (action: () => void) => () => {
    onClose()
    action()
  }
  useMenuDismiss(menu, onClose, opener instanceof HTMLElement ? opener : undefined)

  return (
    <div className="options-menu tab-menu quick-commands-menu" role="dialog" aria-label={t('Quick commands')} ref={menu} style={position} onMouseDown={(event) => event.stopPropagation()}>
      <div className="quick-commands-head" title={props.folder}>{t('Quick commands')}</div>
      {draft ? (
        <form className="quick-command-form" onSubmit={(event) => {
          event.preventDefault()
          if (!command || invalidPreview) return
          props.onSave(draft.id, command)
          setDraft(undefined)
        }}>
          <label>
            {t('Name')}
            <input autoFocus value={draft.name} maxLength={QUICK_COMMAND_NAME_MAX} onChange={(event) => setDraft({ ...draft, name: event.currentTarget.value })} />
          </label>
          <label>
            {t('Shell command')}
            <input value={draft.command} maxLength={QUICK_COMMAND_MAX} spellCheck={false} onChange={(event) => setDraft({ ...draft, command: event.currentTarget.value })} />
          </label>
          <label>
            {t('Command scope')}
            <select
              value={draft.global ? 'global' : 'project'}
              onChange={(event) => setDraft({ ...draft, global: event.currentTarget.value === 'global' ? true : undefined })}
            >
              <option value="project">{t('This project')}</option>
              <option value="global">{t('All projects')}</option>
            </select>
          </label>
          <label>
            {t('Local preview address')}
            <input value={draft.previewUrl ?? ''} maxLength={2048} spellCheck={false} autoCapitalize="off"
              placeholder="http://localhost:3000" aria-invalid={invalidPreview}
              onChange={(event) => setDraft({ ...draft, previewUrl: event.currentTarget.value })} />
          </label>
          {invalidPreview && <p className="menu-note" role="alert">{t('Enter a local HTTP or HTTPS URL without credentials, a query, or a fragment.')}</p>}
          <div className="quick-command-buttons">
            <button type="button" className="mini" onClick={() => setDraft(undefined)}>{t('Cancel')}</button>
            <button type="submit" className="primary" disabled={!command || invalidPreview}>{t('Save')}</button>
          </div>
        </form>
      ) : asking && previews.trust ? (
        <div className="folder-trust preview-trust" role="alertdialog" aria-label={t('Trust this folder?')}>
          <strong>{t('Do you trust the files in this folder?')}</strong>
          <FolderTrustPath folder={previews.trust} />
          <span>{t('Agents read the instructions in this folder and can run what is in it. Trust it only if you know where it came from.')}</span>
          <span>{t('This preview runs:')}</span>
          <code className="preview-trust-command">{asking.command}</code>
          {asking.folder && <span>{t('In the folder {folder}', { folder: asking.folder })}</span>}
          <span className="folder-trust-answers">
            <button type="button" className="mini" onClick={() => setAsking(undefined)}>{t('Cancel')}</button>
            <button type="button" className="primary" onClick={() => startPreview(asking, previews.trust)}>{t('Trust this folder')}</button>
          </span>
        </div>
      ) : (
        <>
          {terminalOutput && (
            <>
              <button className="menu-item" onClick={pick(terminalOutput.copyRecent)}>{t('Copy recent output')}</button>
              <button className="menu-item" onClick={pick(terminalOutput.selectAll)}>{t('Select all')}</button>
              <button className="menu-item" onClick={pick(terminalOutput.jumpToLatest)}>{t('Jump to latest')}</button>
            </>
          )}
          {props.commands.map(([id, saved]) => (
            <div className="quick-command-row" key={id}>
              <button
                className="menu-item"
                aria-label={mode === 'run' ? t('Run {name}', { name: saved.name }) : t('Insert {name}', { name: saved.name })}
                title={saved.command}
                onClick={() => {
                  if (props.onUse(saved)) onClose()
                  else setFailed(true)
                }}
              >
                <span className="mi-text">
                  <span className="mi-label">{saved.name}</span>
                  <span className="mi-detail">{saved.global ? t('{command} · All projects', { command: saved.command }) : saved.command}</span>
                </span>
              </button>
              <button className="mini" aria-label={t('Edit {name}', { name: saved.name })} onClick={() => setDraft({ id, ...saved })}>{t('Edit')}</button>
              <button className="mini" aria-label={t('Delete {name}', { name: saved.name })} onClick={() => {
                if (confirm(t('Delete the quick command "{name}"?', { name: saved.name }))) props.onDelete(id)
              }}>{t('Delete')}</button>
            </div>
          ))}
          {previews.entries.map((preview) => (
            <button key={preview.id} className="menu-item"
              aria-label={'url' in preview ? t('Open project preview {name}', { name: preview.name }) : t('Start project preview {name}', { name: preview.name })}
              onClick={() => {
                if (previews.trust && !('url' in preview)) setAsking(preview)
                else startPreview(preview)
              }}>
              <span className="mi-text">
                <span className="mi-label">{preview.name}</span>
                <span className="mi-detail">{t('Project preview · {command}', { command: 'url' in preview ? preview.url : preview.executable })}</span>
              </span>
            </button>
          ))}
          {problems.map((problem) => (
            <p className="menu-note" role="alert" key={problem.place}>
              {sentences(t('Project preview {name} is left out.', { name: problem.name ?? `#${problem.place}` }), t(problem.why, problem.values))}
            </p>
          ))}
          {previews.invalid && <p className="menu-note" role="alert">{t('Could not read the project preview configuration.')}</p>}
          {failed && <p className="menu-note" role="alert">{t('This terminal is unavailable.')}</p>}
          <button className="menu-item" onClick={() => {
            setFailed(false)
            setDraft({ name: '', command: '' })
          }}>{t('Add command…')}</button>
        </>
      )}
    </div>
  )
}
