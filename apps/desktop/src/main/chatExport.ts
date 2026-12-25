// Only the words shown in the conversation and the names of its tools go to the document.
// In particular, never use a tool summary as its command: it can be a prompt or a patch.
import { answerAsks, parseHandoff, parsePullRequestAsk, parseSessionMail, type ChatAsk, type ChatEntry } from '@oyakata/core'

/** Only unfinished questions need to follow a page. The worker extracts the answer when it arrives. */
export interface ExportQuestion {
  key: string
  heading: string
  asks: ChatAsk[]
}

export interface ExportPart {
  from: number
  to: number
  size: number
  blocks: { key: string; text: string }[]
  pending?: [string, ExportQuestion][]
}

function commandOf(record: Record<string, unknown>, id: string): string {
  if (record.type === 'assistant') {
    const content = (record.message as { content?: unknown })?.content
    if (!Array.isArray(content)) return ''
    const call = content.find((b) => b?.type === 'tool_use' && b.id === id)
    return (call?.name === 'Bash' || call?.name === 'PowerShell') && typeof call.input?.command === 'string' ? call.input.command : ''
  }
  const call = record.payload as { type?: string; name?: string; arguments?: string; action?: { command?: unknown } }
  let cmd: unknown
  if (call?.type === 'local_shell_call') cmd = call.action?.command
  else if (call?.type === 'function_call' && ['shell', 'shell_command', 'local_shell', 'exec_command'].includes(call.name ?? '')) {
    try {
      const args = JSON.parse(call.arguments ?? '')
      cmd = args.command ?? args.cmd
    } catch {
      return ''
    }
  }
  return typeof cmd === 'string' ? cmd : Array.isArray(cmd) && cmd.every((word) => typeof word === 'string') ? cmd.join(' ') : ''
}

function code(command: string): string {
  if (!command) return ''
  const fence = '`'.repeat((command.match(/`+/g) ?? []).reduce((n, run) => Math.max(n, run.length + 1), 3))
  return '\n\n' + fence + '\n' + command + '\n' + fence
}

function message(text: string): string {
  const mail = parseSessionMail(text)
  if (mail) return '## Session — ' + mail.from.replace(/[\r\n]+/g, ' ') + '\n\n' + mail.body
  const handoff = parseHandoff(text)
  if (handoff) return '## Handoff from ' + handoff.from + '\n\n' + handoff.body
  const ask = parsePullRequestAsk(text)
  if (ask) return '## Pull request #' + ask.number + ' — ' + ask.kind + ask.about.map((line) => '\n- ' + line).join('')
  return (/^\s*\[Oyakata:/.test(text) ? '## Oyakata' : '## You') + '\n\n' + text
}

/** Messages held together arrive in one turn. Keep each sender and strip the reply instructions. */
function incoming(text: string): string {
  const bundle = /^\[Oyakata: \d+ messages for you, typed in together,[^\n]+\]\n\n/.exec(text)
  if (!bundle) return message(text)
  return text.slice(bundle[0].length).split(/\n\n---\n\n(?=\[Oyakata:)/).map(message).join('\n\n')
}

function questions(heading: string, asks: ChatAsk[]): string {
  return heading + asks.map(({ question, answer }) => '\n\n**Question** ' + question + (answer ? '\n\n**You** ' + answer : '')).join('')
}

/** Validate each record even when the chat would silently skip a damaged line. */
export function exportLine(line: string, entries: ChatEntry[], agent: string, at: number, pending: Map<string, ExportQuestion>): ExportPart['blocks'] {
  if (!line.trim()) return []
  const record = JSON.parse(line)
  if (!record || typeof record.type !== 'string') throw new Error('Invalid conversation record')
  if (record.isSidechain || record.isCompactSummary) return []
  const blocks: ExportPart['blocks'] = []
  for (const entry of entries) {
    if (record.isMeta && entry.kind !== 'notice') continue
    if (entry.kind === 'tool-result') {
      const call = pending.get(entry.toolId)
      if (call && !entry.isError) blocks.push({ key: call.key, text: questions(call.heading, answerAsks(call.asks, entry.text)) })
      pending.delete(entry.toolId)
      continue
    }
    if (entry.kind !== 'user' && entry.kind !== 'text' && entry.kind !== 'tool' && entry.kind !== 'notice') continue
    const key = entry.kind + ':' + (record.uuid || record.type === 'response_item' ? entry.id : at + ':' + entry.id)
    if (entry.kind === 'notice') {
      // Some turns show only a notice. Their raw prompts are never part of the chat.
      if (entry.startsTurn) blocks.push({ key, text: '## Oyakata\n\n' + entry.text.replace('{name}', () => entry.from ?? '') })
      continue
    }
    if (entry.kind === 'tool') {
      const heading = '### ' + entry.name.replace(/[\r\n]/g, ' ')
      if (entry.asks) pending.set(entry.id, { key, heading, asks: entry.asks })
      blocks.push({ key, text: entry.asks ? questions(heading, entry.asks) : heading + code(commandOf(record, entry.id)) })
    } else if (entry.kind === 'user') {
      const images = entry.images.length ? '\n\n*[Image omitted]*' : ''
      blocks.push({ key, text: incoming(entry.text) + images })
    } else blocks.push({ key, text: '## ' + agent + '\n\n' + entry.text })
  }
  return blocks
}

/** A gap, a file that changed size or a worker that stopped is never a shorter successful export. */
export async function conversationMarkdown(read: (from: number, pending: ExportPart['pending']) => Promise<ExportPart | null>): Promise<string | null> {
  const blocks = new Map<string, string>()
  let pending: ExportPart['pending']
  let size: number | undefined
  let from = 0
  do {
    const part: ExportPart | null = await read(from, pending)
    if (!part || part.from !== from || !Number.isSafeInteger(part.to) || part.to <= from ||
        !Number.isSafeInteger(part.size) || part.to > part.size || (size !== undefined && size !== part.size)) return null
    for (const block of part.blocks) blocks.set(block.key, block.text)
    pending = part.pending
    size = part.size
    from = part.to
  } while (from < size)
  return blocks.size ? [...blocks.values()].join('\n\n') + '\n' : null
}
