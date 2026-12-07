import assert from 'node:assert/strict'
import { resolve } from 'node:path'
import test from 'node:test'
import { pathToFileURL } from 'node:url'
import { isAppPageUrl, refusalOf, type SenderFrame } from './main/ipcSender.ts'

// A folder with a space and letters outside ASCII, as a user's may be.
const file = resolve('Program Files', 'オヤカタ', 'out', 'renderer', 'index.html')
const built = { file }
const page = pathToFileURL(file)

test('the built page is the app’s, whatever its query and fragment', () => {
  assert.equal(isAppPageUrl(page.href, built), true)
  assert.equal(isAppPageUrl(`${page.href}?theme=dark&test=1#top`, built), true)
})

test('another file, another scheme or no address at all is not the app’s page', () => {
  assert.equal(isAppPageUrl(pathToFileURL(resolve('Program Files', 'オヤカタ', 'out', 'renderer', 'other.html')).href, built), false)
  assert.equal(isAppPageUrl(pathToFileURL(resolve('elsewhere', 'index.html')).href, built), false)
  assert.equal(isAppPageUrl('about:blank', built), false)
  assert.equal(isAppPageUrl('https://example.com/index.html', built), false)
  assert.equal(isAppPageUrl('data:text/html,<p>hi</p>', built), false)
  assert.equal(isAppPageUrl('', built), false)
  assert.equal(isAppPageUrl('not an address', built), false)
})

test('on Windows, a path’s letters may come in either case; elsewhere they are told apart', () => {
  if (process.platform === 'win32') assert.equal(isAppPageUrl('file:///c:/apps/oyakata/out/renderer/index.html?theme=light', { file: 'C:\\Apps\\Oyakata\\out\\renderer\\index.html' }), true)
  else assert.equal(isAppPageUrl('file:///apps/oyakata/out/renderer/index.html', { file: '/apps/Oyakata/out/renderer/index.html' }), false)
})

test('under development, the development server’s page is the app’s, and no other origin is', () => {
  const dev = { devServer: 'http://localhost:5173', file }
  assert.equal(isAppPageUrl('http://localhost:5173/?theme=dark', dev), true)
  assert.equal(isAppPageUrl('http://localhost:5174/?theme=dark', dev), false)
  assert.equal(isAppPageUrl('http://127.0.0.1:5173/', dev), false)
  assert.equal(isAppPageUrl('http://localhost:5173/other.html', dev), false)
  // The built file is not what a development window shows.
  assert.equal(isAppPageUrl(page.href, dev), false)
})

test('a message is heard only from the top frame of one of the app’s windows, showing its page', () => {
  const top: SenderFrame = { url: `${page.href}?theme=dark` }
  const window = { isDestroyed: () => false, mainFrame: top }
  const isAppWindow = (p: typeof window) => p === window
  const isAppPage = (url: string) => isAppPageUrl(url, built)
  assert.equal(refusalOf({ sender: window, senderFrame: top }, isAppWindow, isAppPage), null)

  // A frame inside the page, even one showing the same address.
  assert.equal(refusalOf({ sender: window, senderFrame: { url: top.url } }, isAppWindow, isAppPage), 'not the top frame')
  // The frame went away (navigated or closed) before the message was read.
  assert.equal(refusalOf({ sender: window, senderFrame: null }, isAppWindow, isAppPage), 'its frame is gone')
  // A page that is not one of the app's windows: a <webview>, a window the app did not make.
  const guest = { isDestroyed: () => false, mainFrame: { url: top.url } }
  assert.equal(refusalOf({ sender: guest, senderFrame: guest.mainFrame }, isAppWindow, isAppPage), 'not a window of the app')
  // A window of the app whose top frame shows something else.
  const elsewhere = { isDestroyed: () => false, mainFrame: { url: 'https://example.com/' } }
  assert.equal(refusalOf({ sender: elsewhere, senderFrame: elsewhere.mainFrame }, () => true, isAppPage), 'another page')
  // A window already closed.
  const closed = { isDestroyed: () => true, mainFrame: top }
  assert.equal(refusalOf({ sender: closed, senderFrame: top }, () => true, isAppPage), 'not a window of the app')
})
