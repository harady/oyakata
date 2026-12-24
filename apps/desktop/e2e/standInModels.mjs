// A stand-in for the two model services, on this computer: it lets the real Claude Code and Codex run
// with no sign-in, and keeps what each of them sent, so a check can see what reached the model (the
// instructions, the tools, what was said before). It answers "Heard: <what was asked>", or asks for a
// command to be run when the message is `run: <command>`; with `ask: <command>` it has Codex ask for a yes
// to it too (Claude Code asks by its own rules). `question: <words>` has Claude Code put a question, and
// `slow: <words>` gets an answer that takes twenty seconds to write. `/page` is a web page.
import { createServer } from 'node:http'

/** The texts of the last turn's messages, without what the agents add in tags or under a heading. */
const textsOf = (content) => (typeof content === 'string' ? [content] : (content ?? []).map((part) => part.text ?? ''))
  .map((text) => text.replace(/<([\w-]+)[^>]*>[\s\S]*?<\/\1>/g, '').trim()).filter((text) => text && !/^# [A-Z]/.test(text))
/** The call that runs a command in the shell, by the tool this agent offers for it. */
function shellCall(body, command, ask) {
  const cmd = { cmd: command, ...(ask ? { sandbox_permissions: 'require_escalated', justification: 'An example' } : {}) }
  const names = (body.tools ?? []).map((tool) => tool.name)
  // Codex's newer models run commands from a script given to one tool of their own.
  if (JSON.stringify(body.input ?? '').includes('tools.exec_command')) return ['exec', `text(JSON.stringify(await tools.exec_command(${JSON.stringify(cmd)})))`]
  if (names.includes('Bash')) return ['Bash', { command, description: 'Example' }]
  if (names.includes('exec_command')) return ['exec_command', cmd]
  if (names.includes('shell_command')) return ['shell_command', { ...cmd, cmd: undefined, command }]
  return []
}

const question = (words) => ['AskUserQuestion', { questions: [{ question: words, header: 'Color', options: [{ label: 'Red', description: 'Warm' }, { label: 'Blue', description: 'Cool' }], multiSelect: false }] }]

export async function standInModels() {
  /** Each request: `agent`, `path`, `body`, and `texts`, what was said since the last answer. */
  const requests = []
  let count = 0
  const server = createServer((req, res) => {
    let raw = ''
    req.setEncoding('utf8').on('data', (d) => (raw += d)).on('end', async () => {
      let body = {}
      try { body = JSON.parse(raw || '{}') } catch {}
      const path = req.url.split('?')[0]
      const claude = path.endsWith('/v1/messages')
      const codex = path.endsWith('/responses')
      if (path.endsWith('/count_tokens')) return res.end(JSON.stringify({ input_tokens: 100 }))
      if (path === '/page') return res.setHeader('content-type', 'text/html').end('<title>A page of this computer</title><h1>Hello</h1>')
      if (!claude && !codex) {
        requests.push({ agent: 'other', path, method: req.method })
        res.statusCode = 404
        return res.end('{}')
      }
      const messages = claude ? body.messages ?? [] : (body.input ?? []).filter((item) => item.type === 'message' || item.role || /_output$/.test(item.type ?? ''))
      const last = messages.at(-1)
      const since = claude ? messages.slice(messages.findLastIndex((one) => one.role === 'assistant') + 1).flatMap((one) => typeof one.content === 'string' ? [{ text: one.content }] : one.content) : last?.content
      const toolResult = (parts) => Array.isArray(parts) && parts.find((part) => part.type === 'tool_result')
      // An older Claude Code follows a command's result with a message of its own, in tags.
      const result = claude ? toolResult(last?.content) || (!textsOf(since).length && toolResult(since)) : /_output$/.test(last?.type ?? '') && last
      const texts = result ? [] : textsOf(since)
      // An agent can add words of its own after what the person typed: a command is looked for among all of them.
      const asked = texts.find((text) => /^(run|ask|question|slow): /.test(text)) ?? texts[0] ?? ''
      requests.push({ agent: claude ? 'claude' : 'codex', path, body, asked, texts, ...(result ? { result: JSON.stringify(result.content ?? result.output ?? result) } : {}) })
      const [, how, command] = /^(run|ask|question): (.+)$/s.exec(asked) ?? []
      const [tool, given] = !command ? [] : how === 'question' ? question(command) : shellCall(body, command, how === 'ask')
      const input = JSON.stringify(given)
      const reply = result ? `Tool said: ${JSON.stringify(result.content ?? result.output ?? '').slice(0, 300)}` : `Heard: ${asked.slice(0, 80)}`
      const slow = asked.startsWith('slow: ') && !result
      const parts = slow ? Array.from({ length: 20 }, (_, i) => `part ${i + 1} `) : [reply]
      const write = async (send) => {
        for (const part of parts) {
          if (res.destroyed) return
          send(part)
          if (slow) await new Promise((done) => setTimeout(done, 1000))
        }
      }
      const id = `${Date.now()}_${++count}`
      if (claude && !body.stream) {
        res.setHeader('content-type', 'application/json')
        return res.end(JSON.stringify({ id: `msg_${id}`, type: 'message', role: 'assistant', model: body.model, content: [{ type: 'text', text: reply }], stop_reason: 'end_turn', stop_sequence: null, usage: { input_tokens: 10, output_tokens: 5 } }))
      }
      res.setHeader('content-type', 'text/event-stream')
      const send = (type, data) => res.write(`event: ${type}\ndata: ${JSON.stringify({ type, ...data })}\n\n`)
      if (claude) {
        const block = tool ? { type: 'tool_use', id: `toolu_${id}`, name: tool, input: {} } : { type: 'text', text: '' }
        send('message_start', { message: { id: `msg_${id}`, type: 'message', role: 'assistant', model: body.model, content: [], stop_reason: null, stop_sequence: null, usage: { input_tokens: 10, output_tokens: 1 } } })
        send('content_block_start', { index: 0, content_block: block })
        if (tool) send('content_block_delta', { index: 0, delta: { type: 'input_json_delta', partial_json: input } })
        else await write((text) => send('content_block_delta', { index: 0, delta: { type: 'text_delta', text } }))
        send('content_block_stop', { index: 0 })
        send('message_delta', { delta: { stop_reason: block.type === 'tool_use' ? 'tool_use' : 'end_turn', stop_sequence: null }, usage: { output_tokens: 5 } })
        send('message_stop', {})
      } else {
        const item = tool === 'exec'
          ? { type: 'custom_tool_call', id: `ctc_${id}`, call_id: `call_${id}`, name: tool, input: given }
          : tool ? { type: 'function_call', id: `fc_${id}`, call_id: `call_${id}`, name: tool, arguments: input }
          : { type: 'message', id: `msg_${id}`, role: 'assistant', content: [{ type: 'output_text', text: parts.join(''), annotations: [] }] }
        const response = { id: `resp_${id}`, object: 'response', status: 'in_progress', output: [] }
        send('response.created', { response })
        send('response.output_item.added', { output_index: 0, item: slow ? { ...item, content: [] } : item })
        if (slow) await write((delta) => send('response.output_text.delta', { item_id: item.id, output_index: 0, content_index: 0, delta }))
        send('response.output_item.done', { output_index: 0, item })
        send('response.completed', { response: { ...response, status: 'completed', output: [item], usage: { input_tokens: 10, input_tokens_details: { cached_tokens: 0 }, output_tokens: 5, output_tokens_details: { reasoning_tokens: 0 }, total_tokens: 15 } } })
      }
      res.end()
    })
  })
  await new Promise((done) => server.listen(0, '127.0.0.1', done))
  return { url: `http://127.0.0.1:${server.address().port}`, requests, close: () => server.close() }
}
