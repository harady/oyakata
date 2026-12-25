// After a chat's code was put back, a turn's changes undone, or changes discarded: the way to undo that, until the note
// is closed or what the files held is no longer kept (see main/filesBefore.ts). A conversation is
// left as it is.
import { useEffect, useState } from 'react'
import type { FilesBefore } from '../../shared/filesBefore'
import { shortPath } from './chatFormat'
import { t } from './i18n'
import { someNames } from './someNames'

/** `owner`: whose files (see FilesBefore); `discarded`: they were changes discarded, not a chat's code; `turn`: a turn's. `onKept`: told what is kept, once read. */
export function FilesBeforeNote(props: { owner: string; folder: string; busy: boolean; discarded?: boolean; turn?: boolean; onDone?: () => void; onKept?: (kept: FilesBefore | null) => void }) {
  const { owner, folder, discarded, turn, onKept } = props
  const [kept, setKept] = useState<FilesBefore | null>(null)
  const [doing, setDoing] = useState(false)
  const [said, setSaid] = useState('')
  useEffect(() => {
    let last = 0
    const read = () => {
      const look = ++last
      void window.oyakata.filesBefore(owner).then((now) => {
        if (look !== last) return
        setKept(now)
        onKept?.(now)
      }, () => {})
    }
    read()
    const stop = window.oyakata.onFilesBefore(read)
    return () => {
      last = -1
      stop()
    }
  }, [owner, onKept])
  if (!kept && !said) return null
  const names = (paths: readonly string[], between: string) => someNames(paths.map((path) => shortPath(path, folder)), 10, between)
  const done = (files: readonly string[]) => {
    if (discarded) return files.length === 1 ? t('Changes in {file} discarded.', { file: shortPath(files[0]!, folder) }) : t('Changes in {n} files discarded.', { n: files.length })
    if (turn) return files.length === 1 ? t("The turn's changes were undone in {file}.", { file: shortPath(files[0]!, folder) }) : t("The turn's changes were undone in {n} files.", { n: files.length })
    return files.length === 1 ? t('Code restored. 1 file changed.') : t('Code restored. {n} files changed.', { n: files.length })
  }
  const undo = async () => {
    if (!kept) return
    setDoing(true)
    setSaid('')
    try {
      let result = await window.oyakata.bringFilesBack(kept.id, false)
      if ('changed' in result) {
        if (!confirm([t(discarded ? 'Bring the discarded changes back?' : turn ? "Redo the turn's changes?" : 'Undo the file changes?'), t(discarded ? 'These files were changed after the discard. Those changes will be lost:' : turn ? "These files were changed after the turn's changes were undone. Those changes will be lost:" : 'These files were changed after the code was restored. Those changes will be lost:'), names(result.changed, '\n')].join('\n\n'))) return
        result = await window.oyakata.bringFilesBack(kept.id, true)
      }
      if ('gone' in result) setSaid(t('What the files held is no longer kept.'))
      else if ('left' in result && result.left.length) setSaid(`${t('These files could not be brought back:')} ${names(result.left, ', ')}`)
    } catch {
      setSaid(`${t('These files could not be brought back:')} ${names(kept.files, ', ')}`)
    } finally {
      setDoing(false)
      props.onDone?.()
    }
  }
  const close = () => {
    setSaid('')
    void window.oyakata.dropFilesBefore(owner)
  }
  const label = t(kept ? 'Close and delete the kept copies' : 'Close')
  return (
    <div className={discarded || turn ? 'changes-kept' : 'code-restored-dock'}><div className="composer-note code-restored" role="status">
      <span title={kept?.files.join('\n')}>
        {said || done(kept!.files)}
      </span>
      {kept && (
        <button type="button" className="mini" disabled={doing || props.busy} title={props.busy && !discarded && !turn ? t('Available when the chat is idle') : kept.files.join('\n')} onClick={() => void undo()}>
          {t(discarded ? 'Undo' : turn ? 'Redo' : 'Undo file changes')}
        </button>
      )}
      <button type="button" className="mini" disabled={doing} title={label} aria-label={label} onClick={close}>×</button>
    </div></div>
  )
}
