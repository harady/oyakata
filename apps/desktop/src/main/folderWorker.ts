// The folder worker: runs on another machine, started there by the helper sent with the host (its
// `folder` job in src/host/far.ts), and reads the folders of the sessions there with the code that
// reads one here. Which calls it takes is the tables in farCalls; farFolder.ts asks them.

import { parentPort } from 'node:worker_threads'
import { stopClones } from './clonesThere'
import { changeActions, changeCalls } from './farCalls/changes'
import { fileCalls } from './farCalls/files'
import { historyCalls } from './farCalls/history'
import { phoneCalls } from './farCalls/phone'
import { MAKING, worktreeCalls } from './farCalls/worktrees'
import { serveFolders, type FarCalls } from './folderServe'
import { takeBackUnclaimed } from './unclaimedWorktrees'

const others = Object.fromEntries(Object.entries({ ...changeCalls, ...changeActions, ...worktreeCalls, ...phoneCalls, ...historyCalls }).map(([name, call]) => [name, (_tell: () => void, ...args: unknown[]) => (call as (...given: unknown[]) => unknown)(...args)])) satisfies FarCalls

parentPort!.on('message', serveFolders({ ...others, ...fileCalls }, (message) => parentPort!.postMessage(message), () => void Promise.all([takeBackUnclaimed(), stopClones()]).finally(() => process.exit()), MAKING))
