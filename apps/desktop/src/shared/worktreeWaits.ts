/**
 * How long starting a session in a new worktree may take. Whoever asked for it is told that it did
 * not start once their wait is over, while the page goes on: were the making longer than the wait,
 * the session would start after all, and asked for again there would be two. Held against each
 * other in worktreeSubmodules.test.ts.
 */

/** How long a remote is waited for, for the branch a worktree starts from. */
export const BASE_FETCH_MS = 30_000

/**
 * How long after the making began the submodules may still be fetched: those of all the project's
 * repositories together. What is not there by then is left empty, and said.
 */
export const SUBMODULES_MS = 60_000

/**
 * How long a scheduled run, a session started from the phone and `oyakata session new` wait for
 * their session. Shorter than the session host waits for the command's answer (cliAnswerMs in @oyakata/core).
 */
export const START_WAIT_MS = 140_000
