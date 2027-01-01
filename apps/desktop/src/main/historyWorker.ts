// Answers what the app asks of the past conversations on this computer (history.ts). A worker keeps
// disk enumeration and transcript parsing off the main process's event loop.

import { parentPort } from 'node:worker_threads'
import type { HistoryRequest, HistoryResponse } from './history'
import { forgetConversation, launchParentOf, pastClaude, pastConversationDetails, pastFind, pastList, pastSearch, pastTranscript, rememberListed, removableConversation } from './historyRecords.ts'
import { setAccountHomes, type AccountHomes } from './vendorHome.ts'

async function answer(request: HistoryRequest): Promise<HistoryResponse> {
  if ('listed' in request && request.listed) rememberListed(request.file, request.listed)
  switch (request.kind) {
    case 'list': return pastList(request.limit, request.fresh, request.vendors)
    case 'search': return pastSearch(request.word, request.files)
    case 'find': return pastFind(request.find)
    case 'details': return pastConversationDetails(request.file, request.vendor)
    case 'transcript': return pastTranscript(request.file, request.vendor)
    case 'removable': return removableConversation(request.file, request.vendor)
    case 'forget': return forgetConversation(request.file)
    case 'find-claude': return pastClaude(request.vendorSessionId)
    case 'launch-parent': return { launchParent: await launchParentOf(request.vendorSessionId) }
  }
}

const port = parentPort!
port.on('message', ({ id, request, homes }: { id: number; request: HistoryRequest; homes: AccountHomes }) => {
  setAccountHomes(homes)
  answer(request).then((result) => port.postMessage({ id, result }), () => port.postMessage({ id }))
})
