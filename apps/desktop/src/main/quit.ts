// Quitting: asked first while agents work, and after the file edits a window holds.
import { app, BrowserWindow, dialog, ipcMain } from 'electron'
import { type AppWindow, hiddenWindow, openWindows, statuses, ui } from './mainContext'
import { showWindow } from './windowManager'

/**
 * Quitting stops every agent. When one is working (as its hooks say), the page asks once
 * whether to stop it; it says it is asking, or a page that does not answer (stuck, gone)
 * would keep the app from quitting, so without that word in a few seconds the app quits.
 */
export const quitState = { agreed: false, asked: false }
const QUIT_ASK_WAIT_MS = 3_000
let quitAskTimer: ReturnType<typeof setTimeout> | null = null

export function confirmDiscardFileEdits(w: BrowserWindow): boolean {
  if (hiddenWindow) {
    const test = globalThis as { oyakataTestMainQuestions?: string[]; oyakataTestMainSayNo?: boolean }
    test.oyakataTestMainQuestions = [...(test.oyakataTestMainQuestions ?? []), 'Discard unsaved file edits?']
    return !test.oyakataTestMainSayNo
  }
  const ja = ui.language === 'ja'
  return dialog.showMessageBoxSync(w, {
    type: 'question',
    message: ja ? '未保存のファイルの変更を破棄しますか？' : 'Discard unsaved file edits?',
    buttons: ja ? ['キャンセル', '破棄'] : ['Cancel', 'Discard'],
    defaultId: 0,
    cancelId: 0,
  }) === 1
}

/** Ask before stopping the host or starting an update, while cancelling still keeps everything running. */
function allowDiscardOnQuit(): boolean {
  const draft = openWindows().find((entry) => entry.hasFileEdits)
  if (!draft) return true
  showWindow(draft.win)
  return confirmDiscardFileEdits(draft.win)
}

export function finishFileSaves(entry: AppWindow): void {
  const saves = entry.fileSaves
  entry.fileSaves = undefined
  saves?.finish()
}

let quitWaitingForFileSaves = false

/** Wait for the renderer to report the final draft state before offering to discard it. */
export function quitAfterFileSaves(quit: () => void): void {
  if (quitState.agreed || quitWaitingForFileSaves) return
  const saves = openWindows().flatMap((entry) => entry.fileSaves ? [entry.fileSaves.done] : [])
  if (saves.length) {
    quitWaitingForFileSaves = true
    void Promise.all(saves).then(() => {
      quitWaitingForFileSaves = false
      quitAfterFileSaves(quit)
    })
    return
  }
  if (!allowDiscardOnQuit()) {
    forgetQuitQuestion()
    return
  }
  quitState.agreed = true
  quit()
}

export function quitNow(): void {
  quitAfterFileSaves(() => app.quit())
}

export function askToQuit(): void {
  // No page to ask (the window folded, or its page gone), or several windows (each page knows
  // the sessions it draws, the main process all of them): asked here, from the statuses.
  const open = openWindows()
  const w = open.length === 1 ? open[0]!.win : null
  if (!w || w.webContents.isCrashed()) return askHere()
  if (quitState.asked) return
  quitState.asked = true
  quitAskTimer = setTimeout(quitNow, QUIT_ASK_WAIT_MS)
  // A minimized window would hide the question.
  if (w.isMinimized()) w.restore()
  w.webContents.send('app:quit-asked')
}

/**
 * Quitting with no page to ask: when agents work (as their hooks say), the app asks itself, in
 * the page's words. A test run keeps the question in the app (globalThis.oyakataTestMainQuestions)
 * and is answered no while globalThis.oyakataTestMainSayNo is set.
 */
function askHere(): void {
  const n = [...statuses.values()].filter((s) => s.source === 'hooks' && (s.status === 'working' || s.status === 'needs-approval' || s.status === 'background')).length
  if (!n) return quitNow()
  if (quitState.asked) return
  quitState.asked = true
  const ja = ui.language === 'ja'
  const message = ja
    ? `${n} 件のセッションが作業中です。それでも終了しますか？いったん止まり、次に親方を起動したときに、続きを頼みます。`
    : n === 1
      ? '1 session is working. Quit anyway? It stops now, and is asked to go on when Oyakata starts again.'
      : `${n} sessions are working. Quit anyway? They stop now, and are asked to go on when Oyakata starts again.`
  const answered = (yes: boolean) => {
    quitState.asked = false
    if (yes) quitNow()
  }
  if (hiddenWindow) {
    const test = globalThis as { oyakataTestMainQuestions?: string[]; oyakataTestMainSayNo?: boolean }
    test.oyakataTestMainQuestions = [...(test.oyakataTestMainQuestions ?? []), message]
    return answered(!test.oyakataTestMainSayNo)
  }
  void dialog
    .showMessageBox({ type: 'question', message, buttons: ja ? ['終了', 'キャンセル'] : ['Quit', 'Cancel'], defaultId: 1, cancelId: 1, noLink: true })
    .then((r) => answered(r.response === 0), () => answered(false))
}

/** The page went away or loaded again while it asked: its answer will not come. */
export function forgetQuitQuestion(): void {
  if (quitAskTimer) clearTimeout(quitAskTimer)
  quitAskTimer = null
  quitState.asked = false
}

// The page is about to ask: the app waits for the answer, and the window, which may be closed
// to its icon, comes back to show the question.
ipcMain.handle('app:quit-asking', () => {
  if (quitAskTimer) clearTimeout(quitAskTimer)
  quitAskTimer = null
  showWindow()
})
ipcMain.on('app:quit-answer', (_e, answer: unknown) => {
  if (quitAskTimer) clearTimeout(quitAskTimer)
  quitAskTimer = null
  quitState.asked = false
  if (answer === true) quitNow()
})
