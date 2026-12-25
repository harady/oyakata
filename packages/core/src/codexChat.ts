// The chat view for Codex.
//
// Codex keeps every conversation as a JSON Lines file
// (`<CODEX_HOME>/sessions/YYYY/MM/DD/rollout-<time>-<id>.jsonl`). Each line is
// `{ timestamp, type, payload }`. The conversation is in the `response_item`
// lines, in the shape of OpenAI's Responses API: `message` (user, assistant
// and developer), tool calls (`function_call`, `custom_tool_call`,
// `web_search_call`, `image_generation_call`) and their outputs. An
// interruption is an `event_msg` of type `turn_aborted`.
//
// As with Claude Code, the format is Codex's own and not documented, so a line
// that cannot be understood is skipped. Text Codex adds to a turn (the
// project's AGENTS.md, the environment, image wrappers) is left out.

import { askQuestions, compactionNotice, parseTodos, todoSummary, TOOL_RESULT_LIMIT, MAX_RESULT_IMAGES, type ChatEntry } from './chat.ts'
import { codexMessageTime } from './codexHandOver.ts'
import { patchEdits } from './fileChanges.ts'
import { isValidVendorSessionId } from './resume.ts'

/** A call's JSON arguments, or null when they are not JSON. */
function parseArgs(raw: string): unknown {
  try {
    return JSON.parse(raw)
  } catch {
    return null
  }
}

type Obj = Record<string, unknown>

/** Why a turn failed. What the service answered can be in it as JSON: then only the sentence in it. */
function failure(message: unknown): string {
  const said = str(message).trim()
  const answer = said.startsWith('{') ? obj(parseArgs(said)) : {}
  return (str(obj(answer.error).message) || str(answer.detail) || str(answer.message)).trim() || said
}

const IMAGE_URL = /^data:image\/(png|jpeg|gif|webp);base64,[A-Za-z0-9+/=]+$/

function str(value: unknown): string {
  return typeof value === 'string' ? value : ''
}

function obj(value: unknown): Obj {
  return value && typeof value === 'object' && !Array.isArray(value) ? (value as Obj) : {}
}

function truncate(text: string, limit: number): string {
  return text.length > limit ? `${text.slice(0, limit)}\n… (${text.length - limit} more characters)` : text
}

function oneLine(text: string): string {
  const line = text.split('\n').map((l) => l.trim()).find(Boolean) ?? ''
  return line.length > 160 ? `${line.slice(0, 157)}…` : line
}

/** Text Codex adds to the user's turn, which the user did not write. */
export function isCodexInjected(text: string): boolean {
  const t = text.trim()
  if (!t) return true
  if (t.startsWith('# AGENTS.md instructions')) return true
  // Image wrappers around a pasted image: `<image name=[Image #1] ...>` and `</image>`.
  if (/^<\/?image\b[^>]*>$/.test(t)) return true
  // A block wholly inside one tag, such as <environment_context>…</environment_context>.
  const tag = /^<([a-z][\w-]*)\b[^>]*>/.exec(t)?.[1]
  return !!tag && t.endsWith(`</${tag}>`)
}

/** What a shell-like call runs: the command, as a string or a list of words. */
function command(args: Obj): string {
  const c = args.command ?? args.cmd
  if (Array.isArray(c)) {
    const words = c.filter((w): w is string => typeof w === 'string')
    // ["powershell.exe", "-Command", "…"] and ["bash", "-lc", "…"] show only the script.
    if (words.length === 3 && /^-(c|lc|command)$/i.test(words[1] ?? '')) return words[2] ?? ''
    return words.join(' ')
  }
  return str(c)
}

/** The summary and diff use the same paths, including the destination of a move. */
function patchDetails(raw: string) {
  const patch = raw.trimStart().startsWith('{') ? str(obj(parseArgs(raw)).input) : raw
  const edits = patchEdits(patch)
  const files = edits.map((edit) => edit.path)
  const summary = files.length > 2 ? `${files.slice(0, 2).join(', ')} and ${files.length - 2} more` : files.join(', ')
  return { summary: summary || oneLine(raw), ...(edits.length ? { edits } : {}) }
}

