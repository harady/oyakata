import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import '@xterm/xterm/css/xterm.css'
import './styles.css'
import { App } from './App'
import { ErrorBoundary } from './errorBoundary'
import { watchFirstFrame } from './firstFrame'
import { watchPageProblems } from './pageProblems'
import { startSpinning } from './spin'
import { onKept } from './storage'

// The first paint's theme is set by start.ts, before this is loaded.
const params = new URLSearchParams(window.location.search)

// A test run (its window hidden off screen) asks its questions without windows of the
// system's: those would show on the user's screen whatever the window does, and could stay
// there. The questions are kept for the test to read, and answered yes unless the test says
// no to ones that hold some words.
if (params.get('test') === '1') {
  const test = globalThis as { oyakataTestDialogs?: string[]; oyakataTestSayNoTo?: string | null }
  test.oyakataTestDialogs = []
  window.confirm = (message?: string) => {
    const text = String(message ?? '')
    test.oyakataTestDialogs?.push(text)
    return !(test.oyakataTestSayNoTo && text.includes(test.oyakataTestSayNoTo))
  }
  window.alert = (message?: unknown) => {
    test.oyakataTestDialogs?.push(String(message ?? ''))
  }
}

watchPageProblems()
startSpinning()
watchFirstFrame((drawn) => window.oyakata.pageDrawn(drawn))
onKept(() => window.oyakata.pageStorageChanged())
createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <ErrorBoundary place="app">
      <App />
    </ErrorBoundary>
  </StrictMode>,
)

// Measuring only: a line that changes the build and nothing else.
;(globalThis as Record<string, unknown>).__measuringOnly = 1
