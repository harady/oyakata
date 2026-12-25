// Trial only: each picture a check takes is taken once more in Japanese, and at other widths.
import { app, BrowserWindow, type WebContents } from 'electron'
import { mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'

const WIDTHS: number[] = [950, 800]
let taken = 0
const wait = (ms: number) => new Promise((done) => setTimeout(done, ms))

export function takeJapanesePictures(): void {
  const folder = join(app.getAppPath(), '../..', '.scratch', 'e2e', 'ja')
  app.on('web-contents-created', (_e, contents: WebContents) => {
    const plain = contents.capturePage.bind(contents) as WebContents['capturePage']
    let busy = false
    contents.capturePage = (async (...args: Parameters<WebContents['capturePage']>) => {
      const picture = await plain(...args)
      const win = BrowserWindow.fromWebContents(contents)
      if (busy || !win || contents.getType() !== 'window') return picture
      busy = true
      const n = String(taken++).padStart(3, '0')
      const name = `${(process.env.OYAKATA_CHECK_NAME ?? 'check').replace('.e2e.mjs', '')}-${process.pid}-${n}`
      const before = win.getSize()
      try {
        if (!(await contents.executeJavaScript('typeof window.inJapanese === "function"'))) return picture
        mkdirSync(folder, { recursive: true })
        for (const width of [0, ...WIDTHS]) {
          if (width) { win.setSize(width, before[1]!); await wait(300) }
          const words = await contents.executeJavaScript('window.inJapanese(true)')
          contents.invalidate()
          await wait(200)
          const image = await Promise.race([plain(), wait(5000).then(() => undefined)])
          await contents.executeJavaScript('window.inJapanese(false)')
          if (image) writeFileSync(join(folder, `${name}-${win.getSize()[0]}.png`), image.toPNG())
          if (!width) writeFileSync(join(folder, `${name}.json`), JSON.stringify(words, null, 1))
        }
      } catch (error) {
        console.warn('No Japanese picture:', error)
      } finally {
        if (WIDTHS.length) { win.setSize(before[0]!, before[1]!); await wait(300) }
        busy = false
      }
      return picture
    }) as WebContents['capturePage']
  })
}
