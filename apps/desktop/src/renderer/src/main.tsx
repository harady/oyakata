import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import '@xterm/xterm/css/xterm.css'
import './styles.css'
import { App } from './App'

// The first paint, before the saved state is read, in the theme the window was made in (it
// follows the saved theme, and the main process passes it), so a dark app does not draw a
// light frame first.
const startTheme = new URLSearchParams(window.location.search).get('theme')
document.documentElement.dataset.theme = startTheme === 'dark' || startTheme === 'light' ? startTheme : window.matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light'

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <App />
  </StrictMode>,
)
