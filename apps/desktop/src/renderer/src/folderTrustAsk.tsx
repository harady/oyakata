// Whether a folder is trusted, asked over the button that was pressed in it (Commit, Push, another branch).
// Once it is, what was pressed goes on by itself.

import { useEffect, useRef } from 'react'
import { createRoot } from 'react-dom/client'
import { FolderTrustPath } from './folderTrustPath'
import { t } from './i18n'
import { trustFolderHere } from './terminalPool'

/** How long the answer may take to reach where Git runs, another machine perhaps. */
const REACHES_MS = 5_000
const NOT_TRUSTED = 'The folder is not trusted yet'

const asksAbout = (result: unknown): string | undefined =>
  result && typeof result === 'object' && 'trust' in result && typeof result.trust === 'string' ? result.trust : undefined

/**
 * Does what `run` does, asking first when it says a folder is to be trusted (it has done nothing then).
 * Undefined when the person did not trust it. `working`: told that nothing runs while they are asked.
 */
export async function trusting<T>(run: () => Promise<T>, working: (now: boolean) => void): Promise<T | undefined> {
  let result = await run()
  const folder = asksAbout(result)
  if (!folder) return result
  working(false)
  if (!(await askFolderTrust(folder))) return undefined
  working(true)
  trustFolderHere(folder)
  for (const until = Date.now() + REACHES_MS; asksAbout(result) && Date.now() < until;) {
    await new Promise((done) => setTimeout(done, 100))
    result = await run()
  }
  return asksAbout(result) ? { ...result, error: NOT_TRUSTED } : result
}

function askFolderTrust(folder: string): Promise<boolean> {
  return new Promise((answered) => {
    const from = document.activeElement
    const place = document.body.appendChild(document.createElement('div'))
    const root = createRoot(place)
    root.render(<TrustDialog folder={folder} onAnswer={(trusted) => {
      root.unmount()
      place.remove()
      if (from instanceof HTMLElement) from.focus()
      answered(trusted)
    }} />)
  })
}

function TrustDialog({ folder, onAnswer }: { folder: string; onAnswer: (trusted: boolean) => void }) {
  const dialog = useRef<HTMLDialogElement>(null)
  useEffect(() => dialog.current?.showModal(), [])
  return (
    <dialog ref={dialog} className="modal folder-trust-dialog" role="alertdialog" aria-label={t('Trust this folder?')}
      onCancel={(event) => { event.preventDefault(); event.stopPropagation(); onAnswer(false) }}>
      <div className="folder-trust">
        <strong>{t('Do you trust the files in this folder?')}</strong>
        <FolderTrustPath folder={folder} />
        <span>{t('Git and agents can run commands set up in this folder, such as its hooks. Trust it only if you know where it came from.')}</span>
        <span className="folder-trust-answers">
          <button type="button" className="mini" onClick={() => onAnswer(false)}>{t('Cancel')}</button>
          <button type="button" className="primary" onClick={() => onAnswer(true)}>{t('Trust this folder')}</button>
        </span>
      </div>
    </dialog>
  )
}
