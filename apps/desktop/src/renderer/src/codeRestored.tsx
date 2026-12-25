// After a chat's code was put back: the way to undo that, until the note is closed or what the files
// held is no longer kept (see main/filesBefore.ts). The conversation is left as it is.
import { useEffect, useState } from 'react'
import type { FilesBefore } from '../../shared/filesBefore'
import { shortPath } from './chatFormat'
import { t } from './i18n'
import { someNames } from './someNames'

export function CodeRestored(props: { sessionId: string; folder: string; busy: boolean }) {
  const { sessionId, folder } = props
  const [kept, setKept] = useState<FilesBefore | null>(null)
  const [doing, setDoing] = useState(false)
  const [said, setSaid] = useState('')
  useEffect(() => {
    let last = 0
    const read = () => {
      const turn = ++last
      void window.oyakata.filesBefore(sessionId).then((now) => { if (turn === last) setKept(now) }, () => {})
    }
    read()
    const stop = window.oyakata.onFilesBefore(read)
    return () => {
      last = -1
      stop()
    }
  }, [sessionId])
  if (!kept && !said) return null
  const names = (paths: readonly string[], between: string) => someNames(paths.map((path) => shortPath(path, folder)), 10, between)
  const undo = async () => {
    if (!kept) return
    setDoing(true)
    setSaid('')
    try {
      let result = await window.oyakata.bringFilesBack(kept.id, false)
      if ('changed' in result) {
        if (!confirm([t('Undo the file changes?'), t('These files were changed after the code was restored. Those changes will be lost:'), names(result.changed, '\n')].join('\n\n'))) return
        result = await window.oyakata.bringFilesBack(kept.id, true)
      }
      if ('gone' in result) setSaid(t('What the files held is no longer kept.'))
      else if ('left' in result && result.left.length) setSaid(`${t('These files could not be brought back:')} ${names(result.left, ', ')}`)
    } catch {
      setSaid(`${t('These files could not be brought back:')} ${names(kept.files, ', ')}`)
    } finally {
      setDoing(false)
    }
  }
  const close = () => {
    setSaid('')
    void window.oyakata.dropFilesBefore(sessionId)
  }
  const label = t(kept ? 'Close and delete the kept copies' : 'Close')
  return (
    <div className="code-restored-dock"><div className="composer-note code-restored" role="status">
      <span title={kept?.files.join('\n')}>
        {said || (kept!.files.length === 1 ? t('Code restored. 1 file changed.') : t('Code restored. {n} files changed.', { n: kept!.files.length }))}
      </span>
      {kept && (
        <button type="button" className="mini" disabled={doing || props.busy} title={props.busy ? t('Available when the chat is idle') : kept.files.join('\n')} onClick={() => void undo()}>
          {t('Undo file changes')}
        </button>
      )}
      <button type="button" className="mini" disabled={doing} title={label} aria-label={label} onClick={close}>×</button>
    </div></div>
  )
}
