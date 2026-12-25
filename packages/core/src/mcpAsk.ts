// What an MCP server asks of the person while a tool of its runs or it connects (MCP's "elicitation"):
// a few plain values, a yes or no, or that they open a page. A terminal shows Claude Code's own form;
// a chat with no terminal gets it from its agent, and answers there.

import { isRecord, num, str } from './records.ts'

export interface McpChoice {
  value: string
  label: string
}

/** One value it asks for. Only MCP's own kinds: text, a number, yes or no, one of several, or any of several. */
export interface McpField {
  key: string
  label: string
  description?: string
  required: boolean
  kind: 'text' | 'number' | 'boolean' | 'one' | 'many'
  /** Of a text: what it is to be. */
  format?: 'email' | 'uri' | 'date' | 'date-time'
  integer?: true
  /** The least and the most: of a number itself, of a text's letters, or of how many are chosen. */
  min?: number
  max?: number
  choices?: McpChoice[]
  initial?: McpValue
}

/** As the card holds it: a number is what was typed, a date and time is in UTC. */
export type McpValue = string | boolean | string[]
export type McpValues = Record<string, McpValue>

export interface McpAsk {
  server: string
  message: string
  fields: McpField[]
  /** The page it wants opened; it asks for no values then. */
  url?: string
}

/** The answers MCP knows: given (or agreed to), said no to, or set aside without an answer. */
export type McpAnswer = { action: 'accept'; values?: McpValues } | { action: 'decline' } | { action: 'cancel' }

const MAX_FIELDS = 30
const MAX_CHOICES = 200
const MAX_MESSAGE = 4000
const MAX_WORDS = 500
export const MCP_TEXT_MAX = 10_000
const FORMATS = ['email', 'uri', 'date', 'date-time'] as const

const cut = (text: string, most: number) => (text.length > most ? `${text.slice(0, most)}…` : text)

/** Choices as MCP writes them: `enum` (older servers name them in `enumNames`), or `oneOf`/`anyOf` with titles. */
function choicesOf(o: Record<string, unknown>): McpChoice[] | null {
  if (Array.isArray(o.enum)) {
    const names = Array.isArray(o.enumNames) ? o.enumNames : []
    if (!o.enum.length || o.enum.length > MAX_CHOICES || !o.enum.every((v) => typeof v === 'string')) return null
    return o.enum.map((value: string, i) => ({ value, label: cut(str(names[i]) ?? value, MAX_WORDS) }))
  }
  const titled = Array.isArray(o.oneOf) ? o.oneOf : Array.isArray(o.anyOf) ? o.anyOf : null
  if (!titled?.length || titled.length > MAX_CHOICES || !titled.every((c) => isRecord(c) && typeof c.const === 'string')) return null
  return titled.map((c) => ({ value: c.const as string, label: cut(str(c.title) ?? (c.const as string), MAX_WORDS) }))
}

function fieldOf(key: string, o: unknown, required: boolean): McpField | null {
  if (!isRecord(o)) return null
  const description = str(o.description)
  const base = { key, label: cut(str(o.title) ?? key, MAX_WORDS), ...(description ? { description: cut(description, MAX_WORDS) } : {}), required }
  const between = (least: unknown, most: unknown) => ({ ...(num(least) !== undefined ? { min: num(least) } : {}), ...(num(most) !== undefined ? { max: num(most) } : {}) })
  if (o.type === 'boolean') return { ...base, kind: 'boolean', ...(typeof o.default === 'boolean' ? { initial: o.default } : {}) }
  if (o.type === 'number' || o.type === 'integer') {
    return { ...base, kind: 'number', ...(o.type === 'integer' ? { integer: true } : {}), ...between(o.minimum, o.maximum), ...(num(o.default) !== undefined ? { initial: String(o.default) } : {}) }
  }
  if (o.type === 'array') {
    const choices = isRecord(o.items) ? choicesOf(o.items) : null
    if (!choices) return null
    const initial = Array.isArray(o.default) ? choices.map((c) => c.value).filter((v) => (o.default as unknown[]).includes(v)) : []
    return { ...base, kind: 'many', choices, ...between(o.minItems, o.maxItems), ...(initial.length ? { initial } : {}) }
  }
  if (o.type !== 'string') return null
  if ('enum' in o || 'oneOf' in o || 'anyOf' in o) {
    const choices = choicesOf(o)
    if (!choices) return null
    return { ...base, kind: 'one', choices, ...(choices.some((c) => c.value === o.default) ? { initial: o.default as string } : {}) }
  }
  const format = FORMATS.find((f) => f === o.format)
  return { ...base, kind: 'text', ...(format ? { format } : {}), ...between(o.minLength, o.maxLength), ...(typeof o.default === 'string' ? { initial: cut(o.default, MCP_TEXT_MAX) } : {}) }
}

