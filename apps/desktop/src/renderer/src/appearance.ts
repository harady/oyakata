// How the app looks: the theme, text sizes and terminal look chosen in the settings, drawn on the
// page and its terminals.
import { useEffect, useState } from 'react'
import {
  CHAT_TEXT_SIZES,
  chatTextSize,
  CHAT_WIDTHS,
  chatWidth,
  cleanFontFamily,
  resolvedTheme,
  terminalFontSize,
  terminalLook,
  terminalScrollback,
  themeSetting,
  type AppState,
} from '@oyakata/core'
import * as terminals from './terminalPool'

/** Whether a system appearance preference matches, kept current. */
function useSystemAppearance(query: string): boolean {
  const [matches, setMatches] = useState(() => window.matchMedia(query).matches)
  useEffect(() => {
    const mq = window.matchMedia(query)
    const onChange = () => setMatches(mq.matches)
    mq.addEventListener('change', onChange)
    onChange()
    return () => mq.removeEventListener('change', onChange)
  }, [query])
  return matches
}

/** Draws the app, the window frame and every terminal in the chosen theme and text size. */
export function useAppearance(settings: AppState['settings'] | undefined, loaded: boolean): void {
  const systemDark = useSystemAppearance('(prefers-color-scheme: dark)')
  const forcedColors = useSystemAppearance('(forced-colors: active)')
  const setting = themeSetting(settings)
  // Until the saved state is read, the theme the window was made in (see main.tsx), not the
  // system's: the two differ when the app is set apart from the system.
  const [startTheme] = useState<'light' | 'dark'>(() => (document.documentElement.dataset.theme === 'dark' ? 'dark' : 'light'))
  const theme = loaded ? resolvedTheme(settings, systemDark) : startTheme
  const fontSize = terminalFontSize(settings)
  const scrollback = terminalScrollback(settings)
  const { fontFamily, lineHeight, padding, cursor, cursorBlink, boldBright } = terminalLook(settings)
  const appFont = cleanFontFamily(settings?.appFontFamily)
  const accent = settings?.accentColor
  const density = settings?.interfaceDensity
  const diffColors = settings?.diffColors
  const terminalChoice = settings?.terminalColorTheme
  const terminalTheme = terminalChoice === 'light' || terminalChoice === 'dark' || terminalChoice === 'midnight' ? terminalChoice : theme
  const terminalPalette = terminalChoice ? settings?.terminalPalettes?.[terminalChoice] : undefined
  useEffect(() => {
    const root = document.documentElement
    if (accent) root.dataset.accent = accent
    else delete root.dataset.accent
    if (density) root.dataset.density = density
    else delete root.dataset.density
    if (diffColors) root.dataset.diffColors = diffColors
    else delete root.dataset.diffColors
  }, [accent, density, diffColors])
  useEffect(() => {
    const root = document.documentElement.style
    if (appFont) root.setProperty('--app-font', `${appFont}, var(--default-app-font)`)
    else root.removeProperty('--app-font')
  }, [appFont])
  useEffect(() => {
    if (loaded) window.oyakata.setTheme(setting)
  }, [setting, loaded])
  useEffect(() => {
    document.documentElement.dataset.theme = theme
    document.documentElement.dataset.editorTheme = forcedColors
      ? (systemDark ? 'hc-black' : 'hc-light')
      : (theme === 'dark' ? 'vs-dark' : 'vs')
    terminals.setAppearance({ theme: terminalTheme, palette: terminalPalette, forcedColors, fontSize, scrollback, fontFamily, lineHeight, padding, cursor, cursorBlink, boldBright })
  }, [theme, terminalTheme, terminalPalette, systemDark, forcedColors, fontSize, scrollback, fontFamily, lineHeight, padding, cursor, cursorBlink, boldBright])
  // The chat view's text and code sizes, as CSS variables the chat's styles use.
  const chat = CHAT_TEXT_SIZES[chatTextSize(settings)]
  useEffect(() => {
    const root = document.documentElement.style
    root.setProperty('--chat-text', `${chat.text}px`)
    root.setProperty('--chat-code', `${chat.code}px`)
    root.setProperty('--chat-leading', String(chat.leading))
  }, [chat.text, chat.code, chat.leading])
  const column = CHAT_WIDTHS[chatWidth(settings)]
  useEffect(() => {
    document.documentElement.style.setProperty('--chat-width', column === undefined ? '100%' : `${column}px`)
  }, [column])
}
