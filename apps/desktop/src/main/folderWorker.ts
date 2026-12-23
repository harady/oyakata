// The folder worker: runs on another machine, started there by the helper sent with the host (its
// `folder` job in src/host/far.ts), and reads the folders of the sessions there with the code that
// reads one here. Which calls it takes is the tables in farCalls; farFolder.ts asks them.

import { parentPort } from 'node:worker_threads'
import { changeActions, changeCalls } from './farCalls/changes'
import { fileCalls } from './farCalls/files'
import { serveFolders, type FarCalls } from './folderServe'

const changes = Object.fromEntries(Object.entries({ ...changeCalls, ...changeActions }).map(([name, call]) => [name, (_tell: () => void, ...args: unknown[]) => (call as (...given: unknown[]) => unknown)(...args)])) satisfies FarCalls

parentPort!.on('message', serveFolders({ ...changes, ...fileCalls }, (message) => parentPort!.postMessage(message)))
