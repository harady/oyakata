import { writeFileSync } from 'node:fs'

// Wait through a paint and any finite transition already in progress (such as
// a menu fading in). An ongoing animation should not hold up the picture.
const painted = () => new Promise((resolve) => requestAnimationFrame(async () => {
  const moving = document.getAnimations().filter((animation) =>
    animation.playState === 'running' && Number.isFinite(animation.effect?.getComputedTiming().endTime))
  await Promise.allSettled(moving.map((animation) => animation.finished))
  requestAnimationFrame(() => resolve())
}))

export async function captureWindow(app, file, area, maxWait = 400) {
  const png = await app.evaluate(async ({ BrowserWindow }, { script, area, maxWait }) => {
    const contents = BrowserWindow.getAllWindows()[0].webContents
    for (let attempt = 1; ; attempt++) {
      contents.invalidate()
      // Bound the wait for each paint on a hidden or navigating page.
      await new Promise((resolve) => {
        const timer = setTimeout(resolve, maxWait)
        contents.executeJavaScript(script).then(() => {
          clearTimeout(timer)
          resolve()
        }, () => {})
      })
      try {
        return (await contents.capturePage(area)).toPNG().toString('base64')
      } catch (error) {
        // On a virtual Linux display the first frame can fail even after the page has painted.
        if (process.platform !== 'linux' || error.message !== 'UnknownVizError' || attempt >= 3) throw error
        console.warn('UnknownVizError capturing the window, requesting another frame')
      }
    }
  }, { script: `(${painted})()`, area, maxWait })
  writeFileSync(file, Buffer.from(png, 'base64'))
}
