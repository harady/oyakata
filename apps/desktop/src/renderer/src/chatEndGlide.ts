// Following the end of a chat as a reply comes in: the view glides the few lines it grew by
// instead of jumping them. Jumped, the reply moved a line at a time with stops in between, and
// several lines in one frame as short lines came together.

/**
 * Each frame goes the share of the way left that this time constant gives (nine tenths in about
 * 100 ms). Growth beyond GLIDE_MOST_PX is jumped to, as is any while the list changes size or shows
 * another session: a reply being written grows by a few lines at once at most, and a whole message
 * come at once has no line the eye follows, while gliding it draws some fifteen frames.
 */
export const GLIDE_MS = 45
export const GLIDE_MOST_PX = 150

/** What the glide reads and moves of the list. */
export interface GlideList {
  scrollTop: number
  readonly scrollHeight: number
  readonly clientHeight: number
  /** With its scrollbar: a pane resized changes it, a scrollbar coming does not. */
  readonly offsetWidth: number
}

/** The page's animation frames and clock (given, so a test can step them). */
export interface GlideFrames {
  request(step: (now: number) => void): number
  cancel(id: number): void
  now(): number
}

export class EndGlide {
  private frame = 0
  // The list it last followed the end of: its session and size.
  private size: { session: string; width: number; height: number } | null = null
  private readonly frames: GlideFrames
  private readonly following: () => boolean
  private readonly moved: (top: number) => void

  /**
   * `following`: whether the view still follows the end (not scrolled up, the scrollbar not held).
   * `moved`: told where the glide put the view, so its own scroll events are known as its own.
   */
  constructor(frames: GlideFrames, following: () => boolean, moved: (top: number) => void) {
    this.frames = frames
    this.following = following
    this.moved = moved
  }

  get gliding(): boolean {
    return this.frame !== 0
  }

  /** The view is at the end of `list`, shown for `session`: the size the next growth is judged by. */
  at(list: GlideList, session: string): void {
    this.size = { session, width: list.offsetWidth, height: list.clientHeight }
  }

  /**
   * Following the end of `list`, now `gap` pixels below the view: glided to when it grew by a few
   * lines at the size it had, else jumped to (`glides` false: less motion asked for, not drawn).
   */
  toEnd(list: GlideList, session: string, gap: number, glides: boolean): void {
    const was = this.size
    this.at(list, session)
    const same = was?.session === session && was.width === list.offsetWidth && was.height === list.clientHeight
    if (gap > 0 && gap <= GLIDE_MOST_PX && same && glides) {
      if (this.frame) return
      let last = this.frames.now()
      const step = (now: number) => {
        this.frame = 0
        if (!this.following()) return
        const bottom = Math.max(0, list.scrollHeight - list.clientHeight)
        const from = list.scrollTop
        const left = bottom - from
        if (left < 1) return
        const ms = Math.min(50, Math.max(0, now - last))
        last = now
        list.scrollTop = left > GLIDE_MOST_PX ? bottom : from + Math.max(1, left * (1 - Math.exp(-ms / GLIDE_MS)))
        this.moved(list.scrollTop)
        // Where the browser cannot put it further (a fraction of a pixel short of the end), it rests.
        if (list.scrollTop > from) this.frame = this.frames.request(step)
      }
      this.frame = this.frames.request(step)
      return
    }
    this.stop()
    list.scrollTop = list.scrollHeight
    this.moved(list.scrollTop)
  }

  /**
   * A scroll heard at `top`, the view last put or seen at `last`, the end at `bottom`: one up
   * during a glide is the person's (the glide only goes down), and stops it, unless it is at the
   * end (the browser keeping the view in what got shorter, as rows are drawn again). Says whether it was.
   */
  heardUp(top: number, last: number, bottom: number): boolean {
    if (!this.frame || top >= last || bottom - top < 1) return false
    this.stop()
    return true
  }

  stop(): void {
    if (this.frame) this.frames.cancel(this.frame)
    this.frame = 0
  }
}
