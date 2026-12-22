import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import '@xterm/xterm/css/xterm.css'
import './styles.css'
import { App } from './App'
import { ErrorBoundary } from './errorBoundary'
import { watchPageProblems } from './pageProblems'
import { startSpinning } from './spin'
import { onKept } from './storage'

// The first paint, before the saved state is read, in the theme the window was made in (it
// follows the saved theme, and the main process passes it), so a dark app does not draw a
// light frame first.
const params = new URLSearchParams(window.location.search)
const startTheme = params.get('theme')
document.documentElement.dataset.theme = startTheme === 'dark' || startTheme === 'light' ? startTheme : window.matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light'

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
onKept(() => window.oyakata.pageStorageChanged())
createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <ErrorBoundary place="app">
      <App />
    </ErrorBoundary>
  </StrictMode>,
)
