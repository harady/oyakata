import assert from 'node:assert/strict'
import test from 'node:test'
import { APP_PAGE, isAppPageUrl, refusalOf, type SenderFrame } from './main/ipcSender.ts'

test('the built page is recognized with its theme, test flag and fragment', () => {
  assert.equal(isAppPageUrl('oyakata-app://desktop/index.html', APP_PAGE), true)
  assert.equal(isAppPageUrl(`${APP_PAGE}?theme=dark&test=1#top`, APP_PAGE), true)
})

test('only the desktop entry point is the app page', () => {
  for (const address of [
    'oyakata-app://other/index.html', 'oyakata-app://desktop:123/index.html',
    'oyakata-app://name@desktop/index.html', 'oyakata-app://desktop/mobile.html',
    'oyakata-app://desktop/previous.html', 'oyakata-app://desktop/index.html/other',
    'file:///apps/oyakata/out/renderer/index.html', 'https://desktop/index.html',
    'about:blank', 'data:text/html,<p>hi</p>', '', 'not an address',
  ]) assert.equal(isAppPageUrl(address, APP_PAGE), false, address)
})

test('under development only the development server page is accepted', () => {
  const dev = 'http://localhost:5173'
  assert.equal(isAppPageUrl('http://localhost:5173/?theme=dark', dev), true)
  assert.equal(isAppPageUrl('http://localhost:5174/?theme=dark', dev), false)
  assert.equal(isAppPageUrl('http://127.0.0.1:5173/', dev), false)
  assert.equal(isAppPageUrl('http://localhost:5173/other.html', dev), false)
  assert.equal(isAppPageUrl(APP_PAGE, dev), false)
})

test('a message is heard only from the top frame of one of the app’s windows, showing its page', () => {
  const top: SenderFrame = { url: `${APP_PAGE}?theme=dark` }
  const window = { isDestroyed: () => false, mainFrame: top }
  const isAppWindow = (p: typeof window) => p === window
  const isAppPage = (url: string) => isAppPageUrl(url, APP_PAGE)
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
