// Inside a submodule's row in Changes: the files changed in it, each with its lines. Only to be read:
// they are staged and committed in the submodule's own folder.

import { useEffect, useState, type ReactNode } from 'react'
import type { BranchFile, ChangeGroup, RecordedPatch, UncommittedScope } from '@oyakata/core'
import type { ChangesComparison, SubmoduleChanges } from '../../shared/api'
import { readingChanges } from './changesPace'
import { DiffView } from './chatDiff'
import { t } from './i18n'

interface In {
  folder: string
  group: ChangeGroup
  scope?: UncommittedScope
  comparison?: ChangesComparison
  /** The submodule, as the changes list it. */
  file: BranchFile
}

/** Read again as the changes are. `undefined`: not read yet. */
function useRead<T>(folder: string, key: string, of: BranchFile, read: () => Promise<T | null>): T | null | undefined {
  const [found, setFound] = useState<{ key: string; value: T | null }>()
  useEffect(() => {
    let live = true
    void readingChanges(folder, read()).then((value) => live && setFound({ key, value }), () => live && setFound({ key, value: null }))
    return () => { live = false }
  }, [folder, key, of])
  return found?.key === key ? found.value : undefined
}

/** `children`: shown in its place when what is inside cannot be read, or no file in it changed. */
export function SubmoduleFiles({ children, ...at }: In & { children: ReactNode }) {
  const { folder, group, scope, comparison, file } = at
  const inside = useRead<SubmoduleChanges>(folder, JSON.stringify([folder, group, file.oldPath, file.path, scope, comparison]), file, () => window.oyakata.submoduleChanges(folder, group, file.path, scope, comparison, file.oldPath))
  if (inside === undefined) return <p className="changes-note">{t('Loading…')}</p>
  if (!inside?.files.length) return children
  return <>
    {inside.before && inside.after && inside.before !== inside.after && <p className="changes-note">{inside.before.slice(0, 7)} → {inside.after.slice(0, 7)}</p>}
    <ul className="changes-submodule" aria-label={t('Files changed in {name}', { name: file.path })}>
      {inside.files.map((f) => <SubmoduleFile key={JSON.stringify([f.oldPath, f.path])} {...at} inner={f} />)}
    </ul>
    {inside.more && <p className="changes-note">{t('More new files are not listed.')}</p>}
  </>
}

function SubmoduleFile({ inner, ...at }: In & { inner: BranchFile }) {
  const [shown, setShown] = useState(false)
  const name = inner.path.split('/').pop() || inner.path
  const dir = inner.path.slice(0, inner.path.length - name.length)
  return (
    <li className={`changes-file ${shown ? 'open' : ''}`}>
      <div className="changes-file-heading">
        <button type="button" className="changes-file-row" aria-expanded={shown} title={inner.oldPath ? `${inner.oldPath} → ${inner.path}` : inner.path} onClick={() => setShown(!shown)}>
          <span className="changes-name">{name}</span>
          {dir && <span className="changes-dir">{dir}</span>}
          {(inner.untracked || inner.created) && <span className="changes-tag">{t('New')}</span>}
          {inner.oldPath && <span className="changes-tag">{t('Moved')}</span>}
          <span className="changes-nums">
            {inner.insideOnly ? t('Changes inside a submodule') : inner.uncounted ? <span title={t('Too large to count its lines')}>?</span> : inner.binary ? t('Binary')
              : <><span className="add">+{inner.added}</span> <span className="del">−{inner.removed}</span></>}
          </span>
        </button>
      </div>
      {shown && <SubmoduleLines {...at} inner={inner} />}
    </li>
  )
}

function SubmoduleLines({ folder, group, scope, comparison, file, inner }: In & { inner: BranchFile }) {
  const patch = useRead<RecordedPatch>(folder, JSON.stringify([folder, group, file.oldPath, file.path, inner.oldPath, inner.path, scope, comparison]), inner,
    () => window.oyakata.submoduleDiff(folder, group, file.path, inner.path, inner.oldPath, scope, comparison, file.oldPath))
  if (patch === undefined) return <p className="changes-note">{t('Loading…')}</p>
  return patch?.lines.length ? <DiffView lines={patch.lines} /> : <p className="changes-note">{t('This change cannot be shown line by line')}</p>
}
