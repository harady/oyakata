/** The colors the terminal can take from a palette. Other settings are ignored. */
const ANSI_NAMES = ['black', 'red', 'green', 'yellow', 'blue', 'magenta', 'cyan', 'white'] as const
const BRIGHT_NAMES = ['brightBlack', 'brightRed', 'brightGreen', 'brightYellow', 'brightBlue', 'brightMagenta', 'brightCyan', 'brightWhite'] as const
const BASE_COLORS = ['background', 'foreground', 'cursor', 'selectionBackground', 'selectionForeground'] as const
const PALETTE_KEYS = [...BASE_COLORS, ...ANSI_NAMES, ...BRIGHT_NAMES] as const
export type TerminalPalette = Partial<Record<(typeof PALETTE_KEYS)[number], string>> & { background: string; foreground: string }

function asRecord(value: unknown): Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : {}
}

export function cleanTerminalPalette(value: unknown): TerminalPalette | undefined {
  const record = asRecord(value)
  const read = (key: string) => {
    const color = record[key]
    return typeof color === 'string' && /^#?[0-9a-f]{6}$/i.test(color) ? '#' + color.replace(/^#/, '') : undefined
  }
  const background = read('background')
  const foreground = read('foreground')
  if (!background || !foreground) return undefined
  const palette: TerminalPalette = { background, foreground }
  for (const key of PALETTE_KEYS) {
    const color = read(key)
    if (color) palette[key] = color
  }
  return palette
}

/** Reads literal colors only, without following config-file or theme references. */
export function readKeyValuePalette(source: string): TerminalPalette | undefined {
  const base = { 'background': 'background', 'foreground': 'foreground', 'cursor-color': 'cursor',
    'selection-background': 'selectionBackground', 'selection-foreground': 'selectionForeground' } as const
  const colors: Record<string, string> = {}
  for (const line of source.split(/\r?\n/)) {
    const setting = /^\s*([a-z-]+)\s*=\s*(.*?)\s*$/.exec(line)
    if (!setting) continue
    const [, key, value] = setting
    if (key === 'palette') {
      const entry = /^(\d+)\s*=\s*(#?[0-9a-f]{6})$/i.exec(value!)
      if (!entry) continue
      const index = Number(entry[1])
      const ansi = index < 8 ? ANSI_NAMES[index] : BRIGHT_NAMES[index - 8]
      if (ansi) colors[ansi] = entry[2]!
    } else if (key && Object.hasOwn(base, key)) {
      colors[base[key as keyof typeof base]] = value!
    }
  }
  return cleanTerminalPalette(colors)
}

/** Reads flat hex values from a decoded YAML theme. */
export function readYamlPalette(source: unknown): TerminalPalette | undefined {
  const theme = asRecord(source)
  const ansi = asRecord(theme.terminal_colors)
  const normal = asRecord(ansi.normal)
  const bright = asRecord(ansi.bright)
  const palette: Record<string, unknown> = {
    background: theme.background,
    foreground: theme.foreground,
    cursor: theme.cursor ?? theme.accent,
  }
  ANSI_NAMES.forEach((key, index) => {
    palette[key] = normal[key]
    palette[BRIGHT_NAMES[index]!] = bright[key]
  })
  return cleanTerminalPalette(palette)
}