/** The page's address, written so that nothing in it is hidden (its host in ASCII); null for what a browser must not be sent to. */
function pageOf(url: unknown): string | null {
  const page = typeof url === 'string' && url.length <= 8000 ? URL.parse(url) : null
  return page && (page.protocol === 'https:' || page.protocol === 'http:') && !page.username && !page.password ? page.href : null
}

/**
 * Reads what a server asks, as MCP's `elicitation/create` puts it, whichever agent passed it on. Null when it
 * asks for something the card cannot show: it is set aside then, so the server does not wait.
 */
export function mcpAsk(r: { server: unknown; message: unknown; mode?: unknown; url?: unknown; requestedSchema?: unknown }): McpAsk | null {
  const ask = { server: cut(str(r.server) ?? 'MCP', 200), message: cut(str(r.message) ?? '', MAX_MESSAGE) }
  if (r.mode === 'url') {
    const url = pageOf(r.url)
    return url ? { ...ask, fields: [], url } : null
  }
  if (r.mode !== undefined && r.mode !== 'form') return null
  const schema = r.requestedSchema
  const properties = isRecord(schema) && isRecord(schema.properties) ? schema.properties : {}
  const keys = Object.keys(properties)
  if (keys.length > MAX_FIELDS) return null
  const required = isRecord(schema) && Array.isArray(schema.required) ? schema.required : []
  const fields = keys.map((key) => fieldOf(key, properties[key], required.includes(key)))
  return fields.every((f) => f !== null) ? { ...ask, fields } : null
}

/** What is wrong with a value: nothing given where one is needed, or not one it takes. Undefined when it can go. */
export function mcpFieldProblem(field: McpField, value: McpValue | undefined): 'missing' | 'invalid' | undefined {
  const none = value === undefined || value === '' || (Array.isArray(value) && !value.length)
  if (none) return field.required ? 'missing' : undefined
  const within = (n: number) => n >= (field.min ?? -Infinity) && n <= (field.max ?? Infinity)
  const ok = (): boolean => {
    if (field.kind === 'boolean') return typeof value === 'boolean'
    if (field.kind === 'many') return Array.isArray(value) && within(value.length) && value.every((v) => field.choices!.some((c) => c.value === v))
    if (typeof value !== 'string') return false
    if (field.kind === 'one') return field.choices!.some((c) => c.value === value)
    if (field.kind === 'number') {
      const n = Number(value)
      return value.trim() !== '' && Number.isFinite(n) && (!field.integer || Number.isInteger(n)) && within(n)
    }
    if (value.length > MCP_TEXT_MAX || !within([...value].length)) return false
    if (field.format === 'email') return /^[^\s@]+@[^\s@]+$/.test(value)
    if (field.format === 'uri') return URL.canParse(value)
    if (field.format === 'date') return /^\d{4}-\d\d-\d\d$/.test(value) && !Number.isNaN(Date.parse(value))
    if (field.format === 'date-time') return /^\d{4}-\d\d-\d\dT/.test(value) && !Number.isNaN(Date.parse(value))
    return true
  }
  return ok() ? undefined : 'invalid'
}

/** The answer as MCP takes it. Values that do not fit what was asked are not passed on: it is set aside instead. */
export function mcpAnswerResult(ask: McpAsk, answer: McpAnswer | null): Record<string, unknown> {
  if (answer?.action === 'decline') return { action: 'decline' }
  if (answer?.action !== 'accept') return { action: 'cancel' }
  if (ask.url) return { action: 'accept' }
  const values = answer.values ?? {}
  const given = (f: McpField) => (Object.hasOwn(values, f.key) ? values[f.key] : undefined)
  if (ask.fields.some((f) => mcpFieldProblem(f, given(f)))) return { action: 'cancel' }
  const content = ask.fields.flatMap((f): [string, unknown][] => {
    const value = given(f)
    if (value === undefined || value === '' || (Array.isArray(value) && !value.length)) return []
    return [[f.key, f.kind === 'number' ? Number(value) : value]]
  })
  return { action: 'accept', content: Object.fromEntries(content) }
}

/** An answer as a phone sent it, checked; what it must be for each value is checked as it is given on (see mcpAnswerResult). */
export function parseMcpAnswer(raw: unknown): McpAnswer | null {
  if (!isRecord(raw)) return null
  if (raw.action === 'decline' || raw.action === 'cancel') return { action: raw.action }
  if (raw.action !== 'accept') return null
  if (raw.values === undefined) return { action: 'accept' }
  if (!isRecord(raw.values)) return null
  const entries = Object.entries(raw.values)
  const ok = (v: unknown) => typeof v === 'boolean' || (typeof v === 'string' && v.length <= MCP_TEXT_MAX) || (Array.isArray(v) && v.length <= MAX_CHOICES && v.every((x) => typeof x === 'string' && x.length <= MCP_TEXT_MAX))
  return entries.length <= MAX_FIELDS && entries.every(([, v]) => ok(v)) ? { action: 'accept', values: raw.values as McpValues } : null
}
