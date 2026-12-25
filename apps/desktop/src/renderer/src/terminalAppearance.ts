import type { ITheme } from '@xterm/xterm'
import type { TerminalPalette } from '@oyakata/core'
import { entries } from './terminalState'
import type { Drawing } from './terminalTypes'

/** Terminal colors matching the app's light and dark palettes. */
const TERMINAL_THEMES = {
  light: { background: '#ffffff', foreground: '#171717', cursor: '#171717', selectionBackground: '#d9d9d9' },
  dark: { background: '#1b1b1b', foreground: '#ededed', cursor: '#ededed', selectionBackground: '#3d3d3d' },
  midnight: { background: '#121b2e', foreground: '#e5eefc', cursor: '#8dd9ff', selectionBackground: '#344b70' },
} as const

function forcedTerminalTheme(): ITheme {
  const sample = document.createElement('span')
  sample.style.cssText = 'position:fixed;visibility:hidden;forced-color-adjust:none;background:Canvas;color:CanvasText;border-color:Highlight;outline-color:HighlightText'
  document.body.appendChild(sample)
  const colors = getComputedStyle(sample)
  const background = colors.backgroundColor
  const foreground = colors.color
  const selectionBackground = colors.borderTopColor
  const selectionForeground = colors.outlineColor
  sample.remove()
  return { background, foreground, cursor: foreground, cursorAccent: background, selectionBackground, selectionForeground }
}

/** Text a program prints in a color too close to what is behind it is drawn darker or lighter, up to this contrast: PowerShell types a command in pale yellow, which could not be read on white. */
export const minimumContrast = (look: { forcedColors: boolean }) => (look.forcedColors ? 7 : 4.5)

export interface Appearance {
  theme: keyof typeof TERMINAL_THEMES
  palette?: TerminalPalette
  forcedColors: boolean
  fontSize: number
  /** Lines kept to scroll back to. */
  scrollback: number
  /** A CSS font list. */
  fontFamily: string
  /** The space a line takes, as a multiple of its text's height. */
  lineHeight: number
  padding: number
  cursor: 'block' | 'bar' | 'underline'
  cursorBlink: boolean
  /** Bold text in the eight base colors is drawn in their bright ones. */
  boldBright: boolean
}

let current: Appearance = { theme: 'light', forcedColors: false, fontSize: 13, scrollback: 5000, fontFamily: 'Cascadia Mono, Consolas, Menlo, monospace', lineHeight: 1, padding: 0, cursor: 'block', cursorBlink: true, boldBright: true }

let theme: ITheme = TERMINAL_THEMES.light

/** What the terminals look like now. */
export function appearance(): Appearance {
  return current
}

/** The colors the terminals are drawn with now. */
export function terminalTheme(): ITheme {
  return theme
}

/** Applies the theme, text, lines kept and cursor to every terminal, shown or parked. */
export function applyAppearance(next: Appearance, fit: (d: Drawing) => void): void {
  const same = (Object.keys(next) as (keyof Appearance)[]).every((k) => next[k] === current[k])
  if (same) return
  // Fit again when the cells or the space for them change.
  const resized = next.fontSize !== current.fontSize || next.fontFamily !== current.fontFamily || next.lineHeight !== current.lineHeight || next.padding !== current.padding
  if (next.padding !== current.padding) document.documentElement.style.setProperty('--terminal-padding', `${next.padding}px`)
  current = next
  const palette = next.palette
  if (next.forcedColors) theme = forcedTerminalTheme()
  else if (palette) theme = { ...palette, cursor: palette.cursor ?? palette.foreground, cursorAccent: palette.background }
  else theme = TERMINAL_THEMES[next.theme]
  document.documentElement.style.setProperty('--terminal-background', theme.background ?? '')
  for (const e of entries.values()) {
    const d = e.drawing
    if (!d) continue
    d.term.options.theme = theme
    d.term.options.minimumContrastRatio = minimumContrast(next)
    d.term.options.fontSize = next.fontSize
    d.term.options.fontFamily = next.fontFamily
    d.term.options.lineHeight = next.lineHeight
    d.term.options.cursorStyle = next.cursor
    d.term.options.cursorBlink = next.cursorBlink
    d.term.options.drawBoldTextInBrightColors = next.boldBright
    // Fewer lines drops the oldest beyond them; more keeps more from now on.
    if (d.term.options.scrollback !== next.scrollback) d.term.options.scrollback = next.scrollback
    // A parked terminal is fitted when it is shown again.
    if (resized) fit(d)
  }
}

