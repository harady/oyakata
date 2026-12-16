/**
 * Waits until a function run in the page resolves to something true. Playwright's own
 * page.waitForFunction does not wait for one that returns a promise: the promise itself counts as
 * true, so it goes on at once.
 */
export async function waitInPage(page, fn, arg, timeout = 30_000) {
  const end = Date.now() + timeout
  while (!(await page.evaluate(fn, arg))) {
    if (Date.now() > end) throw new Error(`Still not so after ${timeout / 1000} s: ${fn}`)
    await page.waitForTimeout(100)
  }
}
