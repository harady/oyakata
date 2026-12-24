// For the tests that need a port to stay free until something they start listens at it.

import { createServer } from 'node:net'

/**
 * A number free on this computer, below those a system hands out by itself: tests that run beside this
 * one are given those by the hundred, and one of them may be given the number just looked at.
 */
export async function quietPort(): Promise<number> {
  for (;;) {
    const port = 20_000 + Math.floor(Math.random() * 10_000)
    const probe = createServer()
    const free = await new Promise<boolean>((done) => probe.once('error', () => done(false)).listen(port, '127.0.0.1', () => done(true)))
    if (!free) continue
    await new Promise((done) => probe.close(done))
    return port
  }
}
