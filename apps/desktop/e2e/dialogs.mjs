// The app's questions (confirm, alert) in a hidden test run. The page answers them itself,
// with no window of the system's on the screen (see src/renderer/src/main.tsx): yes, unless
// told to say no to questions that hold some words. These read the questions and steer that.

/** For a page, or a function giving the page in use (a test that starts the app again). */
export function questionsOf(pageOrGet) {
  const page = () => (typeof pageOrGet === 'function' ? pageOrGet() : pageOrGet)
  return {
    /** The questions asked since the page loaded, or since the last clear. */
    asked: () => page().evaluate(() => globalThis.oyakataTestDialogs ?? []),
    clear: () =>
      page().evaluate(() => {
        globalThis.oyakataTestDialogs = []
      }),
    /** Says no to questions holding these words from now on; null says yes to all again. */
    sayNoTo: (words) =>
      page().evaluate((w) => {
        globalThis.oyakataTestSayNoTo = w
      }, words),
  }
}
