/**
 * Gives the first window this size for its page. The app sets a hidden window's first size as it
 * shows it, which may come after a check has the window: that is waited for, so this size stays.
 */
export const sizeFirstWindow = (app, width, height) =>
  app.evaluate(async ({ BrowserWindow }, [width, height]) => {
    const window = BrowserWindow.getAllWindows()[0]
    for (const end = Date.now() + 20_000; !window.isVisible() && Date.now() < end; ) await new Promise((done) => setTimeout(done, 50))
    window.setContentSize(width, height)
  }, [width, height])
