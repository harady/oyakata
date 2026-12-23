// The folder worker: runs on another machine, started there by the helper sent with the host (its
// `folder` job in src/host/far.ts), and reads the folders of the sessions there with the code that
// reads one here. Which calls it takes is the tables in farCalls; farFolder.ts asks them.

import { parentPort } from 'node:worker_threads'
import { changeCalls } from './farCalls/changes'
import { serveFolders, type FarCalls } from './folderServe'

parentPort!.on('message', serveFolders({ ...changeCalls } as FarCalls, (message) => parentPort!.postMessage(message)))
