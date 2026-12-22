/**
 * Moves the mouse up or down in steps, with a scrollbar's thumb held, so that the thumb ends where
 * the pointer does. The browser moves a held thumb once a frame: another move in the same frame is
 * left out, and the thumb stays there until the next one. A hand's moves are small and go on, so it
 * ends about a pixel from the pointer; a check's are few and large, and without a frame between
 * them the thumb may rest a whole step short.
 */
export async function dragThumb(page, x, from, to, steps) {
  for (let i = 1; i <= steps; i++) {
    await page.mouse.move(x, from + ((to - from) * i) / steps)
    await nextFrame(page)
  }
}

/** Waits until the browser has begun another frame. */
export const nextFrame = (page) => page.evaluate(() => new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done))))
