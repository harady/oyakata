// On a Mac, whether Squirrel has unpacked the update that is ready. electron-updater only downloads
// it and hands it over: Squirrel then unpacks it and checks its signature, and can fail at that. Asked
// to restart for an update Squirrel does not have, electron-updater waits without a word, by then with
// the sessions let go of. So it is asked here first, while the app is still whole.

export class MacUnpacked {
  private said: 'nothing' | 'unpacked' | 'failed' = 'nothing'
  private begun = false
  private waiting: (() => void)[] = []
  private readonly begin: () => void

  /** `begin` has Squirrel take the update that was handed over. */
  constructor(begin: () => void) {
    this.begin = begin
  }

  /** An update was handed over. `begun`: Squirrel takes it at once (updates install on quit). */
  handed(begun: boolean): void {
    this.said = 'nothing'
    this.begun = begun
  }

  unpacked(): void {
    this.end('unpacked')
  }

  /** Squirrel failed. One it unpacked before is still there. */
  failed(): void {
    if (this.said === 'nothing') this.end('failed')
  }

  private end(said: 'unpacked' | 'failed'): void {
    this.said = said
    for (const done of this.waiting.splice(0)) done()
  }

  /** Whether it is unpacked, once Squirrel has said so or has said nothing for `limitMs`. */
  async whole(limitMs: number): Promise<boolean> {
    if (this.said === 'nothing') {
      const said = new Promise<void>((done) => {
        this.waiting.push(done)
        setTimeout(done, limitMs).unref()
      })
      if (!this.begun) {
        this.begun = true
        this.begin()
      }
      await said
    }
    return this.said === 'unpacked'
  }
}
