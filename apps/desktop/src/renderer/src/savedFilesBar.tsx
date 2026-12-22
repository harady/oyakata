// One line under the top bar when a file the app keeps was found damaged or could not be read at
// the start (see the main process's fileInPlace.ts). Gone once dismissed.

import { useEffect, useState } from 'react'
import type { SavedFileProblem } from '@oyakata/core'
import { t } from './i18n'

const SAID: Readonly<Record<SavedFileProblem['what'], string>> = {
  restored: '{names} was damaged. The copy saved just before is in use, and the damaged file was kept beside it.',
  lost: '{names} was damaged and has no earlier copy. The damaged file was kept beside it.',
  held: '{names} could not be read, so it is left as it is and changes to it are not saved. Restart Oyakata to try again.',
}

export function SavedFilesBar() {
  const [problems, setProblems] = useState<SavedFileProblem[]>([])
  useEffect(() => {
    void window.oyakata.savedFileProblems().then(setProblems, () => {})
  }, [])
  return (
    <>
      {(Object.keys(SAID) as SavedFileProblem['what'][]).map((what) => {
        const names = [...new Set(problems.filter((p) => p.what === what).map((p) => p.name))].join(', ')
        if (!names) return null
        return (
          <div key={what} className="sign-in-bar usage-limit saved-files-bar" role="alert">
            <span>{t(SAID[what], { names })}</span>
            <button className="mini" onClick={() => setProblems((all) => all.filter((p) => p.what !== what))}>{t('Dismiss')}</button>
          </div>
        )
      })}
    </>
  )
}
