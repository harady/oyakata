import { app, clipboard, dialog, type BrowserWindow } from 'electron'
import { release, type } from 'node:os'
import { aboutLines, REPOSITORY_URL, type AboutFacts } from '@oyakata/core'
import { openUrl } from './outsideApp'

declare const __BUILD_COMMIT__: string
declare const __BUILD_DATE__: string

/** The facts of this build, for the About box. */
export function aboutFacts(): AboutFacts {
  return {
    version: app.getVersion(),
    commit: __BUILD_COMMIT__,
    built: __BUILD_DATE__,
    electron: process.versions.electron ?? '',
    chromium: process.versions.chrome ?? '',
    node: process.versions.node,
    v8: process.versions.v8,
    os: `${type()} ${process.arch} ${release()}`,
  }
}

function aboutText(productName: string): string {
  return `${productName}\n${aboutLines(aboutFacts()).join('\n')}`
}

/**
 * The About box: the facts only, with Copy to put them in a bug report and a link to the
 * source. In a test run, what it would show is noted instead.
 */
export async function showAbout(w: BrowserWindow, productName: string, hiddenWindow: boolean, uiLanguage: 'en' | 'ja'): Promise<void> {
  const text = aboutText(productName)
  const [, ...facts] = text.split('\n')
  if (hiddenWindow) {
    ;(globalThis as { oyakataTestAbout?: unknown }).oyakataTestAbout = text
    return
  }
  const ja = uiLanguage === 'ja'
  const buttons = ja ? ['OK', 'コピー', 'GitHub'] : ['OK', 'Copy', 'GitHub']
  const { response } = await dialog.showMessageBox(w, {
    type: 'info',
    title: ja ? `${productName} について` : `About ${productName}`,
    message: productName,
    detail: facts.join('\n'),
    buttons,
    defaultId: 0,
    cancelId: 0,
    noLink: true,
  })
  if (response === 1) clipboard.writeText(text)
  if (response === 2) void openUrl(REPOSITORY_URL)
}
