// A project's other folders in the settings: listed, added (asking once whether each is trusted) and removed.

import { useEffect, useRef, useState } from 'react'
import {
  cleanProjectFolders,
  folderName,
  PROJECT_FOLDERS_MAX,
  projectPreference,
  setRepositoryPreference,
  trustedWithoutLook,
  trustFolder,
  usableProjectFolder,
  type AppState,
} from '@oyakata/core'
import { FolderTrustPath } from './folderTrustPath'
import { t } from './i18n'
import { SettingRow } from './settingRow'

export function ProjectFoldersSetting(props: { state: AppState; folder: string; update: (fn: (s: AppState) => AppState) => void }) {
  const { folder } = props
  const others = projectPreference(props.state.settings, folder)?.folders ?? []
  const [asking, setAsking] = useState<{ project: string; folder: string }>()
  const [error, setError] = useState<{ project: string; text: string }>()
  const change = (state: AppState, folders: (now: readonly string[]) => string[]) =>
    setRepositoryPreference(state, folder, { folders: folders(projectPreference(state.settings, folder)?.folders ?? []) }, window.oyakata.platform)
  const add = async () => {
    setError(undefined)
    const picked = await window.oyakata.pickFolder().catch(() => null)
    if (!picked) return
    if (!usableProjectFolder(picked)) return setError({ project: folder, text: t('Choose a folder on this computer.') })
    if (!cleanProjectFolders([picked], folder)) return setError({ project: folder, text: t('This is the project’s own folder.') })
    if (trustedWithoutLook(props.state.settings, picked)) props.update((s) => change(s, (now) => [...now, picked]))
    else setAsking({ project: folder, folder: picked })
  }
  const trust = (picked: string) => {
    setAsking(undefined)
    props.update((s) => change(trustFolder(s, picked), (now) => [...now, picked]))
    void window.oyakata.realFolder(picked).catch(() => null).then((place) => place && props.update((s) => trustFolder(s, picked, place)))
  }
  const asked = asking?.project === folder ? asking.folder : undefined
  // Asked under the row, which may be the last in sight.
  const card = useRef<HTMLDivElement>(null)
  useEffect(() => {
    if (asked) card.current?.scrollIntoView({ block: 'nearest' })
  }, [asked])
  return (
    <SettingRow
      className="project-folders"
      name={t('Other folders')}
      note={t('Agents that start in this project can read and change these folders too.')}
      below={(others.length > 0 || asked || error?.project === folder) && (
        <>
          {others.length > 0 && (
            <div className="create-bot-folders" role="group" aria-label={t('Other folders')}>
              {others.map((path) => (
                <span key={path} className="create-bot-folder" title={path}>
                  {folderName(path)}
                  <button type="button" aria-label={t('Remove {folder}', { folder: folderName(path) })} onClick={() => props.update((s) => change(s, (now) => now.filter((f) => f !== path)))}>×</button>
                </span>
              ))}
            </div>
          )}
          {asked && (
            <div ref={card} className="composer-note folder-trust" role="alertdialog" aria-label={t('Trust this folder?')}>
              <strong>{t('Do you trust the files in this folder?')}</strong>
              <FolderTrustPath folder={asked} />
              <span>{t('Agents read the instructions in this folder and can run what is in it. Trust it only if you know where it came from.')}</span>
              <span className="folder-trust-answers">
                <button type="button" onClick={() => setAsking(undefined)}>{t('Cancel')}</button>
                <button type="button" className="primary" onClick={() => trust(asked)}>{t('Trust and add')}</button>
              </span>
            </div>
          )}
          {error?.project === folder && <p className="hint" role="alert">{error.text}</p>}
        </>
      )}
    >
      {others.length < PROJECT_FOLDERS_MAX && <button type="button" className="mini" onClick={() => void add()}>{t('Add folder…')}</button>}
    </SettingRow>
  )
}
