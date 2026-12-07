// Every message a page sends to the main process is checked here, once, before any handler hears
// it: only the app's own page, in the top frame of one of the app's windows, is listened to (see
// ipcSender.ts). The app's windows load nothing else (see windowManager.ts), and the pages that
// show other content (the browser's and the HTML preview's <webview>s) have no preload to send
// with. This keeps every handler shut all the same, should a page ever run a script it should not,
// without each handler having to check.
//
// Set up as this module loads: index.ts imports it before any module that sets up a handler
// (quit.ts sets up its own as it loads).

import { ipcMain, type IpcMainEvent, type IpcMainInvokeEvent } from 'electron'
import { join } from 'node:path'
import { windowOf } from './mainContext'
import { type AppPage, isAppPageUrl, refusalOf } from './ipcSender'

/** The app's page, as its windows load it (see loadPage in windowManager.ts). */
export const appPage: AppPage = { devServer: process.env.ELECTRON_RENDERER_URL, file: join(__dirname, '../renderer/index.html') }

/** Refusals written to the log: the first ones only, so a page sending again and again cannot fill it. */
const LOGGED_MAX = 20
let logged = 0

/** Whether a message is from the app's page; when not, the first few are written to the log. */
function fromAppPage(event: IpcMainEvent | IpcMainInvokeEvent, channel: string | symbol): boolean {
  const refusal = refusalOf(event, (page) => windowOf(page) !== undefined, (url) => isAppPageUrl(url, appPage))
  if (refusal === null) return true
  if (logged < LOGGED_MAX) {
    logged++
    console.warn(`Refused a message on ${String(channel)} from page ${event.sender.id}: ${refusal}`)
  }
  return false
}

// What a page asks for (ipcRenderer.invoke): a refused one is answered with an error.
type Handler = (event: IpcMainInvokeEvent, ...args: any[]) => unknown
const guarded = (channel: string, listener: Handler): Handler => (event, ...args) => {
  if (!fromAppPage(event, channel)) throw new Error(`${channel} answers only the app's page`)
  return listener(event, ...args)
}
const handle = ipcMain.handle.bind(ipcMain)
const handleOnce = ipcMain.handleOnce.bind(ipcMain)
ipcMain.handle = (channel: string, listener: Handler) => handle(channel, guarded(channel, listener))
ipcMain.handleOnce = (channel: string, listener: Handler) => handleOnce(channel, guarded(channel, listener))

// What a page sends (ipcRenderer.send): Electron hands it to ipcMain as an event named for its
// channel, with the page's message first. A refused one reaches no listener. Anything else emitted
// here (none is, today) is not a page's and goes on as it is.
const emit = ipcMain.emit.bind(ipcMain)
ipcMain.emit = (channel: string | symbol, ...args: any[]): boolean => {
  const event: unknown = args[0]
  const fromPage = typeof event === 'object' && event !== null && 'sender' in event
  if (fromPage && !fromAppPage(event as IpcMainEvent, channel)) return false
  return emit(channel, ...args)
}