/** A code-mode call with just one literal patch. Never run a script or guess what a computed argument contains. */
function scriptPatch(input: string): string {
  const call = /^(?:text\(\s*)?await\s+tools\.apply_patch\(\s*("(?:[^"\\]|\\.)*")\s*\)\s*\)?;?$/.exec(input.trim())
  if (!call) return ''
  try {
    const patch = JSON.parse(call[1]!) as string
    return patch.startsWith('*** Begin Patch') && patch.trimEnd().endsWith('*** End Patch') ? patch : ''
  } catch {
    return ''
  }
}

/** A tool call's name and one line saying what it works on. */
export function codexToolSummary(toolName: string, input: string): { name: string; summary: string } {
  let args: Obj = {}
  try {
    args = obj(JSON.parse(input))
  } catch {
    // Custom tools (apply_patch, exec) take plain text.
  }
  let name = toolName
  switch (name) {
    case 'shell':
    case 'shell_command':
    case 'local_shell':
    case 'exec_command':
      return { name: 'Shell', summary: oneLine(command(args)) }
    case 'apply_patch':
      return { name: 'Edit', summary: patchDetails(input).summary }
    case 'exec': {
      // Code mode: a script that calls tools; name the first one it calls.
      const script = input.replace(/^\/\/ @exec:.*$/m, '')
      const inner = /\btools\.(\w+)\s*\(/.exec(input)?.[1]
      if (!inner) return { name: 'Script', summary: oneLine(script) }
      if (inner === 'apply_patch') {
        const patch = scriptPatch(script)
        if (patch) return codexToolSummary(inner, patch)
      }
      const quoted = /["']?\b(?:command|cmd|path|query|prompt|title)["']?\s*:\s*("(?:[^"\\]|\\.)*"|'(?:[^'\\]|\\.)*'|`[^`]*`)/.exec(input)?.[1]
      let text = quoted ? quoted.slice(1, -1) : ''
      if (quoted?.startsWith('"')) {
        try {
          text = JSON.parse(quoted)
        } catch {
          // Shown as written.
        }
      }
      const named = codexToolSummary(inner, '{}').name
      return { name: named, summary: oneLine(text || script) }
    }
    case 'write_stdin':
      return { name: 'Shell input', summary: '' }
    case 'image_gen__imagegen':
    case 'imagegen':
      return { name: 'Image generation', summary: oneLine(str(args.prompt)) }
    case 'view_image':
      return { name: 'View image', summary: oneLine(str(args.path)) }
    case 'update_plan':
      return { name: 'Plan', summary: oneLine(str(args.explanation)) }
    default: {
      // An MCP tool: `mcp__<server>__<tool>`, shown as "server tool".
      const mcp = /^mcp__(.+?)__(.+)$/.exec(name)
      if (mcp) name = `${mcp[1]} ${mcp[2]}`
      const pick = ['description', 'title', 'path', 'file_path', 'query', 'url', 'prompt', 'command'].map((k) => str(args[k])).find(Boolean)
      return { name, summary: oneLine(pick ?? (Object.keys(args).length ? '' : input)) }
    }
  }
}

/** A tool's output, as a string or a list of text parts. */
function outputText(output: unknown): string {
  if (typeof output === 'string') {
    // Some versions store `{"output": "...", "metadata": {...}}` as a string.
    if (output.startsWith('{"output"')) {
      try {
        return str(obj(JSON.parse(output)).output) || output
      } catch {
        return output
      }
    }
    return output
  }
  if (Array.isArray(output)) {
    return output
      .map((p) => {
        const part = obj(p)
        return part.type === 'input_image' ? (IMAGE_URL.test(str(part.image_url)) ? '' : '[image]') : str(part.text)
      })
      .filter(Boolean)
      .join('\n')
  }
  return str(obj(output).content)
}

/** The images a tool's output holds (an image made, an image viewed), as data URLs. */
function outputImages(output: unknown): string[] {
  if (!Array.isArray(output)) return []
  return output
    .map(obj)
    .filter((p) => p.type === 'input_image')
    .map((p) => str(p.image_url))
    .filter((u) => IMAGE_URL.test(u))
    .slice(0, MAX_RESULT_IMAGES)
}

/** The file Codex says it saved the image it made to ("Generated images are saved to <folder> as <file> by default"). */
export function savedImageFile(text: string): string {
  return /Generated images? (?:is|are) saved to .+? as (.+?\.(?:png|jpe?g|webp|gif)) by default/i.exec(text)?.[1]?.trim() ?? ''
}

/**
 * Codex's words for a call that did not run, in place of its output: a hook or the person refused it,
 * it was stopped, or the patch did not fit the file (checked with 0.177.3 and its source).
 */
const DID_NOT_RUN = /^((Command|Tool call) blocked by PreToolUse hook:|(exec command|patch) rejected\b|(Wall time: [\d.]+ seconds\n)?aborted by user\b|apply_patch verification failed:)/i

/** A failed run: a nonzero exit code, a script or call that says it failed, or one that did not run. */
function failed(text: string): boolean {
  const said = text.trimStart()
  if (DID_NOT_RUN.test(said)) return true
  // Said above the output, which can hold the same words: `Exit code: 1`, or `Process exited with code 1` from `exec_command`.
  const code = /^(?:Exit code:|Process exited with code) (-?\d+)/m.exec(text.slice(0, 400).split(/^Output:/m)[0]!)?.[1]
  if (code !== undefined) return code !== '0'
  return /^(Script failed|execution error|error:)/i.test(said)
}

// eslint-disable-next-line no-control-regex
const ANSI = /\x1b\[[0-9;?]*[A-Za-z]/g

/**
 * Reads one line of a Codex conversation file. `fallbackId` names an item
 * that has no ID of its own; the caller passes something unique per line.
 */
export function parseCodexRolloutLine(line: string, fallbackId = 'line'): ChatEntry[] {
  let entry: Obj
  try {
    entry = obj(JSON.parse(line))
  } catch {
    return []
  }
  const payload = obj(entry.payload)
  const type = payload.type
  const id = str(payload.id) || fallbackId

  // Where the conversation was compacted (by /compact or on its own). The history it was replaced
  // with is the agent's, not shown again.
  if (entry.type === 'compacted') return [compactionNotice(id)]
  if (entry.type === 'event_msg') {
    if (type === 'task_started' || type === 'turn_started') {
      return [{ kind: 'codex-turn', id: isValidVendorSessionId(payload.turn_id) ? payload.turn_id : null }]
    }
    if (type === 'task_complete' || type === 'turn_complete') {
      // A turn that failed (a usage limit, say) says why in Codex's own words, with when to try again.
      const error = failure(obj(payload.error).message)
      const failed: ChatEntry[] = error ? [{ kind: 'command-output', id: `${str(payload.turn_id) || id}:error`, text: error, isError: true }] : []
      return [{ kind: 'codex-turn', id: null }, ...failed]
    }
    if (type === 'turn_aborted') return [{ kind: 'codex-turn', id: null }, { kind: 'notice', id: str(payload.turn_id) || id, text: 'Interrupted' }]
    return []
  }
  if (entry.type !== 'response_item') return []

  switch (type) {
    case 'message': {
      const content = Array.isArray(payload.content) ? payload.content.map(obj) : []
      if (payload.role === 'user') {
        const texts = content.filter((c) => c.type === 'input_text').map((c) => str(c.text)).filter((t) => !isCodexInjected(t))
        const images = content
          .filter((c) => c.type === 'input_image')
          .map((c) => str(c.image_url))
          .filter((u) => IMAGE_URL.test(u))
        if (!texts.length && !images.length) return []
        // When it was written, as a Claude Code message keeps it (see ChatUser's `at`).
        const at = codexMessageTime(payload, entry.timestamp)
        return [{ kind: 'user', id, text: texts.join('\n\n'), images, ...(at === undefined ? {} : { at: Math.round(at * 1000) }) }]
      }
      if (payload.role === 'assistant') {
        const text = content.filter((c) => c.type === 'output_text').map((c) => str(c.text)).join('\n\n')
        // The rollout wraps a plan in marker lines that the live plan deltas omit.
        const plan = /^<proposed_plan>\r?\n([\s\S]*?)\r?\n<\/proposed_plan>$/.exec(text.trim())?.[1]
        const messageId = str(payload.id)
        const reply = { kind: 'text' as const, id, ...(messageId ? { messageId } : {}) }
        if (plan?.trim()) return [{ ...reply, text: plan, codexPlan: true }]
        return text.trim() ? [{ ...reply, text }] : []
      }
      return []
    }
    case 'function_call':
    case 'custom_tool_call': {
      const raw = type === 'function_call' ? str(payload.arguments) : str(payload.input)
      if (payload.name === 'apply_patch') return [{ kind: 'tool', id: str(payload.call_id) || id, name: 'Edit', ...patchDetails(raw) }]
      const { name, summary } = codexToolSummary(str(payload.name) || 'Tool', raw)
      const todos = payload.name === 'update_plan' ? parseTodos(parseArgs(raw)) : undefined
      if (payload.name === 'exec' && name === 'Edit') {
        const patch = scriptPatch(raw.replace(/^\/\/ @exec:.*$/m, ''))
        if (patch) return [{ kind: 'tool', id: str(payload.call_id) || id, name, ...patchDetails(patch) }]
      }
      // Questions put to the user, answered by the call's output.
      const asks = payload.name === 'request_user_input' ? askQuestions(parseArgs(raw)) : undefined
      return [{ kind: 'tool', id: str(payload.call_id) || id, name, summary: todos ? todoSummary(todos) : summary, ...(todos ? { todos } : {}), ...(asks ? { asks } : {}) }]
    }
    case 'local_shell_call': {
      const action = obj(payload.action)
      return [{ kind: 'tool', id: str(payload.call_id) || id, name: 'Shell', summary: oneLine(command(action)) }]
    }
    case 'function_call_output':
    case 'custom_tool_call_output': {
      const text = outputText(payload.output).replace(ANSI, '')
      const images = outputImages(payload.output)
      // Codex says where it saved an image it made: shown from there rather than copied.
      const saved = images.length === 1 ? savedImageFile(text) : ''
      return [
        {
          kind: 'tool-result',
          toolId: str(payload.call_id),
          text: truncate(text, TOOL_RESULT_LIMIT),
          isError: failed(text),
          ...(images.length ? { images } : {}),
          ...(saved ? { imageFiles: [saved] } : {}),
        },
      ]
    }
    case 'web_search_call': {
      const action = obj(payload.action)
      const query = str(action.query) || str(action.url)
      return [
        { kind: 'tool', id, name: 'Web search', summary: oneLine(query) },
        { kind: 'tool-result', toolId: id, text: query, isError: payload.status === 'failed' },
      ]
    }
    case 'image_generation_call': {
      const done = payload.status === 'completed' || typeof payload.result === 'string'
      const out: ChatEntry[] = [{ kind: 'tool', id, name: 'Image generation', summary: oneLine(str(payload.revised_prompt)) }]
      // The image comes as base64 PNG of its own.
      const made = `data:image/png;base64,${str(payload.result)}`
      const images = typeof payload.result === 'string' && payload.result && IMAGE_URL.test(made) ? [made] : []
      if (done) out.push({ kind: 'tool-result', toolId: id, text: str(payload.revised_prompt), isError: false, ...(images.length ? { images } : {}) })
      return out
    }
    default:
      return []
  }
}
