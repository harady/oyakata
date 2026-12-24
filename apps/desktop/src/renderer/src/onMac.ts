// What is said of another machine that is a Mac: macOS keeps some things from programs started over SSH.

import { useEffect, useState } from 'react'
import type { Machine } from '@oyakata/core'
import { t } from './i18n'

/** Whether `machine` is a Mac, once it has been reached. */
export function useOnMac(machine: Machine | null | undefined): boolean {
  const [mac, setMac] = useState(false)
  const kind = machine?.kind
  const name = machine?.name
  useEffect(() => {
    setMac(false)
    if (kind !== 'ssh' || !name) return
    let live = true
    void window.oyakata.machineSystem({ kind, name }).then((system) => live && setMac(system === 'darwin')).catch(() => undefined)
    return () => {
      live = false
    }
  }, [kind, name])
  return mac
}

/** Its Keychain, where Claude Code keeps its sign-in, is not read over SSH. */
export const macSignInText = (): string => t('A sign-in made on that Mac’s own screen may not work over SSH. Sign in again in the terminal this opens.')

/** For a folder that cannot be opened there: macOS guards some, such as Documents. */
export const macFolderText = (): string =>
  t('macOS may keep it from programs started over SSH. To allow them, turn on “Allow full disk access for remote users” in the Remote Login settings of that Mac.')
