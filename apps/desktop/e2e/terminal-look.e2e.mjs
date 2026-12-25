// End-to-end check of the terminals' font, line spacing and cursor settings: changed in Settings,
// a terminal shown takes them at once, and they are kept; each goes back to its default. Drives a
// build of the app with Playwright.
//
//   pnpm build && node e2e/terminal-look.e2e.mjs
//
// Runs hidden like layout.e2e.mjs.

import { _electron as electron } from 'playwright-core'
import { createRequire } from 'node:module'
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { tempFolder } from './testData.mjs'

const appDir = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const repo = resolve(appDir, '../..')
const shotsDir = join(repo, '.scratch', 'e2e')
mkdirSync(shotsDir, { recursive: true })
const electronPath = createRequire(join(appDir, 'package.json'))('electron')
const userData = tempFolder()
const work = join(userData, 'work')
mkdirSync(work)

let failed = 0
const check = (name, ok, detail = '') => {
  console.log(`${ok ? 'ok  ' : 'FAIL'} ${name}${ok || !detail ? '' : ` (${detail})`}`)
  if (!ok) failed++
}
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))
const until = async (test, ms = 10_000) => {
  const end = Date.now() + ms
  while (Date.now() < end) {
    if (await test()) return true
    await sleep(200)
  }
  return false
}
writeFileSync(
  join(userData, 'state.json'),
  JSON.stringify({
    version: 2,
    chosenPermissions: true,
    sessions: [{ id: 's_1', vendor: 'shell', cwd: work, title: 'Shell', createdAt: 1 }],
    workbenches: [{ id: 'wb', name: 'Main', layout: { kind: 'pane', id: 'p', sessionId: 's_1' } }],
    activeWorkbenchId: 'wb',
  }),
)
const saved = () => JSON.parse(readFileSync(join(userData, 'state.json'), 'utf8')).settings ?? {}
const env = Object.fromEntries(Object.entries(process.env).filter(([k]) => k !== 'CLAUDECODE' && !k.startsWith('CLAUDE_CODE_')))
const app = await electron.launch({ executablePath: electronPath, args: [appDir], env: { ...env, OYAKATA_USER_DATA: userData, OYAKATA_HIDDEN: '1', OYAKATA_LANGUAGE: 'en' } })
try {
  const page = await app.firstWindow({ timeout: 20_000 })
  await page.locator('.pane .xterm').first().waitFor({ timeout: 20_000 })
  await sleep(1500)
  /** What the terminal shown draws with: its font, the height of a row, and its cursor's shape. */
  const drawn = async () => {
    // The cursor is drawn as itself in a terminal that has the keyboard.
    await page.locator('.pane .xterm').first().click()
    await sleep(300)
    return page.evaluate(() => {
      const rows = document.querySelector('.pane .xterm-rows')
      const row = rows?.querySelector(':scope > div')
      const cursor = document.querySelector('.pane .xterm-cursor')
      const cursorStyle = cursor && getComputedStyle(cursor)
      const host = rows?.closest('.term-host')
      return {
        font: rows ? getComputedStyle(rows).fontFamily : '',
        rowHeight: row ? row.getBoundingClientRect().height : 0,
        padding: host ? getComputedStyle(host).paddingLeft : '',
        inset: host && row ? row.getBoundingClientRect().left - host.getBoundingClientRect().left : 0,
        cursor: cursor ? [...cursor.classList].find((c) => /^xterm-cursor-(bar|underline|block)$/.test(c)) ?? 'xterm-cursor-block' : '',
        cursorBorder: cursorStyle?.borderBottomColor,
        cursorShadow: cursorStyle?.boxShadow,
      }
    })
  }
  const before = await drawn()
  check('by default: the usual font, a block cursor', /Cascadia Mono/.test(before.font) && before.cursor === 'xterm-cursor-block', JSON.stringify(before))

  // Bold red text, printed in two halves so that the command line itself does not match.
  await page.locator('.pane .xterm').first().click()
  await page.keyboard.type(`node -e "process.stdout.write('\\x1b[1;31mBOLD'+'PROBE\\x1b[0m\\n')"`)
  await page.keyboard.press('Enter')
  /** The color the printed bold text is drawn in: red has nothing of green in it, bright red has. */
  const boldColor = () => page.evaluate(() => { const s = [...document.querySelectorAll('.pane .xterm-rows span')].find((s) => s.textContent.startsWith('BOLDPROBE')); return s ? getComputedStyle(s).color : '' })
  check('bold red text is drawn in bright red', await until(async () => /^rgb\(2\d\d, [2-6]\d, [2-6]\d\)$/.test(await boldColor())), await boldColor())

  // PowerShell types a command in pale yellow and light gray, whatever is behind them. The mark at the start
  // has it read the file as UTF-8.
  writeFileSync(join(work, 'colors.txt'), '\ufeff\x1b[93mPALE\x1b[0m \x1b[37mGRAY\x1b[0m \x1b[90mDARK\x1b[0m \x1b[7mREVERSED\x1b[0m\n\x1b[93m  \u2588\u2588\u2588 \u2502BOXED\x1b[0m\n')
  await page.keyboard.type('cat colors.txt')
  await page.keyboard.press('Enter')
  const contrasts = () => page.evaluate(() => {
    const light = (color) => color.match(/[\d.]+/g).slice(0, 3).map((c) => c / 255).map((c) => (c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4)).reduce((sum, c, i) => sum + c * [0.2126, 0.7152, 0.0722][i], 0)
    const found = {}
    for (const span of document.querySelectorAll('.pane .xterm-rows span')) {
      const word = /^(PALE|GRAY|DARK|REVERSED|BOXED|\u2588+)$/.exec(span.textContent.trim())?.[0]
      if (!word) continue
      const style = getComputedStyle(span)
      const behind = word === 'REVERSED' ? style.backgroundColor : getComputedStyle(span.closest('.term-host')).backgroundColor
      const [a, b] = [light(style.color), light(behind)].sort((x, y) => y - x)
      found[word] = Math.round(((a + 0.05) / (b + 0.05)) * 10) / 10
    }
    return found
  })
  const readable = async () => { const c = await contrasts(); return ['PALE', 'GRAY', 'DARK', 'BOXED'].every((word) => c[word] >= 4.4) && c.REVERSED > 12 && c['\u2588\u2588\u2588'] > 0 }
  const inTheme = async (theme) => {
    await page.emulateMedia({ colorScheme: theme })
    await sleep(500)
    check(`colors too close to the background are drawn apart from it, and reversed text stays as it is (${theme})`, await until(readable), JSON.stringify(await contrasts()))
  }
  await inTheme('dark')
  await inTheme('light')
  // A picture keeps its color, also where a space of the same color comes before it.
  check('blocks keep the color they were given', (await contrasts())['\u2588\u2588\u2588'] < 2, JSON.stringify(await contrasts()))

  const dialog = page.locator('.settings')
  const openTerminalSettings = async () => {
    await page.getByRole('button', { name: 'Settings' }).first().click()
    await dialog.getByRole('button', { name: 'Terminal', exact: true }).click()
  }
  await openTerminalSettings()
  const colorTheme = dialog.getByRole('combobox', { name: 'Terminal color theme' })
  const background = () => page.locator('.term-host').first().evaluate((node) => getComputedStyle(node).backgroundColor)
  await colorTheme.selectOption('midnight')
  check('the terminal theme applies immediately', await until(async () => await background() === 'rgb(18, 27, 46)' && saved().terminalColorTheme === 'midnight'))
  const themeInput = dialog.locator('input[type=file]')
  await themeInput.setInputFiles({ name: 'Key palette', mimeType: 'text/plain', buffer: Buffer.from('background = #ffffff\nforeground = #171717\npalette = 1=#ab1111\n') })
  check('imports a key-value palette', await until(async () => await background() === 'rgb(255, 255, 255)' && saved().terminalPalettes?.['import:Key palette']?.red === '#ab1111'))
  await themeInput.setInputFiles({ name: 'Color palette.yaml', mimeType: 'application/yaml', buffer: Buffer.from('background: "#204060"\nforeground: "#ffffff"\ncursor: "#ffaa77"\nterminal_colors:\n  bright:\n    green: "#a0d060"\n') })
  check('imports a YAML palette alongside the first import', await until(async () => await background() === 'rgb(32, 64, 96)' &&
    saved().terminalPalettes?.['import:Color palette']?.brightGreen === '#a0d060' && !!saved().terminalPalettes?.['import:Key palette']))
  await dialog.getByRole('radio', { name: 'Underline' }).click()
  await dialog.getByRole('checkbox', { name: 'Blink' }).uncheck()
  const boldBright = dialog.getByRole('checkbox', { name: 'Use brighter versions of the eight base ANSI colors for bold text.' })
  check('bold text is drawn in bright colors by default', await boldBright.isChecked())
  await boldBright.uncheck()
  check('turned off, that is kept', await until(() => saved().terminalBoldBright === false), JSON.stringify(saved()))
  await page.keyboard.press('Escape')
  const yamlCursor = await drawn()
  check('a cursor color set in the file is used', yamlCursor.cursor === 'xterm-cursor-underline' && yamlCursor.cursorBorder === 'rgb(255, 170, 119)', JSON.stringify(yamlCursor))
  await openTerminalSettings()
  await dialog.getByRole('button', { name: 'Remove theme' }).click()
  await colorTheme.selectOption('import:Key palette')
  await dialog.getByRole('radio', { name: 'Bar' }).click()
  await dialog.getByRole('group', { name: 'Terminal line spacing' }).getByRole('button', { name: 'More' }).click()
  await dialog.getByRole('group', { name: 'Terminal padding' }).getByRole('button', { name: 'More' }).click()
  await dialog.getByRole('group', { name: 'Terminal line spacing' }).getByRole('button', { name: 'More' }).click()
  const font = dialog.getByRole('textbox', { name: 'Terminal font' })
  await font.fill('Consolas, monospace')
  await font.press('Enter')
  await sleep(300)
  await page.screenshot({ path: join(shotsDir, 'terminal-look-settings.png') }).catch(() => {})
  check('kept as chosen', await until(() => saved().terminalCursor === 'bar' && saved().terminalLineHeight === 1.2 && saved().terminalFontFamily === 'Consolas, monospace'), JSON.stringify(saved()))
  await page.keyboard.press('Escape')
  await sleep(500)
  const after = await drawn()
  check('bold text turned off from bright colors is drawn in its own, at once', await until(async () => await boldColor() === 'rgb(171, 17, 17)'), await boldColor())
  check('the terminal takes the font at once', /Consolas/.test(after.font), after.font)
  check('and the cursor', after.cursor === 'xterm-cursor-bar', after.cursor)
  check('a theme without a cursor color uses the foreground for the bar', after.cursorShadow?.includes('rgb(23, 23, 23)'), after.cursorShadow)
  check('and the line spacing (its rows taller)', after.rowHeight > before.rowHeight * 1.1, `${before.rowHeight} → ${after.rowHeight}`)
  check('padding moves the terminal grid and is saved', before.padding === '0px' && after.padding === '4px' && after.inset > before.inset && saved().terminalPadding === 4, JSON.stringify(after))

  // Back to the defaults: nothing is kept of them.
  await openTerminalSettings()
  await dialog.getByRole('button', { name: 'Remove theme' }).click()
  check('removing the active imported theme follows the app again', await until(() => !saved().terminalColorTheme && !saved().terminalPalettes))
  await dialog.getByRole('checkbox', { name: 'Blink' }).check()
  await dialog.getByRole('checkbox', { name: 'Use brighter versions of the eight base ANSI colors for bold text.' }).check()
  await dialog.getByRole('radio', { name: 'Block' }).click()
  await dialog.getByRole('group', { name: 'Terminal line spacing' }).getByRole('button', { name: 'Reset' }).click()
  await dialog.getByRole('group', { name: 'Terminal padding' }).getByRole('button', { name: 'Reset' }).click()
  await dialog.locator('.setting', { has: page.getByRole('textbox', { name: 'Terminal font' }) }).getByRole('button', { name: 'Reset' }).click()
  check('back to the defaults, nothing of them is kept', await until(() => !('terminalCursor' in saved()) && !('terminalBoldBright' in saved()) && !('terminalLineHeight' in saved()) && !('terminalPadding' in saved()) && !('terminalFontFamily' in saved())), JSON.stringify(saved()))
} finally {
  await app.close().catch(() => {})
  await sleep(1000)
}

console.log(failed ? `${failed} failed` : 'all passed')
process.exit(failed ? 1 : 0)
