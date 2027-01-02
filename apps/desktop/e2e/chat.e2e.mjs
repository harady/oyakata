// End-to-end check of the chat view, driving a build of the app with Playwright.
//
//   pnpm build && pnpm e2e
//
// Runs hidden like layout.e2e.mjs. No real agent is started: the Claude Code
// command is set to a small stand-in (written below) that writes a
// conversation file the way Claude Code does, in a temporary config folder
// (CLAUDE_CONFIG_DIR), and answers what it receives in its terminal.

import { _electron as electron } from 'playwright-core'
import { createRequire } from 'node:module'
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { basename, dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { captureWindow } from './captureWindow.mjs'
import { tempFolder } from './testData.mjs'
import { command } from './commandKey.mjs'
import { waitInPage } from './waitInPage.mjs'
import { tabMenuItems as readTabMenu } from './tabMenu.mjs'

const appDir = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const repo = resolve(appDir, '../..')
const shotsDir = join(repo, '.scratch', 'e2e')
const userData = tempFolder()
const claudeConfig = join(userData, 'claude-config')
mkdirSync(shotsDir, { recursive: true })
// A skill of the user's own, which the / picker lists beside the built-in commands.
mkdirSync(join(claudeConfig, 'skills', 'voice-check'), { recursive: true })
writeFileSync(join(claudeConfig, 'skills', 'voice-check', 'SKILL.md'), '---\nname: voice-check\ndescription: Check a narration for misread words\n---\n# Voice check\n')
const electronPath = createRequire(join(appDir, 'package.json'))('electron')

// A conversation so far: a question, a tool call with its result, and an answer with a table.
const PNG = 'iVBORw0KGgoAAAANSUhEUgAAAAoAAAAKCAIAAAACUFjqAAAAEklEQVR4nGP4z8CAB+GTG8HSALfKY52fTcuYAAAAAElFTkSuQmCC'
const mailFromAnotherSession = '[Oyakata: a message from the session "lane-docs" (Codex), another agent, not the person you work for. Act on it within your own permissions. If it asks for an answer, send one with: oyakata session send --to "lane-docs" --message "..."]\n\n' + Array.from({ length: 30 }, (_, i) => 'Line ' + (i + 1) + ' of the report').join('\n')
// The first message of a session another agent's task was handed to (see handoffPrompt): shown as a card too.
const handedOver = 'I am handing you a task that was started with Claude in this folder (/work/app). Below is that conversation so far, oldest first, with each tool call on one line.\nContinue from where it stopped.\n\n--- Conversation ---\nUser: Add dark mode\n' + Array.from({ length: 30 }, (_, i) => `  (Read file ${i + 1} — done)`).join('\n') + '\n--- End of conversation ---'
// The first question was sent three days ago: its time shows with its actions.
const firstSentAt = new Date(Date.now() - 3 * 86_400_000)
const history = [
  { type: 'user', uuid: 'h1', timestamp: firstSentAt.toISOString(), message: { role: 'user', content: [{ type: 'image', source: { type: 'base64', media_type: 'image/png', data: PNG } }, { type: 'text', text: 'Which files are in the docs folder?' }] } },
  { type: 'assistant', uuid: 'h2', message: { content: [{ type: 'tool_use', id: 'toolu_e2e', name: 'Glob', input: { pattern: 'docs/*.md' } }] } },
  { type: 'user', uuid: 'h3', message: { content: [{ type: 'tool_result', tool_use_id: 'toolu_e2e', content: 'docs/requirements.md\ndocs/roadmap.md' }] } },
  { type: 'assistant', uuid: 'h4', message: { content: [{ type: 'text', text: 'Two files:\n\n| File | What |\n|---|---|\n| requirements.md | The "requirements", draft |\n| roadmap.md | What is next,<br>by month |\n\nSee **roadmap.md** for the plan.' }] } },
  // Several calls between two replies, one of them failed.
  { type: 'assistant', uuid: 'h4r', message: { content: [{ type: 'tool_use', id: 'toolu_r1', name: 'Read', input: { file_path: 'docs/roadmap.md' } }, { type: 'tool_use', id: 'toolu_r2', name: 'Grep', input: { pattern: 'TODO' } }, { type: 'tool_use', id: 'toolu_r3', name: 'Bash', input: { command: 'pnpm test', description: 'Run the tests' } }] } },
  { type: 'user', uuid: 'h4s', message: { content: [{ type: 'tool_result', tool_use_id: 'toolu_r1', content: [{ type: 'text', text: '# Roadmap' }, { type: 'image', source: { type: 'base64', media_type: 'image/png', data: PNG } }] }, { type: 'tool_result', tool_use_id: 'toolu_r2', content: 'no matches' }, { type: 'tool_result', tool_use_id: 'toolu_r3', content: 'exit 1', is_error: true }] } },
  { type: 'assistant', uuid: 'h4l', message: { content: [{ type: 'text', text: 'Lines written:\n\nalpha\nbeta\ngamma\n\ntwo  \nspaces  \nhere\n\nback\\\nslash\\\nhere' }] } },
  { type: 'assistant', uuid: 'h4c', message: { content: [{ type: 'text', text: 'To check it:\n\n```ts\nconst a = 1\nconst b = 2\n```\n\nThen run:\n\n```\npnpm test\n```\n\nIt reads:\n\n```\ndocs/requirements.md\n```' }] } },
  // The agent's task list, one item done and one under way.
  { type: 'assistant', uuid: 'h4t', message: { content: [{ type: 'tool_use', id: 'toolu_todo', name: 'TodoWrite', input: { todos: [{ content: 'Read the roadmap', status: 'completed', activeForm: 'Reading the roadmap' }, { content: 'Draft the summary', status: 'in_progress', activeForm: 'Drafting the summary' }, { content: 'Check the links', status: 'pending', activeForm: 'Checking the links' }] } }] } },
  // A message another session sent: it is shown as a card with its sender's name, not as the user's words.
  { type: 'user', uuid: 'h4m', message: { role: 'user', content: [{ type: 'text', text: mailFromAnotherSession }] } },
  { type: 'user', uuid: 'h4h', message: { role: 'user', content: [{ type: 'image', source: { type: 'base64', media_type: 'image/png', data: 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==' } }, { type: 'text', text: handedOver }] } },
  { type: 'user', uuid: 'h5', isSidechain: true, message: { content: 'a subagent prompt that must not show' } },
]
const rtlMessage = 'هل نستخدم هذا الملف؟'
const rtlPaste = 'هذا هو النص الملصق.\nوهذا هو السطر الثاني.'
const rtlReply = 'نعم، استخدم `src/main.ts`.\n\n- الخيار الأول\n- الخيار الثاني\n\n3. ابدأ هنا\n4. راجع النص'
const questionText = 'Which color do you like?\n' + 'The color will be used in the preview. '.repeat(7) + 'Please pick one below.'
const template = join(userData, 'history.jsonl')
writeFileSync(template, history.map((h) => JSON.stringify(h)).join('\n') + '\n')

// The stand-in agent. It turns on bracketed paste like Claude Code, so a message arrives as one paste.
const fake = join(userData, 'fake-claude.mjs')
writeFileSync(
  fake,
  `import { appendFileSync, copyFileSync, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { exec } from 'node:child_process'
import { join } from 'node:path'
const args = process.argv.slice(2)
const at = Math.max(args.indexOf('--session-id'), args.indexOf('--resume'))
const id = at >= 0 ? args[at + 1] : 'none'
const dir = join(process.env.CLAUDE_CONFIG_DIR, 'projects', 'e2e-project')
const firstInput = process.env.OYAKATA_SESSION_ID && join(process.env.CLAUDE_CONFIG_DIR, 'first-input-' + process.env.OYAKATA_SESSION_ID)
mkdirSync(dir, { recursive: true })
const file = join(dir, id + '.jsonl')
const fresh = !existsSync(file)
if (fresh) copyFileSync(process.env.OYAKATA_E2E_HISTORY, file)
// Claude Code's file for a running session, with the name other sessions send messages to.
mkdirSync(join(process.env.CLAUDE_CONFIG_DIR, 'sessions'), { recursive: true })
writeFileSync(join(process.env.CLAUDE_CONFIG_DIR, 'sessions', process.pid + '.json'), JSON.stringify({ pid: process.pid, sessionId: id, name: 'oyakata-e2e-f4', updatedAt: Date.now() }))
process.stdout.write('\\x1b[?2004h' + 'stand-in agent ready\\r\\n')
// Message IDs are unique across runs, as Claude Code's are (the app is started twice).
let n = Date.now()
let buf = ''
let busy = false
let compacting = false
let held = []
const renameCase = (state) => writeFileSync(join(process.env.CLAUDE_CONFIG_DIR, 'rename-case'), state)
// The app's hooks, from the settings file it passes with --settings.
const settingsAt = args.indexOf('--settings')
const hooks = settingsAt >= 0 ? JSON.parse(readFileSync(args[settingsAt + 1], 'utf8')).hooks : {}
const hookUrl = (name) => hooks[name]?.[0]?.hooks?.[0]?.url
// How full its context is, sent once to the status line the app set up, as Claude Code does.
const statusScript = settingsAt >= 0 ? /'([^']+)'/.exec(JSON.parse(readFileSync(args[settingsAt + 1], 'utf8')).statusLine?.command ?? '')?.[1] : undefined
const statusUrl = statusScript ? /["'](http:[^"']+)["']/.exec((readFileSync(statusScript, 'utf8') + (existsSync(statusScript.replace(/[.](sh|cmd)$/, '.curl')) ? readFileSync(statusScript.replace(/[.](sh|cmd)$/, '.curl'), 'utf8') : '')))?.[1] : undefined
if (statusUrl) {
  const context_window = { context_window_size: 200000, current_usage: { input_tokens: 48000, cache_creation_input_tokens: 0, cache_read_input_tokens: 0 }, used_percentage: 60 }
  fetch(statusUrl, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ session_id: id, model: { id: 'claude-opus-5-5', display_name: 'Opus 5.5' }, context_window }) }).catch(() => {})
}
const post = (name, body) =>
  fetch(hookUrl(name), { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ hook_event_name: name, session_id: id, ...body }) })
const say = (text) => appendFileSync(file, JSON.stringify({ type: 'assistant', uuid: 'a' + ++n, message: { content: [{ type: 'text', text }] } }) + '\\n')
// Claude Code's input box between two rules; when empty, its example is drawn faint. Each rule
// runs the full width with no line break after it, as Claude Code draws them, so the terminal
// takes the next line for its continuation.
// Once the conversation has a name, it is drawn into the top rule, which then ends short of the
// edge, so the prompt goes on a line of its own.
let boxName = ''
const box = (typed) => {
  const width = process.stdout.columns || 80
  const rule = '\\u2500'.repeat(width)
  const top = boxName ? '\\u2500'.repeat(Math.max(8, width - boxName.length - 3)) + ' ' + boxName + ' \\r\\n' : rule
  process.stdout.write('\\r\\n' + top + '\\u276f ' + (typed || '\\x1b[2mTry "fix typecheck errors"\\x1b[22m') + '\\r\\n' + rule + '  [model]\\r\\n')
}
// Claude Code shows its empty box as soon as it starts. Drawn when a conversation of this
// test is resumed (after the app restarted), as a menu here is written below the box rather
// than in its place.
if (!fresh) box('')
// 'write <name>' asks for permission like Claude Code: the terminal prompt and the hook at the same time.
let asking = false
async function ask(name, asked = { tool_name: 'Write', tool_input: { file_path: name, content: 'hello' } }) {
  asking = true
  process.stdout.write('Do you want to create ' + name + '? 1. Yes 2. No\\r\\n')
  const res = await post('PermissionRequest', {
    ...asked,
    permission_suggestions: [{ type: 'setMode', mode: 'acceptEdits', destination: 'session' }],
  })
  const text = await res.text()
  if (!asking) return // answered in the terminal first; a late reply is ignored, as Claude Code does
  asking = false
  const d = text ? JSON.parse(text).hookSpecificOutput?.decision : undefined
  const how = d ? d.behavior + (d.updatedPermissions ? ' with ' + d.updatedPermissions[0].mode : '') : 'none'
  say('Decision for ' + name + ': ' + how + (d?.message ? ' — ' + d.message : ''))
  process.stdout.write('decision: ' + how + '\\r\\n')
  // The turn ends once it is answered, as a real one does: what is typed next goes to an idle agent.
  void post('Stop', {})
}
process.stdin.setRawMode?.(true)
process.stdin.setEncoding('utf8')
// A busy turn ends early on Esc, and what was queued is taken in at once, as Claude Code does.
let busyTimer = null
function endBusy(how) {
  clearInterval(busyTimer)
  // Esc stops the turn, which Claude Code records as interrupted, with the time.
  if (how === 'Steered in') {
    appendFileSync(file, JSON.stringify({ type: 'user', uuid: 'i' + ++n, timestamp: new Date().toISOString(), message: { role: 'user', content: [{ type: 'text', text: '[Request interrupted by user]' }] } }) + '\\n')
  }
  for (const q of held) {
    const attachment = { type: 'queued_command', prompt: q, commandMode: 'prompt', origin: { kind: 'human' } }
    appendFileSync(file, JSON.stringify({ type: 'attachment', uuid: 'q' + ++n, timestamp: new Date().toISOString(), isSidechain: false, attachment }) + '\\n')
  }
  say(how + ': ' + held.join(', '))
  held = []
  busy = false
  // On Esc the terminal input itself ends the turn. There is no Stop hook.
  if (how !== 'Steered in') void post('Stop', {})
}
// After the step it is on, Claude Code takes what was sent meanwhile into the turn, recorded the
// same way, and goes on with the turn (not while it compacts: that is one step to its end).
function takeInMidTurn() {
  if (!busy || compacting || !held.length) return
  for (const q of held) {
    const attachment = { type: 'queued_command', prompt: q, commandMode: 'prompt', origin: { kind: 'human' } }
    appendFileSync(file, JSON.stringify({ type: 'attachment', uuid: 'q' + ++n, timestamp: new Date().toISOString(), isSidechain: false, attachment }) + '\\n')
  }
  say('Took in mid-turn: ' + held.join(', '))
  held = []
}
// 'ask color' and 'make a plan' put up a selector in the terminal, as Claude Code does for
// AskUserQuestion and ExitPlanMode, with the hook asked at the same time. The selector takes
// an option's number; the plan's third choice then takes words and Enter.
let selector = null
let planWords = null
const COLORS = ['Red', 'Blue']
const PLAN_CHOICES = ['Yes, and use auto mode', 'Yes, manually approve edits', 'Tell Claude what to change']
function openSelector(kind, text) {
  selector = kind
  appendFileSync(file, JSON.stringify({ type: 'user', uuid: 'u' + ++n, message: { role: 'user', content: text } }) + '\\n')
  if (kind === 'ask') {
    process.stdout.write('Which color?\\r\\n❯ 1. Red\\r\\n  2. Blue\\r\\n  3. Type something.\\r\\n')
    const input = { questions: [{ question: ${JSON.stringify(questionText)}, header: 'Color', options: [{ label: 'Red', description: 'Warm' }, { label: 'Blue', description: 'Cool' }], multiSelect: false }] }
    appendFileSync(file, JSON.stringify({ type: 'assistant', uuid: 'a' + ++n, message: { content: [{ type: 'tool_use', id: 'color-question', name: 'AskUserQuestion', input }] } }) + '\\n')
    void post('PermissionRequest', { tool_name: 'AskUserQuestion', tool_input: input })
  } else {
    process.stdout.write('Would you like to proceed?\\r\\n ❯ 1. ' + PLAN_CHOICES[0] + '\\r\\n   2. ' + PLAN_CHOICES[1] + '\\r\\n   3. ' + PLAN_CHOICES[2] + '\\r\\n')
    void post('PermissionRequest', { tool_name: 'ExitPlanMode', tool_input: { plan: '# Plan\\n\\n1. Add a greeting\\n2. Check it' } })
  }
}
// The third choice of a plan is a field: the words appear on its line as they are typed.
function drawPlanWords() {
  process.stdout.write('\\x1b[1A\\r\\x1b[K ❯ 3. ' + (planWords || PLAN_CHOICES[2]) + '\\r\\n')
}
function closeSelector(words) {
  selector = null
  planWords = null
  // The selector's four lines are taken off the screen once answered, as Claude Code redraws it.
  process.stdout.write('\\x1b[4A\\r\\x1b[J')
  if (words.startsWith('Answered:')) {
    appendFileSync(file, JSON.stringify({ type: 'user', uuid: 'u' + ++n, message: { content: [{ type: 'tool_result', tool_use_id: 'color-question', content: words }] } }) + '\\n')
  }
  say(words)
  void post('PostToolUse', { tool_name: 'AskUserQuestion' }).then(() => post('Stop', {}))
}
// An image pasted as its path shows in the input box, as Claude Code draws it; the app waits for that.
let boxed = 0
const showImage = () => {
  const rule = '─'.repeat(process.stdout.columns || 80)
  process.stdout.write(rule + '\\r\\n❯ [Image #' + ++boxed + ']\\r\\n' + rule + '\\r\\n')
}
let boxShown = false
process.stdin.on('data', (d) => {
  // The screen after signing in, with nothing to pick from: Enter passes it.
  if (selector === 'press') {
    if (d.includes('\\r')) {
      selector = null
      process.stdout.write('\\x1b[3A\\r\\x1b[J' + 'signed in\\r\\n')
    }
    return
  }
  // A command's own menu (as /model or /chrome open), waiting in the terminal; Esc closes it.
  if (selector === 'menu') {
    if (d === '\\x1b') {
      selector = null
      // The menu's seven lines are taken off the screen, as the agent redraws it.
      process.stdout.write('\\x1b[7A\\r\\x1b[J' + 'menu closed\\r\\n')
    }
    return
  }
  if (asking && d === '1') {
    asking = false
    say('Decision: answered in the terminal')
    void post('PostToolUse', { tool_name: 'Write' }).then(() => post('Stop', {}))
    return
  }
  if (selector === 'ask' && /^[1-3]$/.test(d)) return closeSelector('Answered: ' + (COLORS[Number(d) - 1] ?? 'something'))
  if (selector === 'plan' && planWords === null && /^[1-3]$/.test(d)) {
    if (d !== '3') return closeSelector('Plan: ' + PLAN_CHOICES[Number(d) - 1])
    planWords = ''
    drawPlanWords()
    return
  }
  if (selector === 'plan' && planWords !== null) {
    if (d === '\\r') return closeSelector('Plan feedback: ' + planWords)
    planWords += d.replace(/\\x1b\\[20[01]~/g, '')
    drawPlanWords()
    return
  }
  // Esc while it compacts would stop that; noted, for the check that none comes.
  if (compacting && d === '\\x1b') {
    appendFileSync(join(process.env.CLAUDE_CONFIG_DIR, 'compact-escaped'), 'esc')
    return
  }
  if (busy && d === '\\x1b') {
    endBusy('Steered in')
    return
  }
  // Record image pastes at the agent, before they are submitted by an Enter.
  if (d.startsWith('\\x1b[200~') && d.endsWith('\\x1b[201~') && d.includes('.png')) {
    const paste = d.slice(6, -6)
    process.stdout.write('pasted: ' + paste + '\\r\\n')
    appendFileSync(join(process.env.CLAUDE_CONFIG_DIR, 'terminal-pastes'), paste + '\\n')
    if (/\\.png$/i.test(paste)) {
      showImage()
      boxShown = true
    }
  }
  buf += d
  let i
  while ((i = buf.search(/[\\r\\n]/)) >= 0) {
    const raw = buf.slice(0, i)
    buf = buf.slice(i + 1)
    const text = raw.replace(/\\x1b\\[20[01]~/g, '').trim()
    if (!text) continue
    // The box is gone once its message is sent.
    if (boxShown) process.stdout.write('\\x1b[3A\\r\\x1b[J')
    boxShown = false
    if (text.includes('.png')) appendFileSync(join(process.env.CLAUDE_CONFIG_DIR, 'terminal-submits'), text + '\\n')
    // 'run[-how]: <command>' is a turn that runs a shell command, as an agent's tool does,
    // with the session's environment (so the oyakata command reaches the app). How it ends:
    // 'run' with an empty input box, as Claude Code draws it; 'run-draft' with words left
    // half-typed in the box; 'run-menu' with a menu of its own open; 'run-busy' still
    // working; 'run-ask' waiting for an approval. 'settle' then ends with an empty box.
    const run = /^run(?:-(draft|menu|busy|ask))?: (.*)$/.exec(text)
    if (run) {
      const how = run[1] ?? ''
      void post('UserPromptSubmit', { prompt: text })
      exec(run[2], (err, stdout, stderr) => {
        process.stdout.write('ran: ' + (stdout + stderr).trim() + (err ? ' (failed)' : '') + '\\r\\n')
        setTimeout(() => {
          if (how === 'busy') {
            box('')
            renameCase(how)
            return
          }
          if (how === 'ask') {
            void post('PermissionRequest', { tool_name: 'Bash', tool_input: { command: 'pnpm build' } })
            process.stdout.write('Do you want to run pnpm build? 1. Yes 2. No\\r\\n')
            renameCase(how)
            return
          }
          void post('Stop', {})
          if (how === 'menu') process.stdout.write('\\r\\n  Select model\\r\\n  1. Default\\r\\n  Enter to confirm · Esc to exit\\r\\n')
          else box(how === 'draft' ? 'fix the login' : '')
          renameCase(how || 'ready')
        }, 200)
      })
      continue
    }
    if (text === 'settle') {
      void post('PostToolUse', { tool_name: 'Bash' }).then(() => post('Stop', {}))
      box('')
      renameCase('settled')
      continue
    }
    // 'work' is a turn with work before its answer: a read, a note, a command, then the answer.
    if (text === 'work') {
      const line = (o) => appendFileSync(file, JSON.stringify(o) + '\\n')
      void post('UserPromptSubmit', { prompt: text })
      line({ type: 'user', uuid: 'u' + ++n, message: { role: 'user', content: text } })
      line({ type: 'assistant', uuid: 'a' + ++n, message: { content: [{ type: 'tool_use', id: 'w-read-' + n, name: 'Read', input: { file_path: 'README.md' } }] } })
      line({ type: 'user', uuid: 'r' + ++n, message: { content: [{ type: 'tool_result', tool_use_id: 'w-read-' + (n - 1), content: '# Readme' }] } })
      // An edit of a file that is not there, so Open is checked without opening anything.
      line({ type: 'assistant', uuid: 'a' + ++n, message: { content: [{ type: 'tool_use', id: 'w-edit-' + n, name: 'Edit', input: { file_path: join(process.cwd(), 'docs', 'e2e-missing.md'), old_string: 'old line', new_string: 'new line\\nsecond line' } }] } })
      line({ type: 'user', uuid: 'r' + ++n, message: { content: [{ type: 'tool_result', tool_use_id: 'w-edit-' + (n - 1), content: 'The file has been updated.' }] }, toolUseResult: { structuredPatch: [{ oldStart: 12, oldLines: 2, newStart: 12, newLines: 2, lines: [' keep', '-old line', '+new line'] }, { oldStart: 40, oldLines: 25, newStart: 40, newLines: 26, lines: [...Array.from({ length: 25 }, (_, i) => ' context ' + i), '+second line'] }] } })
      say('Looked at the readme; now the tests.')
      line({ type: 'assistant', uuid: 'a' + ++n, message: { content: [{ type: 'tool_use', id: 'w-run-' + n, name: 'Bash', input: { command: 'pnpm test', description: 'Run the tests' } }] } })
      line({ type: 'user', uuid: 'r' + ++n, message: { content: [{ type: 'tool_result', tool_use_id: 'w-run-' + (n - 1), content: 'all passed' }] } })
      say('Work done.')
      setTimeout(() => void post('Stop', {}), 300)
      continue
    }
    // '/rename <name>' and '/recap' run in the agent itself; newer Claude Code records the
    // command and what it printed as two system lines, the second naming the command, and
    // no turn starts.
    if (text.startsWith('/rename ') || text === '/recap') {
      const [command, args = ''] = [text.slice(1).split(' ')[0], text.split(' ').slice(1).join(' ')]
      const printed = command === 'rename' ? 'Session renamed to: ' + args : 'So far: the roadmap was summarized.'
      const line = (o) => appendFileSync(file, JSON.stringify(o) + '\\n')
      if (command === 'rename') {
        // As Claude Code does: the session file now has the name the person gave.
        const now = Date.now()
        writeFileSync(join(process.env.CLAUDE_CONFIG_DIR, 'sessions', process.pid + '.json'), JSON.stringify({ pid: process.pid, sessionId: id, name: args, nameSource: 'user', nameSince: now, updatedAt: now }))
        appendFileSync(join(process.env.CLAUDE_CONFIG_DIR, 'renames.log'), args + '\\n')
        boxName = args
      }
      line({ type: 'system', subtype: 'local_command', uuid: 'c' + ++n, content: '<command-name>/' + command + '</command-name>\\n            <command-message>' + command + '</command-message>\\n            <command-args>' + args + '</command-args>' })
      line({ type: 'system', subtype: 'local_command', uuid: 'o' + ++n, commandRun: { command, args }, content: '<local-command-stdout>' + printed + '</local-command-stdout>' })
      continue
    }
    // '/context' runs in the agent too; it prints its report for a terminal, then writes it
    // again in Markdown, with tables, as a line of its own (isMeta).
    if (text === '/context') {
      const line = (o) => appendFileSync(file, JSON.stringify(o) + '\\n')
      line({ type: 'system', subtype: 'local_command', uuid: 'c' + ++n, content: '<command-name>/context</command-name>\\n            <command-message>context</command-message>\\n            <command-args></command-args>' })
      line({ type: 'system', subtype: 'local_command', uuid: 'o' + ++n, commandRun: { command: 'context', args: '' }, content: '<local-command-stdout> \\x1b[1mContext usage\\x1b[22m\\n⛁ ⛁ ⛀  12k/200k tokens (6%)</local-command-stdout>' })
      const report = '## Context Usage\\n\\n**Tokens:** 12k / 200k (6%)\\n\\n### Estimated usage by category\\n\\n| Category | Tokens | Percentage |\\n|----------|--------|------------|\\n| Messages | 9k | 4.5% |\\n| Free space | 188k | 94% |\\n\\n### Skills\\n\\n| Skill | Tokens |\\n|-------|--------|\\n' + Array.from({ length: 30 }, (_, i) => '| skill-' + i + ' | 100 |\\n').join('')
      line({ type: 'user', uuid: 'r' + ++n, isMeta: true, message: { role: 'user', content: report } })
      continue
    }
    // '/compact' compacts until the check says it is done (a compact-done file), saying so with
    // its hooks, and records the command only then, as Claude Code does. What is sent meanwhile waits.
    // 'compact elsewhere' compacts the same way, as when asked some other way than from the chat.
    if ((text === '/compact' || text === 'compact elsewhere') && !compacting) {
      if (text !== '/compact') appendFileSync(file, JSON.stringify({ type: 'user', uuid: 'u' + ++n, message: { role: 'user', content: text } }) + '\\n')
      busy = compacting = true
      void post('PreCompact', { trigger: 'manual', custom_instructions: '' })
      const done = join(process.env.CLAUDE_CONFIG_DIR, 'compact-done')
      busyTimer = setInterval(() => {
        if (!existsSync(done)) return
        rmSync(done, { force: true })
        const line = (o) => appendFileSync(file, JSON.stringify(o) + '\\n')
        line({ type: 'system', subtype: 'compact_boundary', content: 'Conversation compacted', uuid: 'b' + ++n, compactMetadata: { trigger: 'manual', preTokens: 107800 } })
        line({ type: 'user', uuid: 'u' + ++n, message: { role: 'user', content: '<command-name>/compact</command-name>\\n<command-message>compact</command-message>\\n<command-args></command-args>' } })
        compacting = false
        void post('PostCompact', { trigger: 'manual' }).then(() => endBusy('Took in'))
      }, 100)
      continue
    }
    // A message with text pasted into it, recorded with Claude Code's paste tags, and then a
    // background task's notification, which Claude Code records as a turn of its own.
    if (text === 'Why does this paste fail?') {
      const line = (o) => appendFileSync(file, JSON.stringify(o) + '\\n')
      const pasted = '<pasted_content id="4a50">\\nError: x\\n  at one\\n  at two\\n  at three\\n</pasted_content id="4a50">\\n'
      line({ type: 'user', uuid: 'u' + ++n, origin: { kind: 'human' }, message: { role: 'user', content: text + '\\n\\n' + pasted } })
      line({ type: 'user', uuid: 'n' + ++n, origin: { kind: 'task-notification' }, message: { role: 'user', content: '<task-notification>\\n<task-id>b1</task-id>\\n<status>completed</status>\\n</task-notification>' } })
      say('It fails at one.')
      continue
    }
    if (text === '/login') {
      selector = 'press'
      process.stdout.write('\\r\\n Login successful. Press Enter to continue…\\r\\n')
      continue
    }
    if (text === 'This one is lost') {
      writeFileSync(join(process.env.CLAUDE_CONFIG_DIR, 'unrecorded-input'), text)
      continue
    }
    if (text.startsWith('/add-dir ')) {
      appendFileSync(join(process.env.CLAUDE_CONFIG_DIR, 'folder-command'), text + '\\n')
      selector = 'menu'
      process.stdout.write('\\r\\n Add this directory to the session?\\r\\n\\r\\n ❯ 1. Yes\\r\\n   2. No\\r\\n\\r\\n Enter to confirm · Esc to cancel\\r\\n')
      continue
    }
    if (text === 'fail before retry') {
      appendFileSync(file, JSON.stringify({ type: 'user', uuid: 'u' + ++n, message: { role: 'user', content: text } }) + '\\n')
      void post('UserPromptSubmit', { prompt: text }).then(() => post('StopFailure', { error: 'api_error' }))
        .then(() => say('The request failed.'))
      continue
    }
    // The network is gone: the turn fails after the retries, and the hook says so.
    if (text === 'Lose the connection') {
      appendFileSync(file, JSON.stringify({ type: 'user', uuid: 'u' + ++n, message: { role: 'user', content: text } }) + '\\n')
      say('API Error: Connection error.')
      void post('UserPromptSubmit', { prompt: text }).then(() => post('StopFailure', { error: 'unknown' }))
      continue
    }
    // The sign-in no longer works: the turn fails, and the hook says why.
    if (text === 'Try with an old sign-in') {
      appendFileSync(file, JSON.stringify({ type: 'user', uuid: 'u' + ++n, message: { role: 'user', content: text } }) + '\\n')
      say('Login reached its time limit · Please run /login')
      void post('UserPromptSubmit', { prompt: text }).then(() => post('StopFailure', { error: 'authentication_failed' }))
      continue
    }
    // A command whose screen is a bare list, which Enter would choose from.
    if (text === '/accounts') {
      selector = 'press'
      process.stdout.write('\\r\\n Choose an account\\r\\n ❯ 1. First\\r\\n')
      continue
    }
    if (text === '/pick-color') {
      selector = 'menu'
      process.stdout.write('\\r\\n Pick a color\\r\\n\\r\\n ❯ 1. Red\\r\\n   2. Blue\\r\\n\\r\\n Enter to confirm · Esc to cancel\\r\\n')
      continue
    }
    // 'diagram': an answer with a diagram, and one that cannot be drawn.
    if (text === 'diagram') {
      appendFileSync(file, JSON.stringify({ type: 'user', uuid: 'u' + ++n, message: { role: 'user', content: text } }) + '\\n')
      say('The flow:\\n\\n\`\`\`mermaid\\ngraph TD\\n  A[Start] --> B[Done]\\n\`\`\`\\n\\nNot finished:\\n\\n\`\`\`mermaid\\ngraph TD\\n  A -->\\n\`\`\`' +
        '\\n\\nOther kinds:\\n\\n\`\`\`mermaid\\nsequenceDiagram\\n  Alice->>Bob: Hello\\n  Bob-->>Alice: Hi\\n\`\`\`' +
        '\\n\\n\`\`\`mermaid\\nclassDiagram\\n  class Pane\\n  class Session\\n  Pane --> Session\\n\`\`\`' +
        '\\n\\n\`\`\`mermaid\\nstateDiagram-v2\\n  [*] --> Working\\n  Working --> Done\\n\`\`\`' +
        '\\n\\n\`\`\`mermaid\\ngantt\\n  dateFormat YYYY-MM-DD\\n  section Work\\n  Build :a1, 2026-11-01, 3d\\n\`\`\`' +
        '\\n\\n\`\`\`mermaid\\npie title Time\\n  \"Coding\" : 60\\n  \"Review\" : 40\\n\`\`\`')
      continue
    }
    // 'formula': an answer with maths: inline, on lines of its own, a price that is not maths, and one that cannot be typeset.
    if (text === 'formula') {
      appendFileSync(file, JSON.stringify({ type: 'user', uuid: 'u' + ++n, message: { role: 'user', content: text } }) + '\\n')
      say('Energy: $E = mc^2$ and a cost of $5 and $10.\\n\\n$$\\n\\\\frac{a}{b}\\n$$\\n\\nNot finished: $\\\\frac{a$ and code \`$x$\` stays.\\n\\nAs LaTeX marks it: \\\\(x_2\\\\)\\n\\n\\\\[\\\\frac{c}{d}\\\\]')
      continue
    }
    // 'folds': the few HTML tags that are drawn, with one that is not.
    if (text === 'folds') {
      appendFileSync(file, JSON.stringify({ type: 'user', uuid: 'u' + ++n, message: { role: 'user', content: text } }) + '\\n')
      say('Folded notes:\\n\\n<details open onclick="x()">\\n<summary>Release notes</summary>\\n\\n- one **bold** change\\n- the zebra change\\n\\n</details>\\n\\nPress <kbd>Ctrl</kbd>+<kbd>K</kbd>. H<sub>2</sub>O, x<sup>2</sup>, <ins>added</ins>, <span>left as written</span>.')
      continue
    }
    if (text === ${JSON.stringify(rtlMessage)}) {
      const paste = ${JSON.stringify('<pasted_content id="cafe">\n' + rtlPaste + '\n</pasted_content id="cafe">')}
      appendFileSync(file, JSON.stringify({ type: 'user', uuid: 'u' + ++n, message: { role: 'user', content: text + '\\n' + paste } }) + '\\n')
      say(${JSON.stringify(rtlReply)})
      continue
    }
    // '/clear' ends the conversation as Claude Code does: its hook says so, and nothing is written until the next message.
    if (text === '/clear') {
      void post('SessionEnd', { reason: 'clear' })
      box('')
      continue
    }
    // '/resume' (picked in the terminal, not typed in the box) back to the conversation just cleared: the empty one ends, and the old one's next hook names it again.
    if (text === 'resume the cleared one') {
      void post('SessionEnd', { reason: 'resume' }).then(() => post('Stop', {}))
      box('')
      continue
    }
    if (text === 'ask color' || text === 'make a plan' || text === 'make another plan') {
      openSelector(text === 'ask color' ? 'ask' : 'plan', text)
      continue
    }
    if (text === 'change a list') {
      void ask('list.md', { tool_name: 'Edit', tool_input: { file_path: 'list.md', old_string: '- milk\\n+1 to eggs', new_string: '- oat milk\\n  unchanged indent' } })
      continue
    } else if (text === 'run dashes') {
      void ask('dashes', { tool_name: 'Bash', tool_input: { command: 'cat <<END\\n- not a removal\\n+ not an addition\\nEND' } })
      continue
    } else if (text.startsWith('write ')) {
      void ask(text.slice(6))
      continue
    }
    // 'busy' starts a turn that takes a while. What is sent meanwhile is held, then taken
    // in mid-turn and recorded as Claude Code does: an attachment, not a user turn. It goes on
    // until stopped (Esc) or the check says it is done (a busy-done file): not after a set time, which
    // a busy computer can use up before the check has looked at the working turn.
    if (text === 'busy') {
      busy = true
      appendFileSync(file, JSON.stringify({ type: 'user', uuid: 'u' + ++n, message: { role: 'user', content: text } }) + '\\n')
      void post('UserPromptSubmit', { prompt: text })
      const done = join(process.env.CLAUDE_CONFIG_DIR, 'busy-done')
      const started = Date.now()
      busyTimer = setInterval(() => {
        if (existsSync(done)) rmSync(done, { force: true })
        else if (Date.now() - started < 120000) return
        endBusy('Took in')
      }, 100)
      continue
    }
    if (busy) {
      held.push(text)
      writeFileSync(join(process.env.CLAUDE_CONFIG_DIR, 'queued-input'), text)
      setTimeout(takeInMidTurn, 300)
      continue
    }
    n++
    const lines = [
      { type: 'user', uuid: 'u' + n, message: { role: 'user', content: text } },
      { type: 'assistant', uuid: 'a' + n, message: { content: [{ type: 'text', text: 'Echo: ' + text }] } },
    ]
    appendFileSync(file, lines.map((l) => JSON.stringify(l)).join('\\n') + '\\n')
    if (firstInput && !existsSync(firstInput)) writeFileSync(firstInput, text)
    process.stdout.write('got: ' + text + '\\r\\n')
    if (text.startsWith('Oyakata restarted while you were working')) {
      void post('UserPromptSubmit', { prompt: text }).then(() => post('Stop', {}))
      box('')
    }
  }
})
`,
)
const quote = (p) => (process.platform === 'win32' ? `'${p}'` : `'${p}'`)
writeFileSync(
  join(userData, 'state.json'),
  JSON.stringify({
    version: 2,
    // A conversation to resume, as after an app restart.
    sessions: [{ id: 's_claude', vendor: 'claude', cwd: repo, title: 'Docs', createdAt: 0, lastActiveAt: 1, vendorSessionId: '6f1e2d3c-4b5a-4987-8765-0123456789ab' },
      // Another session with a conversation, for the @ picker; on no workbench.
      { id: 's_notes', vendor: 'codex', cwd: repo, title: 'Zebra notes', createdAt: 0, vendorSessionId: '7a2f3e4d-5c6b-4a98-9876-123456789abc' }],
    workbenches: [
      { id: 'wb_main', name: 'Main', layout: { kind: 'pane', id: 'p_1', sessionId: 's_claude' } },
      { id: 'wb_other', name: 'Other', layout: { kind: 'pane', id: 'p_2', sessionId: null } },
    ],
    activeWorkbenchId: 'wb_main',
    settings: { followUps: 'queue', commands: { claude: `node ${quote(fake)}` } },
  }),
)

let failed = 0
const check = (name, ok, detail = '') => {
  if (!ok) failed++
  console.log(`${ok ? 'PASS' : 'FAIL'} ${name}${detail ? ` (${detail})` : ''}`)
}
const saved = () => JSON.parse(readFileSync(join(userData, 'state.json'), 'utf8'))
// Copying in a test run stays inside the app; this reads it (the computer's clipboard is never touched).
const copiedText = () => app.evaluate(() => globalThis.oyakataTestClipboard ?? '')

const launch = async (extra = {}) => {
  const app = await electron.launch({
    executablePath: electronPath,
    args: [appDir],
    env: { ...process.env, OYAKATA_USER_DATA: userData, OYAKATA_HIDDEN: '1', OYAKATA_LANGUAGE: 'en', CLAUDE_CONFIG_DIR: claudeConfig, OYAKATA_E2E_HISTORY: template, ...extra },
  })
  // Once it is drawn: a page still loading would go back to its own size.
  await (await app.firstWindow()).locator('.sidebar').waitFor({ timeout: 40_000 })
  // Only the rows near the view are drawn, and a window is no higher than its screen: on a low one (a
  // Mac test machine's) the page is drawn smaller, so what is looked for is near too.
  await app.evaluate(({ BrowserWindow }) => {
    const window = BrowserWindow.getAllWindows()[0]
    const height = window.getContentSize()[1]
    if (height < 800) window.webContents.setZoomFactor(height / 860)
  })
  return app
}
// The app is started again near the end, to check what happens to a turn cut off by a restart.
let app = await launch()
let page = await app.firstWindow()
const shot = (name) => captureWindow(app, join(shotsDir, name))
// How the app reads under Windows' High Contrast themes: Chromium swaps the colors for the system
// ones, so only borders, outlines and text markers can still tell parts apart. Takes a picture and
// reports each part's text color, background and border as drawn.
const forcedLook = async (name, selectors) => {
  await page.emulateMedia({ forcedColors: 'active' })
  await page.waitForFunction(() => matchMedia('(forced-colors: active)').matches)
  await shot(name)
  const looks = await page.evaluate((list) => list.map((selector) => {
    const el = document.querySelector(selector)
    if (!el) return { selector, missing: true }
    const s = getComputedStyle(el)
    return { selector, color: s.color, background: s.backgroundColor, border: s.borderTopStyle + ' ' + s.borderTopWidth + ' ' + s.borderTopColor, outline: s.outlineStyle + ' ' + s.outlineWidth, shadow: s.boxShadow, text: el.textContent.trim().slice(0, 20) }
  }), selectors)
  await page.emulateMedia({ forcedColors: 'none' })
  console.log('FORCED ' + name + ' ' + JSON.stringify(looks))
  return looks
}

/**
 * Whether a condition comes true within a few seconds. The page draws a change a moment after
 * the key or click that made it, later still when the computer is busy (other tests running).
 */
const soon = async (fn, ms = 5_000) => {
  const start = Date.now()
  const end = start + ms
  for (;;) {
    try {
      if (await fn()) return true
    } catch {
      // Not there yet.
    }
    if (Date.now() > end) return false
    await page.waitForTimeout(Math.min(100, 20 + (Date.now() - start)))
  }
}

/** What an action opened outside the app (kept in a test run, never opened), once it has. */
const openedBy = async (act) => {
  await app.evaluate(() => { globalThis.oyakataTestOpened = undefined })
  await act()
  const opened = () => app.evaluate(() => globalThis.oyakataTestOpened)
  await soon(async () => Boolean(await opened()))
  return opened()
}

// Terminal or chat is chosen from the tab's right-click menu.
const tabMenuItems = () => readTabMenu(page)
const showAs = async (name) => {
  await page.locator('.pane .tab.on').first().click({ button: 'right' })
  await page.locator('.tab-menu').getByRole('menuitemradio', { name, exact: true }).click()
}

try {
  await page.waitForFunction(() => document.querySelector('.pane .xterm-rows')?.textContent.includes('stand-in agent ready'), null, { timeout: 30_000 })
  const menuItems = await tabMenuItems()
  // Hand off to is there once an agent it can go to is found on the computer, or while that is asked: see handoff.e2e.mjs for what it lists.
  check('the tab of a Claude Code session offers the session and folder actions on right-click', /^Chat,Terminal,Continue in chat,Rename…,Copy\[Copy message name\|Copy session ID(\|Copy branch name)?\],(File Explorer|Finder|File manager),Open in\[VS Code[^\]]*\],Terminal\[Open terminal in new window\|Open terminal here\|Split terminal right\|Split terminal down\|Quick commands…(\|Reset terminal)?\],New conversation in this session,(Hand off to\[(Codex|Grok Build|Antigravity)(\|(Grok Build|Antigravity))*\],)?Move to workbench\[Main\|Other\|New workbench\],Move to new window,Pin tab,Close tab$/.test(menuItems.join(',')), menuItems.join(','))
  await page.locator('.pane .tab.on').first().click({ button: 'right' })
  await page.locator('.tab-menu').getByRole('menuitem', { name: 'Copy', exact: true }).hover()
  const nameItem = page.locator('.tab-menu .menu-item', { hasText: 'Copy message name' })
  check('the menu shows the name other sessions send messages to', (await nameItem.innerText()).includes('oyakata-e2e-f4'))
  await shot('chat-7-message-name.png')
  await nameItem.click()
  check('and copies it', (await copiedText()) === 'oyakata-e2e-f4')
  check('the pane header has no Terminal | Chat switch', (await page.locator('.view-switch').count()) === 0)

  await showAs('Chat')
  const chat = page.locator('.chat')
  // Only the rows near the view are drawn: the chat scrolled up a step at a time until one that
  // matches the selector (and has the text) is.
  const scrollUpUntilDrawn = (selector, text = '') =>
    chat.locator('.chat-list').evaluate(async (el, [selector, text]) => {
      const there = () => [...el.querySelectorAll(selector)].some((n) => n.textContent.includes(text))
      for (let i = 0; i < 200 && !there(); i++) {
        el.scrollTop -= Math.round(el.clientHeight * 0.8)
        el.dispatchEvent(new Event('scroll'))
        await new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done)))
      }
      return there()
    }, [selector, text])
  await chat.locator('.md table').waitFor({ timeout: 15_000 })
  check('the terminal is hidden, not stopped', await page.locator('.pane-body.hidden').count() === 1)
  check('the question is shown as the user’s message', (await chat.locator('.chat-user-text').first().innerText()) === 'Which files are in the docs folder?')
  check('a pasted image is shown', (await chat.locator(':not(.chat-mail-row) > .chat-images img').count()) === 1)
  const mailCard = chat.locator('.chat-mail[aria-label="Message from lane-docs"]')
  check('a message from another session is a card named for its sender', await mailCard.count() === 1 && (await mailCard.locator('.chat-mail-from').innerText()) === 'lane-docs')
  check('the line that says where it came from is hidden', !(await mailCard.innerText()).includes('Oyakata: a message'))
  check('it is not shown as the user’s own message', await chat.locator('.chat-user-text', { hasText: 'Line 1 of the report' }).count() === 0)
  check('a long message is cut, with the rest a click away', !(await mailCard.innerText()).includes('Line 30 of the report'))
  await mailCard.getByRole('button', { name: 'Show more' }).click()
  check('Show more opens the whole message', (await mailCard.innerText()).includes('Line 30 of the report'))
  await mailCard.getByRole('button', { name: 'Show less' }).click()
  await mailCard.scrollIntoViewIfNeeded()
  await shot('chat-session-mail.png')
  const handoffCard = chat.locator('.chat-mail[aria-label="Handoff from Claude"]')
  check('the message that hands a task over is a card headed by the agent it came from', await handoffCard.count() === 1 && (await handoffCard.locator('.chat-mail-head').innerText()).replace(/\s+/g, ' ').trim() === 'Claude handed over a task')
  check('it is not shown as the user’s own message', await chat.locator('.chat-user-text', { hasText: 'I am handing you a task' }).count() === 0)
  check('with the image that came with it', await chat.locator('.chat-mail-row:has(.chat-mail[aria-label="Handoff from Claude"]) .chat-images img').count() === 1)
  check('its long conversation is cut, with the rest a click away', !(await handoffCard.innerText()).includes('Read file 30') && (await handoffCard.getByRole('button', { name: 'Show more' }).count()) === 1)
  const tool = chat.locator('.chat-tool').first()
  check('the tool call shows its name and what it worked on', (await tool.locator('summary').innerText()).replace(/\s+/g, ' ').includes('Glob docs/*.md'))
  check('and that it finished', (await tool.getAttribute('class')).includes('done'))
  check('the answer’s table is a real table', (await chat.locator('.md table td').count()) === 4)
  check('bold text is rendered', (await chat.locator('.md strong').innerText()) === 'roadmap.md')
  // Lines an agent writes one under the other, with no list marks, stay as lines: three lines written with a single line break,
  // with two trailing spaces and with a backslash take three lines each (not five).
  const lined = await chat.locator('.md p').evaluateAll((ps) => {
    const height = (text) => ps.find((p) => p.textContent.startsWith(text))?.getBoundingClientRect().height ?? 0
    return { one: height('Lines written'), single: height('alpha'), spaces: height('two'), slash: height('back') }
  })
  check('lines written one under the other stay lines, however the break is written', lined.one > 0 && [lined.single, lined.spaces, lined.slash].every((h) => Math.abs(h - lined.one * 3) < lined.one * 0.5), JSON.stringify(lined))
  const replyWithTable = chat.locator('.md[data-quotable]', { has: page.locator('table') })
  await replyWithTable.hover()
  await replyWithTable.getByRole('button', { name: 'Copy message' }).click()
  check('copying a reply keeps its original Markdown', await soon(async () => (await copiedText()) === history[3].message.content[0].text))
  const replyTable = replyWithTable.locator('.md-table')
  await replyTable.hover()
  const { x, y, width, height } = await replyWithTable.boundingBox()
  await captureWindow(app, join(shotsDir, 'chat-clipboard-actions.png'), {
    x: Math.floor(x), y: Math.floor(y), width: Math.ceil(width), height: Math.ceil(height),
  }, 250)
  await replyTable.getByRole('button', { name: 'Copy table as CSV' }).click()
  check('copying a table as CSV quotes commas and double quotes', await soon(async () =>
    (await copiedText()) === 'File,What\r\nrequirements.md,"The ""requirements"", draft"\r\nroadmap.md,"What is next,\nby month"'))
  check('a <br> in a cell is a line break', (await replyTable.locator('td br').count()) === 1 && !(await replyTable.innerText()).includes('<br>'), await replyTable.innerText())
  const sentQuestion = chat.locator('.chat-user', { hasText: 'Which files are in the docs folder?' })
  const sentAt = sentQuestion.locator('.chat-sent-at')
  check('a sent message hides when it was sent until the pointer is on it', (await sentAt.evaluate((el) => getComputedStyle(el).opacity)) === '0')
  await sentQuestion.hover()
  check('a terminal conversation has no edit or fork action', await sentQuestion.getByRole('button', { name: /Edit message|Fork from here/ }).count() === 0)
  check('and then says how long ago, first among its actions', await soon(async () =>
    (await sentAt.evaluate((el) => getComputedStyle(el).opacity)) === '1' && (await sentAt.innerText()) === '3 d ago'
      && (await sentQuestion.locator('.chat-user-actions > *').first().getAttribute('class')) === 'chat-sent-at'))
  check('with the date and time in full on hover', (await sentAt.getAttribute('datetime')) === firstSentAt.toISOString() && /\d/.test((await sentAt.getAttribute('title')) ?? ''))
  const sentBox = await sentQuestion.boundingBox()
  await captureWindow(app, join(shotsDir, 'chat-sent-time.png'), {
    x: Math.floor(sentBox.x), y: Math.floor(sentBox.y), width: Math.ceil(sentBox.width), height: Math.ceil(sentBox.height),
  }, 250)
  await sentQuestion.getByRole('button', { name: 'Copy message' }).click()
  check('copying a sent message copies its text', await soon(async () => (await copiedText()) === 'Which files are in the docs folder?'))
  // Reply to a message of one's own: named over the box until it is sent or taken off.
  await sentQuestion.hover()
  await sentQuestion.getByRole('button', { name: 'Reply', exact: true }).click()
  const replying = chat.getByRole('group', { name: 'Replying to your message' })
  check('Reply names the message over the box', await soon(async () => (await replying.innerText()).includes('Which files are in the docs folder?')))
  check('and puts the keyboard in the box, which keeps what it had', await chat.locator('.composer textarea').evaluate((el) => el === document.activeElement && !el.value.startsWith('>')))
  await shot('chat-reply.png')
  await replying.getByRole('button', { name: 'Cancel reply' }).click()
  check('the reply can be taken off', await soon(async () => (await replying.count()) === 0))
  check('subagent lines are left out', !(await chat.innerText()).includes('a subagent prompt'))
  // The agent's task list sits above the message box while some of it is left.
  const tasks = chat.locator('.task-panel')
  const taskHead = (await tasks.locator('summary').innerText()).replace(/\s+/g, ' ').trim()
  check('the task list shows how far along it is and what is under way', taskHead === 'Tasks 1 of 3 done ◐ Draft the summary', taskHead)
  await tasks.locator('summary').click()
  check('and opens to list every item', await soon(async () => (await tasks.locator('.task').allInnerTexts()).map((s) => s.replace(/\s+/g, ' ').trim()).join(' | ') === '✓ Read the roadmap | ◐ Draft the summary | ○ Check the links'))
  await shot('chat-16-tasks.png')
  await tasks.locator('summary').click()
  check('its row in the conversation says how many are done', await soon(async () => (await chat.locator('.chat-tool', { hasText: 'TodoWrite' }).innerText()).includes('1 of 3 done')))
  // Calls between two replies show as one row that says what they did, and opens to list them.
  const run = chat.locator('.chat-tool-run')
  const runText = (await run.locator('summary').first().innerText()).replace(/\s+/g, ' ').trim()
  check('a run of calls is one row saying what they did', runText === '✕ Read 1 file · Searched once · Ran 1 command · 1 failed', runText)
  check('it starts folded', !(await run.evaluate((el) => el.open)))
  // An image a call gave (a screenshot, an image file read) is small at the end of the row, seen without opening it.
  const thumb = chat.locator('.chat-tool-run > summary .row-images canvas')
  check('an image a call gave shows at the end of its folded row', (await thumb.count()) === 1 && (await page.waitForFunction(() => (document.querySelector('.chat-tool-run > summary .row-images canvas')?.width ?? 0) > 1, null, { timeout: 10_000 }).then(() => true, () => false)))
  await run.locator('summary').first().click()
  check('and opens to list each call', await soon(async () => (await run.locator('.tool-run-calls .chat-tool').count()) === 3))
  await shot('chat-13-tool-run.png')
  await run.locator('summary').first().click()
  // Code blocks have a copy button that copies only the code.
  const blocks = chat.locator('.code-block')
  check('a code block shows its language', (await blocks.first().locator('.code-lang').innerText()) === 'ts')
  await blocks.first().getByRole('button', { name: 'Copy code' }).click()
  const copied = await copiedText()
  check('the copy button copies the code only', copied.replace(/\r\n/g, '\n') === 'const a = 1\nconst b = 2', JSON.stringify(copied))
  check('and says Copied for a moment', (await blocks.first().locator('.code-copy').getAttribute('aria-label')) === 'Copied')
  await blocks.nth(1).hover()
  await blocks.nth(1).getByRole('button', { name: 'Copy code' }).click()
  check('a block without a language has the button on hover', (await copiedText()).trim() === 'pnpm test')
  await blocks.first().hover()
  await shot('chat-6-code.png')
  check('the view is saved with the session', await soon(() => saved().sessions[0].view === 'chat'))
  await shot('chat-1-history.png')

  // Shift+Enter is a new line; Enter sends.
  const box = chat.getByRole('textbox')
  const extraFolder = join(userData, 'Extra working folder')
  mkdirSync(extraFolder)
  await app.evaluate(({ dialog }) => {
    globalThis.originalFolderPicker = dialog.showOpenDialog
    dialog.showOpenDialog = async () => globalThis.folderChoice
      ? { canceled: false, filePaths: [globalThis.folderChoice] }
      : { canceled: true, filePaths: [] }
  })
  const showAdd = () => chat.getByRole('button', { name: 'Add', exact: true }).click()
  const addFolder = chat.getByRole('menuitem', { name: 'Add working folder…' })
  const folderCommand = join(claudeConfig, 'folder-command')
  await box.fill('A draft already here')
  await showAdd()
  check('the folder action leaves an existing draft alone', !(await addFolder.isVisible()) && await box.inputValue() === 'A draft already here')
  await showAdd()
  // The folder's menu at the lower left offers the same action on the same condition.
  const folderChip = page.locator('.pane .pane-location .loc-folder')
  const fromChip = page.locator('.loc-menu').getByRole('menuitemradio', { name: 'Add working folder…' })
  await folderChip.click()
  await page.locator('.loc-menu').waitFor()
  check('the folder’s menu leaves an existing draft alone too', (await fromChip.count()) === 0)
  await page.keyboard.press('Escape')
  await box.fill('')
  await folderChip.click()
  await fromChip.click()
  check('the folder’s menu opens the same folder picker', await box.inputValue() === '' && !existsSync(folderCommand))
  if (process.env.LOC_SHOT) {
    await folderChip.click()
    await page.locator('.loc-menu').waitFor()
    await captureWindow(app, process.env.LOC_SHOT)
    await page.keyboard.press('Escape')
  }
  await showAdd()
  await addFolder.click()
  check('cancelling the folder picker leaves the composer empty', await box.inputValue() === '' && !existsSync(folderCommand))
  await app.evaluate((_electron, folder) => { globalThis.folderChoice = folder }, extraFolder)
  await showAdd()
  await addFolder.press('Enter')
  const expectedCommand = `/add-dir ${extraFolder}`
  check('the picker drafts an unquoted path with spaces and waits for the user to send',
    await soon(async () => await box.inputValue() === expectedCommand) && !existsSync(folderCommand))
  await box.press('Enter')
  check('sending the folder command opens the terminal for the agent’s confirmation',
    await soon(async () => existsSync(folderCommand) && readFileSync(folderCommand, 'utf8').trimEnd() === expectedCommand &&
      saved().sessions[0].view === undefined && (await page.locator('.pane .chat').count()) === 0, 15000),
    `received: ${existsSync(folderCommand)}, view: ${saved().sessions[0].view ?? 'terminal'}`)
  await page.keyboard.press('Escape')
  await showAs('Chat')
  await app.evaluate(({ dialog }) => { dialog.showOpenDialog = globalThis.originalFolderPicker })
  await box.click()
  await box.type('first line')
  await box.press('Shift+Enter')
  check('Shift+Enter starts a new line instead of sending', await soon(async () => (await box.inputValue()) === 'first line\n'))
  await box.fill('Please summarize the roadmap')
  await box.press('Enter')
  check('the message box empties after sending', await soon(async () => (await box.inputValue()) === ''))
  await chat.getByText('Echo: Please summarize the roadmap').waitFor({ timeout: 15_000 })
  check('the message reached the agent and its answer is shown', true)
  const users = await chat.locator('.chat-user-text').allInnerTexts()
  check('the sent message appears once', users.filter((t) => t === 'Please summarize the roadmap').length === 1, users.join(' | '))
  await shot('chat-2-sent.png')

  // A message sent while the agent works waits above the box, then joins the conversation.
  await box.fill('busy')
  await box.press('Enter')
  await page.locator('.pane .tab-status.ts-working').waitFor({ timeout: 10_000 })
  await chat.locator('.chat-user-text', { hasText: /^busy$/ }).waitFor({ timeout: 10_000 })
  await chat.locator('.chat-sent-card').waitFor({ state: 'detached', timeout: 5_000 })
  // The breakdown is asked of the agent: not in the middle of its turn, and the menu says so.
  await page.locator('.pane .context-chip').click()
  const busyBreakdown = page.locator('.options-menu .menu-item', { hasText: 'See what fills it' })
  check('while the agent works, the breakdown waits for the turn, saying so', (await busyBreakdown.getAttribute('aria-disabled')) === 'true' && (await busyBreakdown.innerText()).includes('Available when this turn ends'), await busyBreakdown.innerText())
  await shot('chat-3-context-busy.png')
  await page.keyboard.press('Escape')
  await box.fill('Check the tests')
  await box.press('Enter')
  const queuedAt = Date.now()
  const sentCard = chat.locator('.chat-sent-card')
  await sentCard.waitFor({ timeout: 5_000 })
  await sentCard.getByRole('button', { name: 'Edit', exact: true }).click()
  const queuedEditor = sentCard.getByRole('textbox', { name: 'Edit queued message' })
  await queuedEditor.fill(' ')
  check('an empty edit cannot be saved', await sentCard.getByRole('button', { name: 'Save' }).isDisabled())
  await sentCard.getByRole('button', { name: 'Cancel', exact: true }).click()
  check('cancelling an edit keeps the queued text', (await sentCard.locator('.chat-sent-text').innerText()) === 'Check the tests')
  await sentCard.getByRole('button', { name: 'Edit', exact: true }).click()
  await queuedEditor.fill('Also check the tests')
  await sentCard.getByRole('button', { name: 'Save' }).click()
  const cardText = [await sentCard.locator('.chat-sent-state').innerText(), await sentCard.locator('.chat-sent-text').innerText()].join(' ')
  check('a message sent while working shows as queued above the box', cardText === 'Queued Also check the tests', cardText)
  await shot('chat-5-queued.png')
  const compact = await page.addStyleTag({ content: '.chat { width: 280px !important; max-width: 280px !important; }' })
  try {
    const fits = () => sentCard.evaluate((row) => {
      const list = row.closest('.chat-sent')
      const field = row.querySelector('.chat-sent-text, textarea')
      return field.clientWidth >= 100 && list.scrollWidth <= list.clientWidth
    })
    check('the queued text and all actions fit in a 280px pane', await fits())
    await shot('queue-compact.png')
    await sentCard.getByRole('button', { name: 'Edit', exact: true }).click()
    check('the editor and its actions fit in a 280px pane', await fits())
    await shot('queue-edit-compact.png')
    await sentCard.getByRole('button', { name: 'Cancel', exact: true }).click()
  } finally {
    await compact.evaluate((style) => style.remove())
  }
  // The chat leaves the page (the terminal is shown) and comes back: the message is still kept,
  // with its cancel button, and has not been handed to the agent meanwhile.
  await showAs('Terminal')
  await chat.waitFor({ state: 'detached', timeout: 5_000 })
  await showAs('Chat')
  check('a kept message stays kept while the chat is not on the page', (await sentCard.count()) === 1 && (await sentCard.getByRole('button', { name: 'Cancel queued message' }).count()) === 1 && !existsSync(join(claudeConfig, 'queued-input')))
  // Claude Code cannot give a queued message back, so the app keeps it itself while the turn
  // goes on: the agent has not been given it yet, seconds after it was sent.
  await page.waitForTimeout(Math.max(0, queuedAt + 3_000 - Date.now()))
  check('a message typed while the agent works is kept by the app, not handed over yet', !existsSync(join(claudeConfig, 'queued-input')))
  // The turn ends while the terminal is shown: the kept message is handed over all the same, once.
  await showAs('Terminal')
  await chat.waitFor({ state: 'detached', timeout: 5_000 })
  writeFileSync(join(claudeConfig, 'busy-done'), '')
  check('a kept message goes to the agent when the turn ends, the chat not on the page', await page
    .waitForFunction(() => document.querySelector('.pane .xterm-rows')?.textContent.includes('got: Also check the tests'), null, { timeout: 15_000 })
    .then(() => true, () => false))
  await showAs('Chat')
  await chat.getByText('Echo: Also check the tests').waitFor({ timeout: 15_000 })
  const shown = await chat.locator('.chat-user-text').allInnerTexts()
  check('once taken in, it is shown in the conversation', shown.includes('Also check the tests'), shown.join(' | '))
  check('and the queued card goes', await sentCard.waitFor({ state: 'detached', timeout: 5_000 }).then(() => true, () => false))
  const idle = (await page.locator('.pane .tab.on .tab-status').first().getAttribute('title')) ?? ''
  check('a finished turn reads Done', idle.endsWith('Done'), idle)

  // Claude Code can read queued messages in the running turn.
  await box.fill('busy')
  await box.press('Enter')
  await page.waitForFunction(() => [...document.querySelectorAll('.chat-user-text')].filter((el) => el.textContent === 'busy').length === 2)
  await page.locator('.pane .tab-status.ts-working').waitFor({ timeout: 10_000 })
  await chat.locator('.chat-sent-card').waitFor({ state: 'detached', timeout: 5_000 })
  await box.fill('Change of plan')
  await box.press('Enter')
  const sendNow = chat.locator('.chat-sent-card').getByRole('button', { name: 'Steer', exact: true })
  check('a queued message offers to send it while the agent works', await sendNow.waitFor({ timeout: 5_000 }).then(() => true, () => false))
  check('the composer distinguishes queuing on Enter from adding to the turn with the shortcut',
    /^Queue \(Enter\) · Steer \((Ctrl\+|⌘)Enter\)$/.test(await box.getAttribute('title')))
  // The same copy button as under a reply, which shows it was pressed.
  const copyQueued = chat.locator('.chat-sent-card').getByRole('button', { name: 'Copy message' })
  await copyQueued.click()
  check('a queued message can be copied, and the button shows it was', await chat.locator('.chat-sent-card').getByRole('button', { name: 'Copied' }).waitFor({ timeout: 3_000 }).then(() => true, () => false))
  // A held message can be cancelled: it is not handed over, so it never reaches the agent.
  await box.fill('Cancel me')
  await box.press('Enter')
  const queuedCard = (text) => chat.locator('.chat-sent-card', { hasText: text })
  const cancelCard = queuedCard('Cancel me')
  await cancelCard.waitFor({ timeout: 5_000 })
  await cancelCard.getByRole('button', { name: 'Cancel queued message' }).click()
  check('a queued message can be cancelled', await cancelCard.waitFor({ state: 'detached', timeout: 3_000 }).then(() => true, () => false) && (await chat.locator('.chat-sent-card').count()) === 1)
  const caret = () => box.evaluate((el) => el.selectionStart)
  check('and its text goes back into the box', await soon(async () => (await box.inputValue()) === 'Cancel me' && (await caret()) === 'Cancel me'.length), await box.inputValue())
  // With something typed since: the message goes in front of it, the cursor at the message's end.
  await box.fill('Cancel me too')
  await box.press('Enter')
  await queuedCard('Cancel me too').waitFor({ timeout: 5_000 })
  await box.fill('half typed')
  await queuedCard('Cancel me too').getByRole('button', { name: 'Cancel queued message' }).click()
  check('what was typed since stays, after the message taken back', await soon(async () => (await box.inputValue()) === 'Cancel me too\nhalf typed' && (await caret()) === 'Cancel me too'.length), JSON.stringify(await box.inputValue()))
  // The next frame can come late (a window drawn seldom): all of the message taken back chosen before
  // it, what is typed then takes its place.
  await box.fill('Cancel me late')
  await box.press('Enter')
  await queuedCard('Cancel me late').waitFor({ timeout: 5_000 })
  await box.fill('')
  await page.evaluate(() => {
    window.heldFrames = []
    window.ownFrame = window.requestAnimationFrame
    window.requestAnimationFrame = (frame) => window.heldFrames.push(frame)
  })
  await queuedCard('Cancel me late').getByRole('button', { name: 'Cancel queued message' }).click()
  await soon(async () => (await box.inputValue()) === 'Cancel me late')
  await box.evaluate((el) => { el.focus(); el.select() })
  await page.evaluate(() => {
    window.requestAnimationFrame = window.ownFrame
    for (const frame of window.heldFrames.splice(0)) frame(performance.now())
  })
  await page.keyboard.insertText('Typed over')
  check('chosen before a late frame, the message taken back is typed over', await box.inputValue() === 'Typed over', JSON.stringify(await box.inputValue()))
  // Up takes the last queued message back from the first line only.
  await box.fill('Cancel me by key')
  await box.press('Enter')
  await queuedCard('Cancel me by key').waitFor({ timeout: 5_000 })
  await box.fill('one\ntwo')
  await box.press('ArrowUp')
  check('Up below the first line only moves the cursor', (await box.inputValue()) === 'one\ntwo' && (await queuedCard('Cancel me by key').count()) === 1 && (await caret()) <= 3, JSON.stringify(await box.inputValue()))
  // A long line that wraps: its second row is not the first line either.
  const long = 'word '.repeat(80).trim()
  await box.fill(long)
  await box.press('ArrowUp')
  check('nor does Up on a later row of a wrapped line', (await box.inputValue()) === long && (await queuedCard('Cancel me by key').count()) === 1, JSON.stringify((await box.inputValue()).slice(0, 40)))
  await box.fill('')
  await box.press('ArrowUp')
  check('Up in the box takes the last queued message back, not the previous prompt', await soon(async () => (await box.inputValue()) === 'Cancel me by key' && (await queuedCard('Cancel me by key').count()) === 0 && (await chat.locator('.chat-sent-card').count()) === 1), JSON.stringify(await box.inputValue()))
  await box.fill('')
  // Steer hands the message to the agent, into the running turn: Claude Code takes it
  // in after the step it is on and goes on, so nothing is stopped (an Esc would stop the turn that
  // is to answer it, the agent having taken it in meanwhile).
  await sendNow.click()
  await shot('chat-10-send-now.png')
  const tookIn = (text) => chat.getByText(`Took in mid-turn: ${text}`).waitFor({ timeout: 6_000 }).then(() => true, () => false)
  check('Steer hands the message into the running turn, and the agent takes it in', await tookIn('Change of plan'))
  check('which shows in the conversation, with nothing left waiting above the box', await soon(async () => (await chat.locator('.chat-user-text', { hasText: 'Change of plan' }).count()) === 1 && (await chat.locator('.chat-sent-card').count()) === 0))
  // Ctrl+Enter in an empty box sends the first queued message only; the one after it stays queued.
  await box.fill('Queued first')
  await box.press('Enter')
  await queuedCard('Queued first').waitFor({ timeout: 5_000 })
  await box.fill('Queued second')
  await box.press('Enter')
  await queuedCard('Queued second').waitFor({ timeout: 5_000 })
  await box.press(command('Control+Enter'))
  check('Ctrl+Enter in an empty box sends the first queued message into the running turn', await tookIn('Queued first'))
  check('and the second stays queued', await soon(async () => (await queuedCard('Queued first').count()) === 0 && (await queuedCard('Queued second').count()) === 1) && (await chat.getByText('Took in mid-turn: Queued second').count()) === 0)
  await queuedCard('Queued second').getByRole('button', { name: 'Cancel queued message' }).click()
  await queuedCard('Queued second').waitFor({ state: 'detached', timeout: 3_000 })
  await box.press(command('Control+Enter'))
  await page.waitForTimeout(500)
  check('with nothing queued it does nothing', await soon(async () => (await box.inputValue()) === '' && (await chat.locator('.chat-notice', { hasText: 'Interrupted' }).count()) === 0 && (await chat.locator('.chat-sent-card', { hasText: 'Queued second' }).count()) === 0))
  // Ctrl+Enter does the same with the message in the box: not kept above it, nor stopping the turn.
  await box.fill('One more thing')
  await box.press(command('Control+Enter'))
  check('Ctrl+Enter sends a message into the running turn too', await tookIn('One more thing'))
  // Longer than a stop used to wait for its message to arrive.
  await page.waitForTimeout(2_500)
  const interruptions = () => chat.locator('.chat-notice', { hasText: 'Interrupted' }).count()
  const stillWorking = async () => (await page.locator('.pane .tab-status.ts-working').count()) === 1 && (await chat.getByText(/^Steered in:/).count()) === 0
  check('neither stops the turn: no Esc, no interruption, and it goes on', (await interruptions()) === 0 && (await stillWorking()), String(await interruptions()))
  check('and nothing is kept above the box', (await chat.locator('.chat-sent-card').count()) === 0)
  check('the cancelled messages never reached the agent', (await chat.locator('.chat-user-text', { hasText: 'Cancel me' }).count()) === 0 && (await chat.getByText(/Echo: Cancel me|Took in mid-turn: Cancel me/).count()) === 0)
  await shot('chat-26-sent-now.png')
  writeFileSync(join(claudeConfig, 'busy-done'), '')

  // A compaction asked for: the /compact shows as sent while it goes on (the conversation gets
  // it only once done), and nothing offers to stop it.
  await page.locator('.pane .tab-status.ts-working').waitFor({ state: 'detached', timeout: 15_000 }).catch(() => {})
  await box.fill('/compact ')
  await box.press('Enter')
  const compactAsked = chat.locator('.chat-user-text', { hasText: /^\/compact$/ })
  const cards = chat.locator('.chat-sent-card')
  const compactShown = async () => `${await compactAsked.count()} shown, ${(await cards.allInnerTexts()).join(' | ')}`
  check('a /compact under way shows as sent, not waiting above the box', await soon(async () => (await chat.locator('.chat-working', { hasText: 'Compacting the session' }).count()) === 1 && (await compactAsked.count()) === 1 && (await cards.count()) === 0, 10_000), await compactShown())
  await box.fill('And then this')
  await box.press('Enter')
  const meanwhile = chat.locator('.chat-sent-card', { hasText: 'And then this' })
  check('a message sent meanwhile waits until compaction ends', (await soon(async () => (await meanwhile.count()) === 1)) && (await meanwhile.locator('.chat-sent-now').count()) === 0, await compactShown())
  await box.press(command('Control+Shift+Enter'))
  // Longer than a stop waits for its message to arrive.
  await page.waitForTimeout(2_500)
  check('nor does Ctrl+Shift+Enter stop it', !existsSync(join(claudeConfig, 'compact-escaped')))
  await shot('chat-27-compacting.png')
  writeFileSync(join(claudeConfig, 'compact-done'), '')
  // Handed over while it compacted, the message is taken in as that turn ends.
  check('the message sent meanwhile reaches the agent once it is done', await chat.getByText('Took in: And then this', { exact: true }).waitFor({ timeout: 15_000 }).then(() => true, () => false), (await chat.locator('.chat-list .md').allInnerTexts()).slice(-3).join(' | '))
  check('once done and recorded, the /compact shows once and nothing waits', await soon(async () => (await compactAsked.count()) === 1 && (await chat.locator('.chat-compaction').count()) === 1 && (await cards.count()) === 0), await compactShown())
  // While one begun some other way goes on, a /compact sent here has not begun: it waits.
  await page.locator('.pane .tab-status.ts-working').waitFor({ state: 'detached', timeout: 15_000 }).catch(() => {})
  await box.fill('compact elsewhere')
  await box.press('Enter')
  const compactingRow = chat.locator('.chat-working', { hasText: 'Compacting the session' })
  await compactingRow.waitFor({ timeout: 10_000 }).catch(() => {})
  await box.fill('/compact ')
  await box.press('Enter')
  const compactWaiting = chat.locator('.chat-sent-card', { hasText: '/compact' })
  await soon(async () => (await compactWaiting.count()) === 1)
  // Longer than the chat takes to move one that has begun.
  await page.waitForTimeout(1_000)
  check('a /compact sent while one goes on waits for its turn', (await compactingRow.count()) === 1 && (await compactWaiting.count()) === 1 && (await compactAsked.count()) === 1, await compactShown())
  // The first compaction ends; the /compact the app kept back then goes and compacts again.
  let quiet = 0
  for (let i = 0; i < 60 && quiet < 8; i++) {
    if (await compactingRow.count()) {
      writeFileSync(join(claudeConfig, 'compact-done'), '')
      quiet = 0
    } else if (await page.locator('.pane .tab-status.ts-working').count()) quiet = 0
    else quiet++
    await page.waitForTimeout(250)
  }
  check('and goes once the conversation shows it', await soon(async () => (await cards.count()) === 0), await compactShown())

  // A previous failure must not hold a message queued during the retry, even if Esc is
  // the only indication that the retry ended.
  await box.fill('fail before retry')
  await box.press('Enter')
  await chat.getByText('The request failed.', { exact: true }).waitFor()
  // Esc in the chat stops the agent while it works (its turn goes on until stopped).
  await box.fill('busy')
  await box.press('Enter')
  // Seen as the latest message: the chat leaves the first ones off the page by now, so they are not counted.
  const lastShown = () => page.evaluate(() => [...document.querySelectorAll('.chat-user-text')].at(-1)?.textContent)
  if (!(await soon(async () => (await lastShown()) === 'busy', 30_000))) {
    await shot('chat-27-busy-missing.png')
    const status = await page.locator('.pane .tab.on .tab-status').first().getAttribute('title').catch(() => '')
    throw new Error(`The busy turn did not show: messages ${JSON.stringify(await chat.locator('.chat-user-text').allInnerTexts())}; waiting ${JSON.stringify(await chat.locator('.chat-sent-card').allInnerTexts())}; box ${JSON.stringify(await box.inputValue())}; ${status}`)
  }
  await page.locator('.pane .tab-status.ts-working').waitFor({ timeout: 10_000 })
  await box.fill('after stopping the retry')
  await box.press('Enter')
  const afterRetry = sentCard.filter({ hasText: 'after stopping the retry' })
  await afterRetry.getByRole('button', { name: 'Cancel queued message' }).waitFor()
  check('a new turn does not show the previous failure above its queue',
    !await chat.locator('.composer-note').getByRole('button', { name: 'Resume', exact: true }).isVisible())
  await box.press('Escape')
  const stopped = await page
    .waitForFunction(() => [...document.querySelectorAll('.chat .md')].some((el) => el.textContent.trim() === 'Steered in:'), null, { timeout: 2_500 })
    .then(() => true, () => false)
  check('Esc in the chat stops the agent while it works', stopped)
  check('the user’s own Esc still shows as an interruption', await chat.locator('.chat-notice', { hasText: 'Interrupted' }).waitFor({ timeout: 5_000 }).then(() => true, () => false))
  check('Esc after a failed turn releases the queued message once without a Stop hook',
    await soon(async () => (await chat.getByText('Echo: after stopping the retry', { exact: true }).count()) === 1 && !await afterRetry.count(), 10_000))

  // While it works: at the end of the conversation, how long and what it is doing; in the box,
  // ■ stops it (nothing typed), and nothing sits above the box.
  await page.locator('.pane .tab-status.ts-working').waitFor({ state: 'detached', timeout: 15_000 }).catch(() => {})
  await box.fill('busy')
  await box.press('Enter')
  await page.locator('.pane .tab-status.ts-working').waitFor({ timeout: 10_000 })
  const workingRow = chat.locator('.chat-list .chat-working')
  const workingText = async () => (await workingRow.innerText().catch(() => '')).replace(/\s+/g, ' ').trim()
  const shownShape = () => workingRow.locator('.chat-working-mark').innerText()
  check('a working turn shows its time and what it does at the end of the conversation', await soon(async () => /^\S \d+s · Thinking$/.test(await workingText())), await workingText())
  check('and counts the seconds', await soon(async () => /^\S [2-9]s/.test(await workingText()), 6_000), await workingText())
  // Its mark twinkles: a star that grows and shrinks, a shape at a time. Read with where the
  // row, its mark and the conversation are, each time: nothing of them moves as the shapes (each
  // drawn from whichever font has it) and the seconds change.
  const sample = () =>
    page.evaluate(() => {
      const list = document.querySelector('.pane .chat-list')
      const row = list?.querySelector('.chat-working')
      const mark = row?.querySelector('.chat-working-mark')
      if (!list || !row || !mark) return null
      const r = row.getBoundingClientRect()
      const m = mark.getBoundingClientRect()
      return { shape: mark.textContent, layout: JSON.stringify([list.scrollHeight, list.scrollTop, r.height, r.top, m.width, m.height, m.top]) }
    })
  const shapes = new Set()
  const layouts = new Set()
  for (let i = 0; i < 12; i++) {
    const s = await sample()
    if (!s) break
    shapes.add(s.shape)
    layouts.add(s.layout)
    await page.waitForTimeout(120)
  }
  check('its mark twinkles through the star’s shapes', shapes.size >= 3 && [...shapes].every((c) => c && '·✢✳✶✻✽'.includes(c)), [...shapes].join(''))
  check('nothing moves as it twinkles and counts (the row, its mark, the conversation)', layouts.size === 1, `${shapes.size} shapes, ${layouts.size} layouts: ${[...layouts].join(' ')}`)
  // They move together, for the window to be drawn once for them all: the marks of the sidebar and the tab
  // turn, and the seconds count, as the star takes a shape.
  const moves = await page.evaluate(() => new Promise((done) => {
    const at = { shape: [], turn: [], second: [] }
    const heard = new MutationObserver((records) => {
      for (const r of records) {
        const kind = r.type === 'attributes' ? 'turn' : r.target.parentElement?.closest('.chat-working-mark') ? 'shape' : r.target.parentElement?.closest('.chat-working-time') ? 'second' : null
        if (kind) at[kind].push(performance.now())
      }
    })
    heard.observe(document.querySelector('.pane .chat-list .chat-working'), { characterData: true, subtree: true })
    for (const mark of document.querySelectorAll('.ts-working [style*="rotate"], .ts-working[style*="rotate"], .status [style*="rotate"]')) heard.observe(mark, { attributes: true, attributeFilter: ['style'] })
    setTimeout(() => { heard.disconnect(); done(at) }, 4200)
  }))
  const apart = [...moves.turn, ...moves.second].map((t) => Math.min(...moves.shape.map((s) => Math.abs(s - t))))
  check('the other marks and the seconds move as it does', moves.turn.length >= 6 && moves.second.length >= 3 && apart.filter((ms) => ms > 60).length <= 1, JSON.stringify({ shapes: moves.shape.length, turns: moves.turn.length, seconds: moves.second.length, apart: apart.map(Math.round) }))
  // Less motion asked for: it stays a whole star.
  await page.emulateMedia({ reducedMotion: 'reduce' })
  await page.waitForTimeout(200)
  const still = new Set()
  for (let i = 0; i < 6; i++) {
    still.add(await shownShape())
    await page.waitForTimeout(120)
  }
  check('with less motion asked for, it stays a whole star', [...still].join('') === '✳', [...still].join(''))
  const secondsThen = await workingText()
  check('and the seconds still count', await soon(async () => (await workingText()) !== secondsThen, 3_000), secondsThen)
  await page.emulateMedia({ reducedMotion: 'no-preference' })
  check('nothing about it sits above the box', (await chat.locator('.composer-note.work').count()) === 0)
  const stopButton = chat.getByRole('button', { name: 'Stop', exact: true })
  check('■ in the box stops the turn while nothing is typed', (await stopButton.innerText()) === '■')
  await shot('chat-27-working.png')
  await box.fill('later')
  check('typing turns it back into send (the message is queued)', await soon(async () => (await stopButton.count()) === 0 && (await chat.getByRole('button', { name: 'Send', exact: true }).count()) === 1))
  await box.fill('')
  await stopButton.click()
  check('■ stops it', await chat.locator('.chat-notice', { hasText: 'Interrupted' }).nth(1).waitFor({ timeout: 5_000 }).then(() => true, () => false))
  check('and the working row goes', await soon(async () => (await workingRow.count()) === 0, 10_000))
  const tabMark = page.locator('.pane .tab.on .tab-status')
  check('a turn the person stopped reads Idle: its tab has no mark, not the one of Done', await soon(async () => (await tabMark.count()) === 0, 10_000))

  // On a wide window every row of the conversation (the notes between its messages included) and the
  // input box stand in one column: their left edges are the same, scrollbar or none.
  const sizeBefore = await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].getContentSize())
  await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].setContentSize(2100, 900))
  const edges = () =>
    chat.evaluate((root) => {
      const left = (el) => Math.round(el.getBoundingClientRect().left)
      const rows = [...root.querySelectorAll('.chat-list > *')].filter((el) => el.getBoundingClientRect().height > 0 && !el.matches('.chat-history-space, .chat-latest-dock, .chat-earlier-dock'))
      return { rows: rows.map((el) => `${el.className}:${left(el)}`), composer: left(root.querySelector('.composer-box')), notes: root.querySelectorAll('.chat-list > .chat-notice').length }
    })
  check('on a wide window, the notes, the rows and the input box start at one edge', await soon(async () => {
    const e = await edges()
    const column = e.composer
    return e.notes > 0 && e.rows.length > 2 && e.rows.every((r) => Math.abs(Number(r.split(':').pop()) - column) <= 1)
  }, 5_000), JSON.stringify(await edges()))
  await shot('chat-wide-column.png')
  // The Chat width setting widens that column, rows and input box together.
  const chooseWidth = async (name) => {
    await page.getByRole('button', { name: 'Settings', exact: true }).click()
    await page.locator('.modal.settings').locator('.settings-nav').getByRole('button', { name: 'Appearance', exact: true }).click()
    await page.getByRole('radiogroup', { name: 'Chat width' }).getByRole('radio', { name, exact: true }).click()
    await page.keyboard.press('Escape')
  }
  const boxWidth = () => chat.locator('.composer-box').evaluate((el) => Math.round(el.getBoundingClientRect().width))
  const oneColumn = async (wanted) => soon(async () => {
    const e = await edges()
    return wanted(await boxWidth()) && e.rows.length > 2 && e.rows.every((r) => Math.abs(Number(r.split(':').pop()) - e.composer) <= 1)
  }, 5_000)
  check('the column is 760px wide by default', await oneColumn((w) => w === 760), String(await boxWidth()))
  await chooseWidth('Wide')
  check('Wide widens the rows and the input box together', await oneColumn((w) => w === 960), `${await boxWidth()} ${JSON.stringify(await edges())}`)
  await chooseWidth('Full')
  check('Full gives them the whole pane', await oneColumn((w) => w > 960), `${await boxWidth()} ${JSON.stringify(await edges())}`)
  await shot('chat-full-width.png')
  await chooseWidth('Standard')
  // In a narrow pane too.
  await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].setContentSize(720, 900))
  check('and in a narrow window', await soon(async () => {
    const e = await edges()
    return e.rows.length > 2 && e.rows.every((r) => Math.abs(Number(r.split(':').pop()) - e.composer) <= 1)
  }, 5_000), JSON.stringify(await edges()))
  await app.evaluate(({ BrowserWindow }, size) => BrowserWindow.getAllWindows()[0].setContentSize(size[0], size[1]), sizeBefore)

  // A draft stays with its session when the view changes.
  await box.fill('a half-written thought')
  await showAs('Terminal')
  await showAs('Chat')
  check('an unsent draft stays when the view changes', (await chat.getByRole('textbox').inputValue()) === 'a half-written thought')
  // A reply kept with the draft is read from storage each time the box is shown: a tab moved to
  // another window and back finds what was chosen or taken off there.
  const replyLine = chat.getByRole('group', { name: 'Replying to your message' })
  const keptElsewhere = async (excerpt) => {
    await showAs('Terminal')
    await page.evaluate(([id, words]) => localStorage.setItem('oyakata.chatDraftReplies', JSON.stringify(words ? { [id]: words } : {})), [saved().sessions[0].id, excerpt])
    await showAs('Chat')
  }
  await keptElsewhere('chosen elsewhere')
  check('a reply chosen in another window is there', await soon(async () => (await replyLine.innerText()).includes('chosen elsewhere')))
  await keptElsewhere('')
  check('and one taken off there is gone', await soon(async () => (await chat.getByRole('textbox').count()) === 1 && (await replyLine.count()) === 0))

  // Text selected in a reply can be added to the message box as a quote, after the draft.
  const addToChat = chat.locator('.quote-selection')
  // Selects the whole of the last element that matches, as a drag with the mouse would; returns its text.
  const selectLast = (selector) =>
    page.evaluate((selector) => {
      const all = document.querySelectorAll(selector)
      const el = all[all.length - 1]
      if (!el) return null
      const range = document.createRange()
      range.selectNodeContents(el)
      const selection = window.getSelection()
      selection.removeAllRanges()
      selection.addRange(range)
      document.dispatchEvent(new MouseEvent('mouseup'))
      return el.textContent
    }, selector)
  // The conversation is read again after the view changed back: its latest message shows.
  if (!(await soon(async () => (await lastShown()) === 'busy', 15_000))) throw new Error('The conversation did not show again after the view changed back')
  const ownText = await selectLast('.chat-list .chat-user-text')
  await page.waitForTimeout(300)
  check('selecting the user’s own message offers no quote', ownText !== null && (await addToChat.count()) === 0)
  const replyText = await selectLast('.chat-list .md[data-quotable] p')
  check('selecting text in a reply offers Add to chat', replyText !== null && (await addToChat.waitFor({ timeout: 3_000 }).then(() => true, () => false)))
  await shot('chat-20-quote.png')
  await addToChat.click()
  const quoted = await chat.getByRole('textbox').inputValue()
  check('Add to chat puts the text in the box as a quote, after the draft', quoted === `a half-written thought\n\n> ${replyText}\n\n`, JSON.stringify(quoted))
  const cursorAtEnd = await page
    .waitForFunction(() => document.activeElement?.tagName === 'TEXTAREA' && document.activeElement.selectionStart === document.activeElement.value.length, null, { timeout: 3_000 })
    .then(() => true, () => false)
  check('without sending, and with the cursor at the end of the box', cursorAtEnd)
  check('and the offer goes', await addToChat.waitFor({ state: 'detached', timeout: 3_000 }).then(() => true, () => false))
  await chat.getByRole('textbox').fill('')

  // A triple click, whose range ends at the start of the next block, still offers the paragraph.
  const lastReply = chat.locator('.chat-list .md[data-quotable] p').last()
  await lastReply.click({ clickCount: 3 })
  check('a triple click on a reply offers Add to chat', await addToChat.waitFor({ timeout: 3_000 }).then(() => true, () => false))
  await addToChat.click()
  const tripled = await chat.getByRole('textbox').inputValue()
  check('and quotes that paragraph only', tripled === `> ${await lastReply.innerText()}\n\n`, JSON.stringify(tripled))
  await chat.getByRole('textbox').fill('')
  // A selection across a code block leaves out its language label.
  await scrollUpUntilDrawn('.md[data-quotable] .code-lang')
  const codeReply = chat.locator('.chat-list .md[data-quotable]', { has: page.locator('.code-lang') }).first()
  await codeReply.scrollIntoViewIfNeeded()
  await page.evaluate(() => {
    const reply = [...document.querySelectorAll('.chat-list .md[data-quotable]')].find((el) => el.querySelector('.code-lang'))
    const range = document.createRange()
    range.selectNodeContents(reply)
    window.getSelection().removeAllRanges()
    window.getSelection().addRange(range)
    document.dispatchEvent(new MouseEvent('mouseup'))
  })
  await addToChat.waitFor({ timeout: 3_000 })
  await addToChat.click()
  const codeQuote = await chat.getByRole('textbox').inputValue()
  check('a quote across a code block has the code but not its language label', codeQuote.includes('> const a = 1') && !/^> ts$/m.test(codeQuote), JSON.stringify(codeQuote))
  await chat.getByRole('textbox').fill('')
  // Across two replies, or on a tool call, nothing is offered.
  const selectBetween = (from, to) =>
    page.evaluate(
      ([from, to]) => {
        const first = document.querySelector(from)
        const all = document.querySelectorAll(to)
        const last = all[all.length - 1]
        if (!first || !last) return false
        const range = document.createRange()
        range.setStart(first, 0)
        range.setEnd(last, last.childNodes.length)
        window.getSelection().removeAllRanges()
        window.getSelection().addRange(range)
        document.dispatchEvent(new MouseEvent('mouseup'))
        return true
      },
      [from, to],
    )
  const across = await selectBetween('.chat-list .md[data-quotable]', '.chat-list .md[data-quotable]')
  await page.waitForTimeout(300)
  check('a selection across two replies offers no quote', across && (await addToChat.count()) === 0)
  const onTool = await selectBetween('.chat-list .chat-tool summary', '.chat-list .chat-tool summary')
  await page.waitForTimeout(300)
  check('a selection on a tool call offers no quote', onTool && (await addToChat.count()) === 0)
  // Scrolled out of view, the offer goes.
  await lastReply.scrollIntoViewIfNeeded()
  await lastReply.click({ clickCount: 3 })
  await addToChat.waitFor({ timeout: 3_000 })
  // Measured in the same task as the scroll, before any event of it is heard: the offer is part of
  // what scrolls, not moved after it.
  const moved = await chat.locator('.chat-list').evaluate((el) => {
    const offer = () => el.closest('.chat').querySelector('.quote-offer').getBoundingClientRect().top
    const text = () => window.getSelection().getRangeAt(0).getBoundingClientRect().top
    const from = { gap: offer() - text(), text: text() }
    el.scrollTop -= 10
    const to = { gap: offer() - text(), text: text() }
    el.scrollTop += 10
    return { scrolled: to.text - from.text, drift: to.gap - from.gap }
  })
  check('the offer moves with its selection as the conversation scrolls', Math.abs(moved.scrolled) > 5 && Math.abs(moved.drift) < 1, JSON.stringify(moved))
  const heights = await chat.locator('.chat-list').evaluate((el) => {
    const offered = el.scrollHeight
    const offer = el.closest('.chat').querySelector('.quote-offer')
    offer.style.display = 'none'
    const without = el.scrollHeight
    offer.style.display = ''
    return { offered, without }
  })
  check('and adds nothing to the height of the conversation', heights.offered === heights.without, JSON.stringify(heights))
  await chat.locator('.chat-list').evaluate((el) => {
    el.scrollTop = 0
  })
  check('the offer goes when its selection is scrolled out of view', await addToChat.waitFor({ state: 'detached', timeout: 3_000 }).then(() => true, () => false))
  await page.evaluate(() => window.getSelection().removeAllRanges())

  // A command the agent runs itself shows as sent. What a reporting command prints is shown;
  // what others print only says they took effect, and is left out. By the keyboard alone: the
  // pointer left on a reply could be where the list of commands opens above the box, and choose from it.
  await page.mouse.move(0, 0)
  await box.fill('/rename docs review')
  await box.press('Enter')
  await chat.locator('.chat-user-text', { hasText: /^\/rename docs review$/ }).waitFor({ timeout: 10_000 })
  check('a command shows once as sent, and no card waits for it', await chat.locator('.chat-sent-card').waitFor({ state: 'detached', timeout: 5_000 }).then(() => true, () => false))
  await box.fill('/recap')
  await box.press('Enter')
  const recap = chat.locator('.chat-command-output', { hasText: 'So far: the roadmap was summarized.' })
  check('a reporting command’s result is shown in the conversation', await recap.waitFor({ timeout: 10_000 }).then(() => true, () => false))
  check('what /rename printed is not', (await chat.locator('.chat-command-output', { hasText: 'Session renamed' }).count()) === 0)
  await shot('chat-21-command-output.png')

  // With a terminal behind the chat, the breakdown comes from the agent's own /context.
  const contextChip = page.locator('.pane .context-chip')
  check('the context chip shows under the chat', await contextChip.waitFor({ timeout: 10_000 }).then(() => true, () => false))
  await contextChip.click()
  const contextMenu = page.locator('.options-menu')
  const contextWords = await contextMenu.innerText()
  // The agent says 60%, of the 80k it compacts within, not of the 200k it can hold.
  check('the ring and the count in its menu are of the size the agent compacts within', (await contextChip.innerText()).trim() === '60%' && contextWords.includes('48k of about 80k tokens of context used'), contextWords)
  const breakdown = contextMenu.locator('.menu-item', { hasText: 'See what fills it' })
  check('it offers the breakdown, saying what that takes', (await breakdown.innerText()).includes('takes up some of the context') && (await breakdown.getAttribute('aria-disabled')) === null)
  await shot('chat-22-context-menu.png')
  await breakdown.click()
  const report = chat.locator('.chat-command-output.report')
  check('what /context reports is shown in the chat, with its table', await report.locator('table').waitFor({ timeout: 10_000 }).then(() => true, () => false))
  check('in place of what it printed for a terminal', (await chat.locator('.chat-command-output:not(.report)', { hasText: '12k/200k tokens' }).count()) === 0)
  check('the rest of a long report waits behind Show more', (await report.locator('table').count()) === 1 && !(await report.innerText()).includes('skill-0'))
  await report.getByRole('button', { name: 'Show more' }).click()
  check('which shows it, and puts it away again', (await report.locator('table').count()) === 2 && (await report.innerText()).includes('skill-29'))
  await report.getByRole('button', { name: 'Show less' }).click()
  check('as before', (await report.locator('table').count()) === 1)
  check('and the chat is still shown, not the terminal', (await chat.isVisible()) && (await page.locator('.pane .pane-body.hidden').count()) === 1)
  await shot('chat-22-context.png')

  // A command that opens a menu of the agent's own, not one the app knows: the chat sees the
  // menu waiting on the terminal's screen, says so, and sends nothing until it is answered.
  await box.fill('/pick-color')
  await box.press('Enter')
  const waitingNote = chat.locator('.composer-note', { hasText: 'Waiting for a choice in the terminal' })
  check('a menu waiting in the terminal is shown in the chat', await waitingNote.waitFor({ timeout: 5_000 }).then(() => true, () => false))
  await box.fill('Is this taken in?')
  await box.press('Enter')
  await page.waitForTimeout(300)
  check('a message is not sent while it waits, and stays in the box', (await box.inputValue()) === 'Is this taken in?' && (await chat.getByRole('button', { name: 'Send', exact: true }).isDisabled()))
  await shot('chat-24-terminal-menu.png')
  await waitingNote.getByRole('button', { name: 'Show terminal' }).click()
  check('Show terminal shows the terminal', await soon(async () => (await page.locator('.chat').count()) === 0))
  await page.locator('.pane .xterm').click()
  await page.keyboard.press('Escape')
  await page.waitForFunction(() => document.querySelector('.pane .xterm-rows')?.textContent.includes('menu closed'), null, { timeout: 15_000 })
  await showAs('Chat')
  check('once it is answered, the note goes', await chat.locator('.composer-note', { hasText: 'Waiting for a choice in the terminal' }).waitFor({ state: 'detached', timeout: 5_000 }).then(() => true, () => false))
  await chat.getByRole('textbox').press('Enter')
  check('and the held message can be sent', await chat.getByText('Echo: Is this taken in?').waitFor({ timeout: 10_000 }).then(() => true, () => false))
  // When the screen is misread, Send anyway sends all the same.
  await box.fill('/pick-color')
  await box.press('Enter')
  await waitingNote.waitFor({ timeout: 5_000 })
  await box.fill('Sent anyway')
  await waitingNote.getByRole('button', { name: 'Send anyway' }).click()
  check('Send anyway sends the message although a menu seems to wait', await soon(async () => (await box.inputValue()) === ''))
  await showAs('Terminal')
  await page.locator('.pane .xterm').click()
  await page.keyboard.press('Escape')
  await page.waitForFunction(() => (document.querySelector('.pane .xterm-rows')?.textContent.match(/menu closed/g) ?? []).length >= 2, null, { timeout: 15_000 })
  await showAs('Chat')

  // /login, typed in all the same, opens the terminal for its screen; that screen has no list to
  // pick from, and still takes nothing from the box.
  await box.fill('/login')
  await box.press('Enter')
  check('/login shows the terminal, where its screen is', await soon(async () => (await page.locator('.chat').count()) === 0))
  await page.waitForFunction(() => document.querySelector('.pane .xterm-rows')?.textContent.includes('Press Enter to continue'), null, { timeout: 15_000 })
  await showAs('Chat')
  await waitingNote.waitFor({ timeout: 5_000 }).catch(() => {})
  await box.fill('Please')
  await box.press('Enter')
  await page.waitForTimeout(300)
  check('a message is not sent into a screen waiting for Enter', (await box.inputValue()) === 'Please' && (await waitingNote.isVisible()))
  await showAs('Terminal')
  await page.locator('.pane .xterm').click()
  await page.keyboard.press('Enter')
  await page.waitForFunction(() => document.querySelector('.pane .xterm-rows')?.textContent.includes('signed in'), null, { timeout: 15_000 })
  await showAs('Chat')
  await waitingNote.waitFor({ state: 'detached', timeout: 5_000 }).catch(() => {})
  await box.press('Enter')
  check('and goes once the screen has passed', await chat.getByText('Echo: Please').waitFor({ timeout: 10_000 }).then(() => true, () => false))

  // A command is entered once: a second Enter would choose from the screen it opened.
  await page.clock.install()
  await app.evaluate(({ ipcMain }) => {
    let enters = null
    const countEnter = (_event, id, data) => {
      if (id !== 's_claude') return
      if (enters === null && data.includes('/accounts')) enters = 0
      if (enters !== null && data === '\r') enters++
    }
    ipcMain.on('pty:write', countEnter)
    globalThis.finishAccountEnterCheck = () => {
      ipcMain.removeListener('pty:write', countEnter)
      return enters
    }
  })
  const passes = () => page.evaluate(() => (document.querySelector('.pane .xterm-rows')?.textContent.match(/signed in/g) ?? []).length)
  await box.fill('/accounts')
  await box.press('Enter')
  await showAs('Terminal')
  await page.waitForFunction(() => document.querySelector('.pane .xterm-rows')?.textContent.includes('Choose an account'), null, { timeout: 15_000 })
  const passedBefore = await passes()
  // Run past the retry ticks and drain writes to main before reading the count.
  await page.clock.runFor(7_000)
  await page.evaluate(() => window.oyakata.claudeNames())
  const enters = await app.evaluate(() => globalThis.finishAccountEnterCheck())
  const passed = await passes()
  check('a command is not entered again', passed === passedBefore && enters === 1, `${passedBefore} → ${passed}, ${enters} Enter`)
  await page.locator('.pane .xterm').click()
  await page.keyboard.press('Enter')
  await showAs('Chat')

  // A sign-in that no longer works is said above the session, with the agent's own sign-in a
  // press away: nothing opens by itself.
  const signInBar = page.locator('.pane .sign-in-bar')
  await box.fill('Try with an old sign-in')
  await box.press('Enter')
  check('a turn that failed on the sign-in says so, with a button', await signInBar.getByRole('button', { name: 'Sign in' }).waitFor({ timeout: 10_000 }).then(() => true, () => false))
  check('and nothing opens by itself', (await page.locator('.chat').count()) === 1)
  await shot('chat-28-sign-in.png')
  await signInBar.getByRole('button', { name: 'Sign in' }).click()
  check('pressed, it shows the terminal', await soon(async () => (await page.locator('.chat').count()) === 0))
  check('and runs /login there, then says signed in', await signInBar.getByRole('button', { name: 'Continue' }).waitFor({ timeout: 15_000 }).then(() => true, () => false), await signInBar.innerText().catch(() => 'no bar'))
  await page.locator('.pane .xterm').click()
  await page.keyboard.press('Enter')
  await showAs('Chat')
  await signInBar.getByRole('button', { name: 'Continue' }).click()
  check('Continue asks the agent to go on, and the bar goes', (await chat.getByText('Echo: Please continue from where you left off.').waitFor({ timeout: 10_000 }).then(() => true, () => false)) && (await signInBar.count()) === 0)

  const unreached = page.locator('.pane .sign-in-bar.unreached')
  await box.fill('Lose the connection')
  await box.press('Enter')
  check('a turn that got no reply says so, with a button to go on', await unreached.getByRole('button', { name: 'Continue' }).waitFor({ timeout: 10_000 }).then(() => true, () => false), await chat.innerText().catch(() => 'no chat'))
  await unreached.getByRole('button', { name: 'Continue' }).click()
  check('pressed, it asks the agent to go on, and the bar goes', (await chat.getByText('Echo: Please continue from where you left off.').nth(1).waitFor({ timeout: 10_000 }).then(() => true, () => false)) && (await unreached.count()) === 0)

  // A message that never shows in the conversation is not dropped without a word.
  await box.fill('This one is lost')
  await box.press('Enter')
  const lostCard = chat.locator('.chat-sent-card', { hasText: 'This one is lost' })
  await lostCard.getByText('Sending…', { exact: true }).waitFor({ timeout: 10_000 })
  if (!(await soon(() => existsSync(join(claudeConfig, 'unrecorded-input'))))) {
    throw new Error('The stand-in did not receive the unrecorded input')
  }
  // Let the real renderer expire the sent card without waiting for its full settle delay.
  await page.clock.fastForward(8_100)
  const lost = lostCard.and(chat.locator('.chat-sent-card.lost'))
  check('a message that never arrives is said to be not delivered', await lost.waitFor({ timeout: 20_000 }).then(() => true, () => false))
  await shot('chat-27-not-delivered.png')
  await showAs('Terminal')
  await showAs('Chat')
  check('it stays across switching views', await soon(async () => (await lost.count()) === 1))
  await box.fill('Typed since')
  await lost.getByRole('button', { name: 'Put back in the box' }).click()
  check('and goes back into the box, after what was typed since', (await box.inputValue()) === 'Typed since\nThis one is lost' && (await lost.count()) === 0, await box.inputValue())
  await box.fill('')
  // The one Send anyway put into the menu above never arrived either; it can be closed.
  const swallowed = chat.locator('.chat-sent-card.lost', { hasText: 'Sent anyway' })
  check('as is the one a menu took in', (await swallowed.count()) === 1)
  await swallowed.getByRole('button', { name: 'Close' }).click()
  check('which can be closed', (await chat.locator('.chat-sent-card').count()) === 0)

  // Pasted text shows as a card marked Pasted, never with its tags; a task's notification is not the user's.
  await box.fill('Why does this paste fail?')
  await box.press('Enter')
  await chat.getByText('It fails at one.').waitFor({ timeout: 10_000 })
  const conversation = await chat.locator('.chat-list').innerText()
  check('no tag meant for the agent shows in the conversation', !/pasted_content|task-notification/.test(conversation), conversation.slice(-300))
  const pastedCard = chat.locator('.chat-pasted')
  check('pasted text is a card marked Pasted, apart from the typed words', (await pastedCard.locator('.chat-pasted-tag').innerText()).toLowerCase() === 'pasted' && (await chat.locator('.chat-user-text', { hasText: /^Why does this paste fail\?$/ }).count()) === 1)
  check('it shows its first lines until opened', (await pastedCard.locator('.chat-pasted-text').evaluate((el) => el.scrollHeight > el.clientHeight)) === true)
  await pastedCard.locator('.chat-pasted-head').click()
  check('and opens in full from its head', (await pastedCard.locator('.chat-pasted-head').getAttribute('aria-expanded')) === 'true' && (await pastedCard.locator('.chat-pasted-text').evaluate((el) => el.scrollHeight <= el.clientHeight + 1)))
  check('the pasted text itself is not a button, so it can be selected', (await pastedCard.locator('button .chat-pasted-text').count()) === 0)
  check('a background task’s report shows as a one-line notice', (await chat.locator('.chat-notice', { hasText: 'A background task reported back' }).count()) === 1)
  await shot('chat-22-pasted.png')

  // File paths in a reply open with a click once they are found on disk; others stay words.
  // A hidden test run opens nothing on the computer: it notes what it would have opened.
  await app.evaluate(() => {
    globalThis.oyakataTestOpened = undefined
  })
  await box.fill('Check docs/requirements.md, `packages/core/src/chat.ts:12` and docs/no-such-file.md')
  await box.press('Enter')
  const pathsReply = chat.locator('.md', { hasText: 'Echo: Check' }).last()
  await pathsReply.waitFor({ timeout: 10_000 })
  const linked = await page
    .waitForFunction(() => [...document.querySelectorAll('.chat-list .md')].pop()?.querySelectorAll('.file-link').length === 2, null, { timeout: 5_000 })
    .then(() => true, () => false)
  const linkTexts = await pathsReply.locator('.file-link').allInnerTexts()
  check('paths in a reply that are on disk can be clicked, in words and in code', linked && linkTexts.join(' | ') === 'docs/requirements.md | packages/core/src/chat.ts:12', linkTexts.join(' | '))
  check('a path that is not there stays words', (await pathsReply.innerText()).includes('docs/no-such-file.md'))
  await shot('chat-25-file-paths.png')
  await pathsReply.locator('.file-link').nth(1).click()
  const editor = page.locator('.pane .file-editor .monaco-editor')
  // It opens beside the chat, which stays in view.
  const chatTsTab = page.locator('.pane .tab.file-tab', { hasText: 'chat.ts' })
  check('a click opens the file from the session’s folder in the editor', await soon(async () =>
    (await chatTsTab.count()) === 1 && (await chatTsTab.getAttribute('class')).includes(' on') && (await editor.isVisible()) && (await chat.isVisible())))
  await shot('chat-25a-file-editor.png')
  await chatTsTab.locator('.tab-x').dispatchEvent('click')
  await pathsReply.waitFor()

  // Hold a file check until another workbench is on screen.
  await app.evaluate(({ ipcMain }, checkedPath) => {
    ipcMain.removeHandler('file:chat-editor-path')
    ipcMain.handle('file:chat-editor-path', (_event, path) => {
      if (!String(path).startsWith('packages/core/src/chat.ts')) return null
      return new Promise((resolve) => {
        globalThis.oyakataTestChatFileChecked = () => resolve(checkedPath)
      })
    })
  }, join(repo, 'packages/core/src/chat.ts'))
  await page.evaluate(() => {
    window.addEventListener('oyakata:open-chat-editor-file', () => {
      requestAnimationFrame(() => requestAnimationFrame(() => {
        document.body.dataset.chatFileChecked = 'yes'
      }))
    }, { once: true })
  })
  await pathsReply.locator('.file-link').nth(1).click()
  check('the file check is pending', await soon(() => app.evaluate(() => Boolean(globalThis.oyakataTestChatFileChecked))))
  const otherWorkbench = page.locator('.workbench', { has: page.getByText('Other', { exact: true }) })
  await otherWorkbench.click()
  check('another workbench is shown before the check finishes', await otherWorkbench.getAttribute('aria-current') === 'true')
  await app.evaluate(() => globalThis.oyakataTestChatFileChecked?.())
  const checkFinished = await page.waitForFunction(() => document.body.dataset.chatFileChecked === 'yes', null, { timeout: 5000 }).then(() => true, () => false)
  check('a delayed file check does not open the file in another workbench', checkFinished && await page.locator('.pane .file-tab').count() === 0)
  await page.locator('.workbench', { has: page.getByText('Main', { exact: true }) }).click()
  await pathsReply.waitFor()

  // Right-click: the same menu as a path in a terminal.
  const pathMenu = page.locator('.link-menu')
  const linkLabel = await pathsReply.locator('.file-link').nth(1).innerText()
  const fileEditors = await page.evaluate(() => window.oyakata.editors())
  await pathsReply.locator('.file-link').nth(1).click({ button: 'right' })
  await pathMenu.waitFor({ timeout: 4000 }).catch(() => {})
  await pathMenu.getByText('Open in VS Code', { exact: true }).waitFor({ timeout: 4000 })
  const pathItems = await pathMenu.locator('.mi-label').allInnerTexts()
  const revealFile = process.platform === 'win32' ? 'Reveal in File Explorer' : process.platform === 'darwin' ? 'Reveal in Finder' : 'Open containing folder'
  const editorActions = fileEditors.map((editor) => `Open in ${editor.label}`)
  const expectedPathItems = ['Open file', ...editorActions, revealFile, 'Attach to chat', 'Copy', 'Copy path', 'Copy relative path', 'Copy file name']
  check('right-click on a path offers each available editor with the other file actions', pathItems.join(',') === expectedPathItems.join(','), pathItems.join(','))
  await shot('chat-25b-path-menu.png')
  const revealed = await openedBy(() => pathMenu.getByText(revealFile, { exact: true }).click())
  check('Reveal shows it there', revealed?.how === 'shown in its folder' && /chat\.ts$/.test(revealed.path), JSON.stringify(revealed))
  for (const editor of fileEditors) {
    await pathsReply.locator('.file-link').nth(1).click({ button: 'right' })
    await pathMenu.getByText(`Open in ${editor.label}`, { exact: true }).click()
    check(`Open in ${editor.label} opens it there`, await soon(async () => {
      const edited = await app.evaluate(() => globalThis.oyakataTestOpened)
      return edited?.how === `opened in ${editor.label} at 12:1` && /chat\.ts$/.test(edited.path)
    }))
  }
  await pathsReply.locator('.file-link').nth(1).click({ button: 'right' })
  await pathMenu.locator('.menu-item', { hasText: 'Copy path' }).click()
  const copiedPath = await app.evaluate(() => globalThis.oyakataTestClipboard)
  // The path the reply names, from the session's folder, without its line number.
  const named = linkLabel.replace(/:\d+$/, '')
  check('Copy path copies its full path (without the line number)', copiedPath === join(repo, named), `${linkLabel} → ${copiedPath}`)
  await pathsReply.locator('.file-link').nth(1).click({ button: 'right' })
  await pathMenu.locator('.menu-item', { hasText: 'Copy relative path' }).click()
  const copiedRelative = await app.evaluate(() => globalThis.oyakataTestClipboard)
  check('Copy relative path copies it from the session’s folder', copiedRelative === join(named), `${linkLabel} → ${copiedRelative}`)
  await pathsReply.locator('.file-link').nth(1).click({ button: 'right' })
  await pathMenu.getByText('Copy file name', { exact: true }).click()
  const copiedName = await app.evaluate(() => globalThis.oyakataTestClipboard)
  check('Copy file name copies the name and extension without the folder or line number', copiedName === 'chat.ts', `${linkLabel} → ${copiedName}`)
  // Attach to chat: the file in this chat's message box, as if dropped on it.
  await pathsReply.locator('.file-link').nth(1).click({ button: 'right' })
  await pathMenu.locator('.menu-item', { hasText: 'Attach to chat' }).click()
  const attachedName = named.split('/').pop()
  check('Attach to chat puts the file in the message box', await chat.locator('.attachment-name', { hasText: attachedName }).waitFor({ timeout: 4000 }).then(() => true, () => false))
  const sideDraft = '/btw explain the file'
  await box.fill(sideDraft)
  await box.press('Enter')
  check('a Claude side question with an attachment stays in the composer',
    await chat.getByRole('alert').getByText('Side chats take text only. Remove attachments, then send it again.').waitFor({ timeout: 4000 }).then(() => true, () => false) &&
    await box.inputValue() === sideDraft && (await chat.locator('.attachment-name', { hasText: attachedName }).count()) === 1)
  await box.fill('')
  await chat.getByRole('button', { name: `Remove ${attachedName}` }).click()
  await scrollUpUntilDrawn('.code-block', 'docs/requirements.md')
  check('a path inside a code block is left as code', (await chat.locator('.chat-list .code-block .file-link').count()) === 0 && (await chat.locator('.chat-list .code-block', { hasText: 'docs/requirements.md' }).count()) === 1)
  // Links the agent writes: to a text file outside the folder by its drive path (read in a tab),
  // a program (only shown in its folder), a web page (a web link still), and another computer's share (never looked at).
  const notes = join(userData, 'notes.md').replace(/\\/g, '/')
  const toolFile = join(userData, 'tool.cmd')
  writeFileSync(notes, '# Notes\n')
  // Not text, so that it is none to read in a tab.
  writeFileSync(toolFile, 'echo hi\r\n\0')
  // A loopback URL on a browser-blocked port lets the check open the tab without contacting a site.
  const previewUrl = 'http://127.0.0.1:1/guide.md'
  await box.fill(`Links: [the notes](${notes}), ${toolFile}, [the site](https://example.com/a.md), [the guide](${previewUrl}) and [a share](//host/share/a.md)`)
  await box.press('Enter')
  const linksReply = chat.locator('.md', { hasText: 'Echo: Links' }).last()
  await linksReply.waitFor({ timeout: 10_000 })
  await page.waitForFunction(() => [...document.querySelectorAll('.chat-list .md')].pop()?.querySelectorAll('.file-link').length === 2, null, { timeout: 5_000 }).catch(() => {})
  const fileLinks = await linksReply.locator('.file-link').allInnerTexts()
  check('a link to a file by its drive path, and a program’s path, can be clicked', fileLinks.length === 2 && fileLinks[0] === 'the notes', fileLinks.join(' | '))
  check('a web link stays a web link', (await linksReply.locator('a[href="https://example.com/a.md"]').count()) === 1)
  check('another computer’s share is not offered', (await linksReply.locator('.file-link', { hasText: 'a share' }).count()) === 0)
  await linksReply.locator('.file-link').first().click()
  const notesTab = page.locator('.pane .tab.file-tab', { hasText: 'notes.md' })
  check('the notes open in a tab, to read only', await page.locator('.pane-head').getByText('Read-only', { exact: true }).waitFor({ timeout: 10_000 }).then(() => true, () => false))
  await notesTab.locator('.tab-x').click()
  await linksReply.waitFor({ timeout: 10_000 })
  const openedTool = await openedBy(() => linksReply.locator('.file-link').nth(1).click())
  check('a program is only shown in its folder', openedTool?.how === 'shown in its folder' && /tool\.cmd$/.test(openedTool.path), JSON.stringify(openedTool))

  const guide = linksReply.getByRole('link', { name: 'the guide', exact: true })
  await guide.click({ button: 'right' })
  await pathMenu.waitFor({ timeout: 4000 })
  const webActions = await pathMenu.locator('.mi-label').allInnerTexts()
  check('a web link offers the system browser, the built-in browser, and Copy link', webActions.join(',') === 'Open link,Open in Oyakata,Copy link', webActions.join(','))
  await shot('chat-25c-web-link-menu.png')
  await pathMenu.getByText('Copy link', { exact: true }).click()
  check('Copy link copies the chat link address', await soon(async () => await app.evaluate(() => globalThis.oyakataTestClipboard) === previewUrl))
  await guide.click({ button: 'right' })
  await pathMenu.getByText('Open in Oyakata', { exact: true }).click()
  const browserPane = page.locator('.pane').filter({ has: page.locator('.web-tab.on') })
  await browserPane.waitFor({ timeout: 5000 })
  const address = browserPane.getByRole('combobox', { name: 'Address' })
  check('the built-in browser opens the exact address from the chat', await soon(async () => await address.inputValue() === previewUrl))
  check('the chat stays open beside the browser', await chat.isVisible())
  await shot('chat-25d-web-link-beside.png')
  await page.evaluate(() => {
    const t0 = performance.now()
    const name = (e) => e ? e.tagName + '.' + String(e.className).slice(0, 30) : 'none'
    const say = (what) => console.log('SENDTRIAL t=' + Math.round(performance.now() - t0) + ' ' + what + ' active=' + name(document.activeElement))
    for (const what of ['click', 'mousedown', 'input', 'focusin', 'focusout', 'blur']) window.addEventListener(what, (e) => say(what + ' ' + name(e.target)), true)
    const focus = HTMLElement.prototype.focus
    HTMLElement.prototype.focus = function (...args) {
      if (this.tagName === 'TEXTAREA') say('focus() by ' + String(new Error().stack).split('\n').slice(2, 4).join(' | ').replace(/oyakata-app:[^ )]*\//g, ''))
      return focus.apply(this, args)
    }
    new MutationObserver((list) => { for (const m of list) say('data-lent=' + m.target.dataset.lent) }).observe(document.body, { subtree: true, attributes: true, attributeFilter: ['data-lent'] })
  })
  await browserPane.locator('.tab.on .tab-x').click({ timeout: 5000 })
  await guide.waitFor({ timeout: 5000 })

  // An image path opens in the app itself: fitted, its size shown, actual size on a click, Esc closes.
  // One too large to show opens in the program the system picks, as any other file.
  const shotPng = join(userData, 'shot.png')
  const hugePng = join(userData, 'huge.png')
  writeFileSync(shotPng, Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAoAAAAKCAIAAAACUFjqAAAAEklEQVR4nGP4z8CAB+GTG8HSALfKY52fTcuYAAAAAElFTkSuQmCC', 'base64'))
  writeFileSync(hugePng, Buffer.alloc(9 * 1024 * 1024))
  await app.evaluate(() => {
    globalThis.oyakataTestOpened = undefined
  })
  const look = (when) => page.evaluate(() => {
    const list = document.querySelector('.chat-list')
    const box = document.querySelector('.chat textarea')
    const text = (q, n) => [...document.querySelectorAll(q)].slice(-n).map((e) => e.textContent.slice(0, 60))
    return {
      list: list && { top: Math.round(list.scrollTop), height: list.clientHeight, all: list.scrollHeight, width: list.clientWidth },
      box: box && { value: box.value.slice(0, 60), focused: document.activeElement === box },
      mine: text('.chat .chat-user-text', 3), replies: text('.chat .md', 3),
      status: document.querySelector('.pane .tab-status')?.className,
      queued: text('.chat [class*=queued]', 3), menu: text('[class*=menu]', 3), focus: document.activeElement?.className,
    }
  }).then((o) => console.log('LOOK', when, JSON.stringify(o)))
  page.on('console', (m) => { if (m.text().includes('SENDTRIAL')) console.log(m.text()) })
  await page.evaluate(() => {
    const stop = Event.prototype.preventDefault
    Event.prototype.preventDefault = function () {
      if (this instanceof KeyboardEvent && this.key === 'Enter') console.log('SENDTRIAL stopped by ' + String(new Error().stack).split('\n').slice(1, 4).join(' | ').replace(/file:[^ )]*\//g, '') + ' lent=' + this.target.dataset?.lent + ' spared=' + this.target.dataset?.spared)
      return stop.call(this)
    }
  })
  await page.evaluate(() => {
    const box = document.querySelector('.chat textarea')
    console.log('SENDTRIAL before fill lent=' + box?.dataset.lent + ' active=' + document.activeElement?.className)
  })
  await page.evaluate(() => window.addEventListener('keydown', (e) => {
    if (e.key !== 'Enter') return
    console.log('SENDTRIAL keydown on ' + e.target.tagName + ' prevented=' + e.defaultPrevented + ' cards=' + document.querySelectorAll('.approval').length)
    setTimeout(() => console.log('SENDTRIAL after prevented=' + e.defaultPrevented))
  }, true))
  await look('before')
  await box.fill(`Images: ${shotPng.replace(/\\/g, '/')} and ${hugePng.replace(/\\/g, '/')}`)
  await page.evaluate(() => { const b = document.querySelector('.chat textarea'); console.log('SENDTRIAL at press lent=' + b?.dataset.lent + ' spared=' + b?.dataset.spared + ' len=' + b?.value.length) })
  await box.press('Enter')
  const imagesReply = chat.locator('.md', { hasText: 'Echo: Images' }).last()
  await look('sent')
  await imagesReply.waitFor({ timeout: 10_000 }).catch(async (e) => {
    await look('failed')
    await shot('chat-reply-missing.png')
    await page.waitForTimeout(15_000)
    await look('later')
    await shot('chat-reply-missing-later.png')
    throw e
  })
  await page.waitForFunction(() => [...document.querySelectorAll('.chat-list .md')].pop()?.querySelectorAll('.file-link').length === 2, null, { timeout: 5_000 }).catch(() => {})
  await imagesReply.locator('.file-link').first().click()
  const viewer = page.getByRole('dialog', { name: 'shot.png' })
  check('an image path opens in the app', await viewer.waitFor({ timeout: 5_000 }).then(() => true, () => false))
  check('and says how large the image is', await viewer.getByText('10 × 10').waitFor({ timeout: 3_000 }).then(() => true, () => false))
  check('nothing is opened outside the app', (await app.evaluate(() => globalThis.oyakataTestOpened)) === undefined)
  // The keyboard moves into the viewer and goes round its buttons; it never reaches the app behind.
  const focused = () => page.evaluate(() => document.activeElement?.getAttribute('aria-label') ?? document.activeElement?.textContent ?? '')
  check('the keyboard moves into the viewer', (await focused()) === 'Close', await focused())
  await page.keyboard.press('Tab')
  check('Tab goes round to its first button', (await focused()) === 'Annotate', await focused())
  await page.keyboard.press('Shift+Tab')
  check('and Shift+Tab back round to the last', (await focused()) === 'Close', await focused())
  // Fitted (a small image shows at its own size), the wheel zooms in, and the Fit button comes back.
  const percent = () => viewer.locator('.image-viewer-percent').innerText()
  check('it starts at 100%', (await percent()) === '100%', await percent())
  await viewer.locator('.image-viewer-body').hover()
  await page.mouse.wheel(0, -400)
  check('the wheel zooms in', await soon(async () => parseInt(await percent(), 10) > 100), await percent())
  await viewer.getByRole('button', { name: 'Fit to window' }).click()
  check('Fit to window comes back to the fitted size', await soon(async () => (await percent()) === '100%'), await percent())
  await page.keyboard.press('+')
  check('the + key zooms in too', await soon(async () => parseInt(await percent(), 10) > 100), await percent())
  await shot('chat-26-image.png')
  await page.keyboard.press('Escape')
  check('Esc closes the image', await viewer.waitFor({ state: 'detached', timeout: 3_000 }).then(() => true, () => false))
  check('and the keyboard goes back to the link that opened it', await page.evaluate(() => document.activeElement?.classList.contains('file-link') && document.activeElement.textContent.includes('shot.png')))
  // No frame: the dark covers the window, the close button is in its top-right corner, the name is at the bottom left, and a click on the dark closes it.
  await imagesReply.locator('.file-link').first().click()
  await viewer.waitFor({ timeout: 5_000 })
  const win = await page.evaluate(() => ({ width: innerWidth, height: innerHeight }))
  const closeBox = await viewer.getByRole('button', { name: 'Close' }).boundingBox()
  check('the close button is in the window’s top-right corner', closeBox && closeBox.x + closeBox.width > win.width - 60 && closeBox.y < 60, JSON.stringify(closeBox))
  const nameBox = await viewer.locator('.image-viewer-name').boundingBox()
  check('the file name is at the bottom left', nameBox && nameBox.x < 60 && nameBox.y > win.height - 80, JSON.stringify(nameBox))
  check('the zoom and size are small, at the bottom right', await viewer.locator('.image-viewer-tools').evaluate((el) => el.getBoundingClientRect().right > innerWidth - 80 && el.getBoundingClientRect().top > innerHeight - 80))
  check('there are no − and + buttons', (await viewer.getByRole('button', { name: /^Zoom (in|out)$/ }).count()) === 0)
  await shot('chat-26b-image-on-dark.png')
  await viewer.locator('.image-viewer-body').click({ position: { x: 20, y: 20 } })
  check('a click on the dark closes it', await viewer.waitFor({ state: 'detached', timeout: 3_000 }).then(() => true, () => false))
  // Annotations: Annotate turns on pins and boxes; each has a numbered note; Add to message puts the marked copy and the notes in the box.
  await imagesReply.locator('.file-link').first().click()
  await viewer.waitFor({ timeout: 5_000 })
  await viewer.getByRole('button', { name: 'Annotate', exact: true }).click()
  check('the keyboard stays on the Annotate button after it is pressed, not sent back to Close', await viewer.getByRole('button', { name: 'Annotate', exact: true }).evaluate((el) => el === document.activeElement))
  const markImg = await viewer.locator('.image-viewer-canvas img').boundingBox()
  await page.mouse.click(markImg.x + markImg.width * 0.3, markImg.y + markImg.height * 0.3)
  const note1 = viewer.getByRole('textbox', { name: 'Note 1' })
  check('a click on the image puts a numbered pin and its note takes the keyboard', (await viewer.locator('.image-mark').count()) === 1 && (await note1.evaluate((el) => el === document.activeElement)))
  await page.keyboard.type('make this bigger')
  await page.mouse.move(markImg.x + markImg.width * 0.5, markImg.y + markImg.height * 0.5)
  await page.mouse.down()
  await page.mouse.move(markImg.x + markImg.width * 0.8, markImg.y + markImg.height * 0.8, { steps: 4 })
  await page.mouse.up()
  check('a drag draws a box with the next number', (await viewer.locator('.image-mark.box').count()) === 1 && (await viewer.getByRole('textbox', { name: 'Note 2' }).count()) === 1)
  await page.keyboard.type('move this left')
  check('the viewer stays open while marking', (await viewer.count()) === 1)
  // Ctrl+Z takes back the last mark, as it does on a page drawn on; Esc leaves the note box first, as a box keeps its own keys.
  await page.keyboard.press('Escape')
  await page.keyboard.press('Control+z')
  check('Ctrl+Z takes back the last mark', (await viewer.locator('.image-mark').count()) === 1 && (await viewer.getByRole('textbox', { name: 'Note 2' }).count()) === 0 && (await viewer.count()) === 1)
  await page.mouse.move(markImg.x + markImg.width * 0.5, markImg.y + markImg.height * 0.5)
  await page.mouse.down()
  await page.mouse.move(markImg.x + markImg.width * 0.8, markImg.y + markImg.height * 0.8, { steps: 4 })
  await page.mouse.up()
  await page.keyboard.type('move this left')
  const boxDraftBefore = await chat.locator('.composer-box textarea').inputValue()
  await viewer.getByRole('button', { name: 'Add to message' }).click()
  check('Add to message closes the viewer', await viewer.waitFor({ state: 'detached', timeout: 5_000 }).then(() => true, () => false))
  check('and puts the marked copy in the message box', await chat.locator('.composer-attachments img[alt="pasted.png"]').waitFor({ timeout: 5_000 }).then(() => true, () => false))
  const markedDraft = await chat.locator('.composer-box textarea').inputValue()
  check('with the numbered notes', markedDraft.includes('1. make this bigger') && markedDraft.includes('2. move this left') && markedDraft !== boxDraftBefore, markedDraft)
  await chat.getByRole('button', { name: 'Remove pasted.png' }).click().catch(() => {})
  await chat.locator('.composer-box textarea').fill(boxDraftBefore)
  await imagesReply.locator('.file-link').first().click()
  await viewer.waitFor({ timeout: 5_000 })
  const tabsBefore = await page.locator('[role="tab"]').count()
  await page.keyboard.press('Control+w')
  check('Ctrl+W closes the image and nothing behind it', await viewer.waitFor({ state: 'detached', timeout: 3_000 }).then(() => true, () => false) && (await page.locator('[role="tab"]').count()) === tabsBefore)
  check('and the keyboard goes back to the link that opened it', await imagesReply.locator('.file-link').first().evaluate((el) => el === document.activeElement))
  await imagesReply.locator('.file-link').first().click()
  const openedImage = await openedBy(() => viewer.getByRole('button', { name: 'Open in another app' }).click())
  check('Open in another app opens it as any other file', openedImage?.how === 'opened' && /shot\.png$/.test(openedImage.path), JSON.stringify(openedImage))
  const openedHuge = await openedBy(() => imagesReply.locator('.file-link').nth(1).click())
  check('an image too large to show opens in another app', openedHuge?.how === 'opened' && /huge\.png$/.test(openedHuge.path) && (await page.getByRole('dialog', { name: 'huge.png' }).count()) === 0, JSON.stringify(openedHuge))

  // The / picker lists the agent's commands and the user's skills; typing narrows it, Enter picks.
  const input = chat.getByRole('textbox')
  const picker = chat.locator('.picker')
  // The picker shows up after what was typed; slow when the computer is busy. When it does not,
  // what the box held then is written out, to tell why.
  const pickerShown = () =>
    picker.waitFor({ timeout: 15_000 }).catch(async (err) => {
      const box = await input.evaluate((el) => ({ value: el.value, caret: el.selectionStart, focused: el === document.activeElement, hidden: document.hidden }))
      console.log(`  (no picker: ${JSON.stringify(box)})`)
      throw err
    })
  await input.click()
  await input.type('/')
  await pickerShown()
  const listed = await picker.locator('.picker-label').allInnerTexts()
  check('/ lists the built-in commands and the user’s skills', listed.includes('/compact') && listed.includes('/voice-check'), listed.join(' '))
  await shot('chat-11-commands.png')
  const order = await picker.locator('li').evaluateAll((all) => all.map((li) => (li.classList.contains('picker-heading') ? `[${li.textContent}]` : li.querySelector('.picker-label')?.textContent)))
  const skillsAt = order.indexOf('[Skills]')
  check('commands come first under their heading, then skills under theirs', order[0] === '[Commands]' && order.indexOf('/compact') < skillsAt && order.indexOf('/voice-check') > skillsAt, order.join(' '))
  const compactRow = picker.locator('li', { has: page.locator('.picker-label', { hasText: /^\/compact$/ }) })
  check('a command’s description is under its name', await compactRow.evaluate((li) => li.querySelector('.picker-detail').getBoundingClientRect().top >= li.querySelector('.picker-label').getBoundingClientRect().bottom - 1))
  await input.type('comp')
  check('typing narrows the list', await soon(async () => (await picker.locator('.picker-label').first().innerText()) === '/compact'))
  await input.press('Enter')
  check('Enter puts the command in the box instead of sending', await soon(async () => (await input.inputValue()) === '/compact ' && (await picker.count()) === 0), await input.inputValue())
  // /rename is offered; part of it typed, Enter completes it in the box.
  await input.fill('')
  await input.type('/rena')
  await pickerShown()
  check('/rename is offered', (await picker.locator('.picker-label').first().innerText()) === '/rename')
  await input.press('Enter')
  check('and Enter completes it in the box', await soon(async () => (await input.inputValue()) === '/rename '), await input.inputValue())
  // A pick moves the caret at once, not on a later frame: a frame that comes late (held back, as
  // for a window taken for hidden) must not undo what is done in the box meanwhile. Here the
  // frames are held while a pick is made, the text then selected to delete it, the held frames
  // let run, and the selection deleted: all of it goes.
  await input.fill('')
  await input.type('/rena')
  await pickerShown()
  await page.evaluate(() => {
    globalThis.heldFrames = []
    globalThis.realRequestAnimationFrame = window.requestAnimationFrame
    window.requestAnimationFrame = (fn) => globalThis.heldFrames.push(fn)
  })
  await input.press('Enter')
  await soon(async () => (await input.inputValue()) === '/rename ')
  await input.evaluate((el) => el.select())
  await page.evaluate(() => {
    window.requestAnimationFrame = globalThis.realRequestAnimationFrame
    for (const fn of globalThis.heldFrames) fn(performance.now())
  })
  await input.press('Backspace')
  check('a late frame after a pick does not undo selecting the text to delete it', await soon(async () => (await input.inputValue()) === ''), JSON.stringify(await input.inputValue()))
  // A command found only by a word inside its name is not what Enter picks: what was typed is sent.
  await input.fill('')
  await input.type('/review')
  await pickerShown()
  await soon(async () => (await picker.locator('.picker-label').first().innerText()) === '/code-review')
  const reviewFirst = await picker.locator('.picker-label').first().innerText()
  await input.press('Enter')
  check('Enter does not turn /review into another command; it sends what was typed', reviewFirst === '/code-review' && (await soon(async () => (await input.inputValue()) === '')), `${reviewFirst} → ${JSON.stringify(await input.inputValue())}`)
  await chat.getByText('Echo: /review').waitFor({ timeout: 10_000 }).catch(() => {})
  // But one chosen with the arrows is what Enter picks, as Tab does.
  await input.type('/review')
  await pickerShown()
  await soon(async () => (await picker.locator('.picker-label').first().innerText()) === '/code-review')
  await input.press('ArrowDown')
  await soon(async () => (await picker.locator('[aria-selected="true"] .picker-label').innerText()) !== '/code-review')
  const chosenLabel = await picker.locator('[aria-selected="true"] .picker-label').innerText()
  await input.press('Enter')
  check('a command chosen with the arrows is what Enter picks', chosenLabel !== '/code-review' && (await soon(async () => (await input.inputValue()) === `${chosenLabel} `)), `${chosenLabel} → ${JSON.stringify(await input.inputValue())}`)
  await input.fill('')
  // A skill can follow other words; a command cannot.
  await input.fill('')
  await input.type('please use /voi')
  check('after a space, / offers skills only', await soon(async () => (await picker.locator('.picker-label').allInnerTexts()).join(' ') === '/voice-check'))
  await input.press('Escape')
  const escClosed = await soon(async () => (await picker.count()) === 0 && (await input.inputValue()) === 'please use /voi')
  const escPicker = await picker.count()
  const escValue = await input.inputValue()
  check('Esc closes the picker and keeps the text', escClosed,`picker=${escPicker} value=${JSON.stringify(escValue)} focused=${await input.evaluate((el) => el === document.activeElement)}`)
  // @ lists the files of the session's folder.
  await input.fill('')
  await input.type('look at @READ')
  await picker.waitFor({ timeout: 10_000 })
  check('@ lists the folder’s files', (await picker.locator('.picker-label').first().innerText()) === 'README.md')
  await shot('chat-12-files.png')
  await input.press('Tab')
  check('Tab picks the file as @path', await soon(async () => (await input.inputValue()) === 'look at @README.md '), await input.inputValue())
  // @ also offers the other sessions: what goes in names one and how to read it.
  await input.fill('')
  await input.type('see @Zebr')
  await picker.waitFor({ timeout: 10_000 })
  check('@ offers another session by name', await soon(async () => (await picker.locator('[aria-selected="true"] .picker-label').innerText()) === 'Zebra notes'),
    (await picker.allInnerTexts()).join(' | '))
  await shot('chat-13-sessions.png')
  await input.press('Enter')
  const mentioned = 'see session "Zebra notes" (oyakata session read "Zebra notes") '
  check('picking it puts in its name and the command that reads it', await soon(async () => (await input.inputValue()) === mentioned), await input.inputValue())
  // The + menu offers attachments, a working folder, and either picker.
  await input.fill('')
  await chat.getByRole('button', { name: 'Add', exact: true }).click()
  const plusItems = await chat.locator('.plus-menu li').allInnerTexts()
  check('+ offers files, a working folder, commands and file mentions', plusItems.length === 4 &&
    ['Add files or photos…', 'Add working folder…', 'Commands and skills', 'Mention a file'].every(
      (label) => plusItems.some((item) => item.startsWith(label))), plusItems.join(' | '))
  // With no animation frames at all, as when the system takes the window for hidden (this test's
  // window is off screen): the picker must not wait for one.
  await page.evaluate(() => {
    globalThis.realRequestAnimationFrame = window.requestAnimationFrame
    window.requestAnimationFrame = () => 0
  })
  await chat.locator('.plus-menu li', { hasText: 'Mention a file' }).click()
  await soon(async () => (await input.inputValue()) === '@')
  const mentionValue = await input.inputValue()
  const mentionPicker = await picker.waitFor({ timeout: 10_000 }).then(() => true, () => false)
  await page.evaluate(() => {
    window.requestAnimationFrame = globalThis.realRequestAnimationFrame
  })
  check('Mention a file starts the @ picker, without waiting for a frame', mentionValue === '@' && mentionPicker, `value=${JSON.stringify(mentionValue)} picker=${mentionPicker}`)
  await input.fill('')
  // A command that opens the agent's own screen switches the pane to the terminal.
  await input.fill('/model')
  await input.press('Escape')
  await input.press('Enter')
  check('/model, sent, shows the terminal where the agent asks', await page.locator('.chat').waitFor({ state: 'detached', timeout: 5_000 }).then(() => true, () => false))
  await showAs('Chat')


  // The same conversation in the terminal.
  await showAs('Terminal')
  check('Terminal shows the terminal again', (await page.locator('.chat').count()) === 0 && (await page.locator('.pane-body.hidden').count()) === 0)
  const reached = await page
    .waitForFunction(() => document.querySelector('.pane .xterm-rows')?.textContent.includes('got: Please summarize the roadmap'), null, { timeout: 5_000 })
    .then(() => true, () => false)
  check('the agent got the message in its terminal, which is redrawn', reached, reached ? '' : await page.evaluate(() => document.querySelector('.pane .xterm-rows')?.textContent.slice(0, 300)))

  // Check what the agent receives: the viewport may keep an older line after opening the browser.
  const readTerminalInput = (name) => {
    const log = join(claudeConfig, name)
    return existsSync(log) ? readFileSync(log, 'utf8') : ''
  }
  const pastedImages = () => readTerminalInput('terminal-pastes').split(/\r?\n/)
    .map((line) => line.replace(/^"|"$/g, ''))
    .filter((path) => path.startsWith(join(userData, 'attachments', 'pasted-')) && path.endsWith('.png') && existsSync(path))
  const beforeFilePastes = pastedImages().length
  const newImages = () => pastedImages().slice(beforeFilePastes)
  // Files dropped on the terminal, or an image pasted into it, go in as their paths.
  await page.evaluate((b64) => {
    const dt = new DataTransfer()
    dt.items.add(new File([Uint8Array.from(atob(b64), (c) => c.charCodeAt(0))], 'dropped.png', { type: 'image/png' }))
    const host = document.querySelector('.pane .term-host')
    host.dispatchEvent(new DragEvent('dragover', { dataTransfer: dt, bubbles: true, cancelable: true }))
    host.dispatchEvent(new DragEvent('drop', { dataTransfer: dt, bubbles: true, cancelable: true }))
  }, PNG)
  check('a file dropped on the terminal goes in as its path, not sent', await soon(() => {
    const paths = newImages()
    return paths.length === 1 && !readTerminalInput('terminal-submits').includes(paths[0])
  }, 15_000))
  await page.evaluate((b64) => {
    const dt = new DataTransfer()
    dt.items.add(new File([Uint8Array.from(atob(b64), (c) => c.charCodeAt(0))], '', { type: 'image/png' }))
    document.querySelector('.pane .xterm-helper-textarea').dispatchEvent(new ClipboardEvent('paste', { clipboardData: dt, bubbles: true, cancelable: true }))
  }, PNG)
  check('an image pasted into the terminal goes in as its own saved path', await soon(() => {
    const paths = newImages()
    return paths.length === 2 && paths[0] !== paths[1] && paths.every((path) => !readTerminalInput('terminal-submits').includes(path))
  }, 15_000))
  // The pasted paths wait on the input line, as in any terminal; Enter sends them on.
  await page.locator('.pane .xterm').click()
  await page.keyboard.press('Enter')
  const filePaths = newImages()
  check('Enter on the terminal submits both paths', await soon(() =>
    filePaths.length === 2 && filePaths.every((path) => readTerminalInput('terminal-submits').includes(path))))

  await showAs('Chat')
  // A permission prompt, answered from the chat.
  const card = chat.locator('.approval')
  await box.fill('write notes.md')
  await box.press('Enter')
  await card.waitFor({ timeout: 15_000 })
  check('a permission prompt shows in the chat with the tool, the file and what goes in it', (await card.innerText()).includes('Write — notes.md') && (await card.locator('.approval-detail').innerText()) === 'hello')
  check('Claude Code’s own suggestion is offered alongside both ways to decline', (await card.getByRole('button').allInnerTexts()).join('|') === 'Yes|Yes, and auto-accept edits|No|▾|Show terminal')
  await shot('chat-4-approval.png')
  // Typed now, either command would go in as the answer.
  await page.locator('.pane .context-chip').click()
  const askingItems = page.locator('.options-menu .menu-item')
  check('while an approval is asked for, neither command of the context menu can be sent', (await askingItems.count()) === 2 &&
    (await askingItems.evaluateAll((items) => items.every((e) => e.getAttribute('aria-disabled') === 'true' && e.textContent.includes('Available when this turn ends')))))
  await page.keyboard.press('Escape')
  const approvalLook = await forcedLook('chat-4-approval-forced.png', ['.approval', '.approval-actions button', '.approval-detail', '.approval-mark'])
  // Under High Contrast the card is told apart by its border, and its text reads against its ground.
  check('in High Contrast the permission card keeps a visible border and readable text', approvalLook[0].border.startsWith('solid') && approvalLook[0].color !== approvalLook[0].background, JSON.stringify(approvalLook[0]))
  await card.getByRole('button', { name: 'Yes, and auto-accept edits' }).click()
  await chat.getByText('Decision for notes.md: allow with acceptEdits').waitFor({ timeout: 10_000 })
  check('Yes with the suggestion reaches the agent', true)
  check('the prompt goes away once answered', (await card.count()) === 0)

  await page.locator('.pane .tab-status.ts-working').waitFor({ state: 'detached', timeout: 10_000 }).catch(() => {})
  await box.fill('write draft.md')
  await box.press('Enter')
  await card.waitFor({ timeout: 15_000 })
  await card.getByRole('button', { name: 'No', exact: true }).click()
  await chat.getByText('Decision for draft.md: deny').waitFor({ timeout: 10_000 })
  check('No declines it', (await card.count()) === 0)

  // An edit's lines are colored as in the chat's diffs, its text kept to the character. A command is not.
  await box.fill('change a list')
  await box.press('Enter')
  await card.waitFor({ timeout: 15_000 })
  const detailOfCard = () => card.locator('.approval-detail').evaluate((pre) => ({
    text: pre.textContent,
    seen: pre.innerText,
    colored: [...pre.querySelectorAll('.diff-line')].map((e) => [e.className, e.textContent, getComputedStyle(e).backgroundColor, Math.round(e.getBoundingClientRect().width - pre.clientWidth)]),
  }))
  const edit = await detailOfCard()
  const editLines = '- - milk\n- +1 to eggs\n+ - oat milk\n+   unchanged indent'
  check('an edit asked for shows the same text as before', edit.text === editLines && edit.seen === editLines, JSON.stringify(edit))
  check('its removed and added lines are colored apart, across the box', edit.colored.map((c) => c[0]).join() === 'diff-line del,diff-line del,diff-line add,diff-line add' &&
    edit.colored[0][2] !== edit.colored[2][2] && edit.colored.every((c) => Math.abs(c[3]) <= 1), JSON.stringify(edit.colored))
  await shot('chat-4b-approval-edit.png')
  await page.evaluate(() => { document.documentElement.dataset.themeWas = document.documentElement.dataset.theme ?? ''; document.documentElement.dataset.theme = 'dark' })
  await shot('chat-4b-approval-edit-dark.png')
  await page.evaluate(() => { document.documentElement.dataset.theme = document.documentElement.dataset.themeWas })
  await forcedLook('chat-4b-approval-edit-forced.png', ['.approval-detail', '.approval-detail .diff-line.del', '.approval-detail .diff-line.add'])
  await card.getByRole('button', { name: 'No', exact: true }).click()
  await chat.getByText('Decision for list.md: deny').waitFor({ timeout: 10_000 })

  await box.fill('run dashes')
  await box.press('Enter')
  await card.waitFor({ timeout: 15_000 })
  const dashes = await detailOfCard()
  check('a command whose lines start with - or + stays one color', dashes.text === 'cat <<END\n- not a removal\n+ not an addition\nEND' && dashes.colored.length === 0, JSON.stringify(dashes))
  await card.getByRole('button', { name: 'No', exact: true }).click()
  await chat.getByText('Decision for dashes: deny').waitFor({ timeout: 10_000 })

  await box.fill('write review.md')
  await box.press('Enter')
  await card.getByRole('button', { name: 'Decline with reason' }).click()
  await card.getByRole('textbox', { name: 'What should change?' }).fill('Use an existing file.')
  await card.getByRole('button', { name: 'Decline with reason' }).click()
  await chat.getByText('Decision for review.md: deny — The user declined this in Oyakata and said: Use an existing file.').waitFor({ timeout: 10_000 })
  check('the permission hook receives the reason in the denial', (await card.count()) === 0)

  // Answered in the terminal instead: the chat lets go of the question.
  await box.fill('write later.md')
  await box.press('Enter')
  await card.waitFor({ timeout: 15_000 })
  await showAs('Terminal')
  await page.locator('.pane .xterm').click()
  await page.keyboard.press('1')
  await showAs('Chat')
  await chat.getByText('Decision: answered in the terminal').waitFor({ timeout: 10_000 })
  const gone = await card.waitFor({ state: 'detached', timeout: 5_000 }).then(() => true, () => false)
  check('a prompt answered in the terminal leaves the chat', gone)
  await page.waitForTimeout(500)
  check('and the late reply from the app changes nothing', !(await chat.innerText()).includes('Decision for later.md'))

  // A finished turn folds to its answer: the work before it is one row that opens.
  await box.fill('work')
  await box.press('Enter')
  await chat.getByText('Work done.').waitFor({ timeout: 15_000 })
  // Seen working here, it stays open once it ends (its words may be being read), with the files
  // it changed already listed; it folds when the next turn starts.
  await page.waitForTimeout(1500)
  check(
    'a turn just ended stays open while it may be read, its files listed',
    (await chat.getByText('Looked at the readme; now the tests.').isVisible()) && (await chat.locator('.turn-changes').count()) > 0,
    `note shown: ${await chat.getByText('Looked at the readme; now the tests.').isVisible()}`,
  )
  await box.fill('fold now')
  await box.press('Enter')
  await chat.getByText('Echo: fold now').waitFor({ timeout: 15_000 })
  const steps = chat.locator('.turn-steps').last()
  check('the next turn folds it', await steps.waitFor({ timeout: 10_000 }).then(() => true, () => false))
  const stepsText = (await steps.locator('summary').first().innerText()).replace(/\s+/g, ' ').trim()
  check('a finished turn folds its work to one row before the answer', stepsText === '4 steps · Read 1 file · Edited 1 file · Ran 1 command', stepsText)
  check('the answer stays in view, the note is folded away', (await chat.getByText('Work done.').isVisible()) && !(await chat.getByText('Looked at the readme; now the tests.').isVisible()))
  // Folded, it holds nothing on the page; what it opens to is there by the time it is open.
  const inFolded = await steps.evaluate((el) => {
    new MutationObserver(() => { el.dataset.testHeld ??= String(el.querySelector('.turn-steps-body').childElementCount) }).observe(el, { attributes: true, attributeFilter: ['open'] })
    return el.querySelector('.turn-steps-body').childElementCount
  })
  await steps.locator('summary').first().click()
  check('the row opens to show the work', await chat.getByText('Looked at the readme; now the tests.').isVisible())
  const inOpened = Number(await steps.evaluate((el) => el.dataset.testHeld))
  check('which is made only as it opens, and is there at once', inFolded === 0 && inOpened > 0, `${inFolded} folded, ${inOpened} as it opened`)
  // The read and the edit came one after the other, so they are one run; it opens to list them.
  await steps.locator('.chat-tool-run summary').first().click()
  const editRow = steps.locator('.chat-tool:not(.chat-tool-run)', { hasText: 'e2e-missing.md' })
  check('an edit says how many lines went in and out', (await editRow.locator('.line-counts').innerText()).replace(/\s+/g, ' ') === '+2 −1')
  await shot('chat-17-folded-turn.png')
  // A tool's file has the same menu as a path in a reply.
  const fileMenu = page.locator('.link-menu')
  await editRow.locator('.tool-summary').click({ button: 'right' })
  check('right-click on a tool’s file offers the path menu', await fileMenu.waitFor({ timeout: 4000 }).then(() => true, () => false))
  check('and leaves the row as it was', !(await editRow.evaluate((el) => el.open)))
  await fileMenu.locator('.menu-item', { hasText: 'Copy path' }).click()
  check('its Copy path copies the file', /e2e-missing\.md$/.test(await app.evaluate(() => globalThis.oyakataTestClipboard)))
  await steps.locator('summary').first().click()
  // The files the turn changed, after its answer: each opens to its changes; Open opens the file.
  const changes = chat.locator('.turn-changes').last()
  const changesHead = (await changes.locator('summary').innerText()).replace(/\s+/g, ' ').trim()
  check('a finished turn says which files it changed', changesHead === 'Changed 1 file +2 −1', changesHead)
  await changes.locator('summary').click()
  // A changed file too.
  await changes.getByRole('button', { name: 'docs/e2e-missing.md' }).click({ button: 'right' })
  await fileMenu.waitFor({ timeout: 4000 }).catch(() => {})
  await fileMenu.locator('.menu-item', { hasText: 'Copy path' }).click()
  check('right-click on a changed file offers the path menu', /e2e-missing\.md$/.test(await app.evaluate(() => globalThis.oyakataTestClipboard)))
  await changes.getByRole('button', { name: 'docs/e2e-missing.md' }).click()
  // Each line as [old number, new number, text], the numbers as Claude Code recorded them with the edit's result.
  const diffRows = () =>
    changes.locator('.diff .diff-line').evaluateAll((rows) =>
      rows.map((r) => {
        const nos = [...r.querySelectorAll('.diff-no')].map((n) => n.textContent || '·')
        const text = [...r.childNodes].filter((n) => !(n instanceof Element && n.classList.contains('diff-no'))).map((n) => n.textContent).join('').trim()
        return [...nos, text].join(' ')
      }),
    )
  // Two parts of the file, 25 lines apart: a gap between them.
  const rows = await diffRows()
  const diffShown = [...rows.slice(0, 5), rows.at(-1)].join(' | ')
  check(
    'a file opens to its changes, with their line numbers in the file',
    diffShown === '12 12 keep | 13 · − old line | · 13 + new line | ⋯ | 40 40 context 0 | · 65 + second line' && rows.length === 30,
    `${diffShown} (${rows.length} rows)`,
  )
  check('its counts come from what changed', (await changes.locator('.changed-file .line-counts').innerText()).replace(/\s+/g, ' ') === '+2 −1')
  await shot('chat-18-changes.png')
  const changesLook = await forcedLook('chat-18-changes-forced.png', ['.turn-changes', '.diff', '.diff-line.add', '.diff-line.del', '.diff-line.ctx', '.tab.on', '.session[aria-pressed="true"]'])
  // Added and removed lines differ only by color, which High Contrast drops: the +/− marks tell them apart.
  check('in High Contrast changed lines still say added or removed in text', changesLook[2].text.includes('+') && changesLook[3].text.includes('−'), JSON.stringify(changesLook.slice(2, 4)))
  // The diff's bar: the changes counted, stepped through, and line numbers and wrapping turned off and on.
  const bar = changes.locator('.diff-tools')
  const count = () => bar.locator('.diff-count').innerText()
  const scrolled = () => changes.locator('.diff').evaluate((el) => el.scrollTop)
  check('the bar counts the changes', (await count()) === '2 changes', await count())
  await bar.getByRole('button', { name: 'Next change' }).click()
  check('Next marks the first change', await soon(async () => (await count()) === '1 of 2' && (await changes.locator('.diff-line.current').count()) === 2), await count())
  await bar.getByRole('button', { name: 'Next change' }).click()
  check('then the second, and the diff scrolls down to it', (await count()) === '2 of 2' && (await scrolled()) > 100, `${await count()} at ${await scrolled()}`)
  await changes.locator('.diff').scrollIntoViewIfNeeded()
  await shot('chat-18b-diff.png')
  await bar.getByRole('button', { name: 'Next change' }).click()
  check('past the last it comes round to the first, and scrolls back up', (await count()) === '1 of 2' && (await scrolled()) < 100, `${await count()} at ${await scrolled()}`)
  await changes.locator('.diff').focus()
  await page.keyboard.press('Shift+F7')
  check('Shift+F7 in the diff steps back, round to the last', (await count()) === '2 of 2', await count())
  await page.keyboard.press('F7')
  check('and F7 forward', (await count()) === '1 of 2', await count())
  await bar.getByRole('button', { name: 'Line numbers' }).click()
  check('line numbers turn off', await soon(async () => (await changes.locator('.diff .diff-no').count()) === 0))
  await bar.getByRole('button', { name: 'Line numbers' }).click()
  check('and on again', await soon(async () => (await changes.locator('.diff .diff-no').count()) === 58))
  await bar.getByRole('button', { name: 'Wrap long lines' }).click()
  check('wrapping turns off', await changes.locator('.diff').evaluate((el) => el.classList.contains('nowrap')))
  // The stand-in never writes the messages it was sent into its conversation, so the ones the chat still holds as waiting would be brought back by a reload as if a restart had cut them off.
  await page.evaluate(() => localStorage.removeItem('oyakata.sentCards'))
  await page.reload()
  await page.locator('.chat .turn-changes').last().waitFor({ timeout: 15_000 })
  const kept = await page.evaluate(() => localStorage.getItem('oyakata.diffView'))
  check('the choices are kept for this viewer', kept === JSON.stringify({ numbers: true, wrap: false, split: false }), String(kept))
  await page.evaluate(() => localStorage.removeItem('oyakata.diffView'))
  await page.reload()
  await page.locator('.chat .turn-changes').last().waitFor({ timeout: 15_000 })
  await chat.locator('.turn-changes').last().locator('summary').click()
  await changes.getByRole('button', { name: 'Open', exact: true }).click()
  check('Open says when the file is not there', await changes.getByText('docs/e2e-missing.md: The file is not there').waitFor({ timeout: 5_000 }).then(() => true, () => false))

  // The agent's question, answered in the chat: the card shows the options, and picking one
  // presses its number in the terminal's selector.
  await box.fill('ask color')
  await box.press('Enter')
  const question = chat.locator('.question-card')
  await question.waitFor({ timeout: 15_000 })
  check('a question shows as a card with its options', (await question.locator('.question-option-label').allInnerTexts()).join(',') === 'Red,Blue')
  check('with no header above it, and a × to set it aside', (await question.getByText('Color', { exact: true }).count()) === 0 && (await question.getByRole('button', { name: 'Dismiss' }).count()) === 1)
  const fullQuestion = (locator) => locator.evaluate((el, text) => {
    const range = document.createRange()
    range.selectNodeContents(el)
    const top = new Set(Array.from(range.getClientRects(), (rect) => rect.top))
    return el.textContent === text && top.size > 2 && el.scrollHeight <= el.clientHeight
  }, questionText)
  check('a long question wraps without clipping in the card', await fullQuestion(question.locator('.question-text')))
  // The live card can arrive before the conversation records the same question.
  const pastQuestion = chat.locator('.chat-ask .ask-question', { hasText: 'Please pick one below.' })
  await pastQuestion.waitFor({ timeout: 10_000 })
  await shot('chat-14-question.png')
  await question.locator('.question-option', { hasText: 'Blue' }).click()
  check('the answer reaches the agent as the option it picked', await chat.getByText('Answered: Blue').waitFor({ timeout: 10_000 }).then(() => true, () => false))
  check('and the card goes', await question.waitFor({ state: 'detached', timeout: 5_000 }).then(() => true, () => false))

  await pastQuestion.waitFor({ timeout: 10_000 })
  check('the question also wraps without clipping in the transcript', await fullQuestion(pastQuestion))

  // The agent's plan, approved in the chat: the choices are read off the terminal.
  await box.fill('make a plan')
  await box.press('Enter')
  const plan = chat.locator('.plan-card')
  await plan.waitFor({ timeout: 15_000 })
  check('the plan shows in the card', (await plan.locator('.plan-text').innerText()).includes('Add a greeting'))
  await plan.getByRole('button', { name: 'Yes, and use auto mode' }).waitFor({ timeout: 8_000 })
  const planButtons = await plan.locator('.approval-actions button').allInnerTexts()
  check('its choices are the ones the terminal shows', planButtons.slice(0, 3).join('|') === 'Yes, and use auto mode|Yes, manually approve edits|Tell Claude what to change', planButtons.join('|'))
  await shot('chat-15-plan.png')
  await plan.getByRole('button', { name: 'Tell Claude what to change' }).click()
  await plan.locator('textarea').fill('Keep it to one step')
  await plan.getByRole('button', { name: 'Send', exact: true }).click()
  // The choice and the words are typed into the terminal a step at a time: slower when the computer is busy.
  check('feedback goes back to the agent through the third choice', await chat.getByText('Plan feedback: Keep it to one step').waitFor({ timeout: 25_000 }).then(() => true, () => false))
  // In other words: the same ones again within a moment are taken as a key pressed twice.
  await box.fill('make another plan')
  await box.press('Enter')
  await plan.getByRole('button', { name: 'Yes, manually approve edits' }).waitFor({ timeout: 15_000 })
  await plan.getByRole('button', { name: 'Yes, manually approve edits' }).click()
  check('a choice is pressed by its number', await chat.getByText('Plan: Yes, manually approve edits').waitFor({ timeout: 10_000 }).then(() => true, () => false))

  // An image dropped on the chat is attached: a small picture in the box, removable, sent by
  // its path. A pasted screenshot has no file, so the app saves it first.
  await showAs('Chat')
  const dropImage = (name) =>
    page.evaluate(
      ({ b64, name }) => {
        const bytes = Uint8Array.from(atob(b64), (c) => c.charCodeAt(0))
        const dt = new DataTransfer()
        dt.items.add(new File([bytes], name, { type: 'image/png' }))
        const target = document.querySelector('.chat-list')
        target.dispatchEvent(new DragEvent('dragover', { dataTransfer: dt, bubbles: true, cancelable: true }))
        target.dispatchEvent(new DragEvent('drop', { dataTransfer: dt, bubbles: true, cancelable: true }))
      },
      { b64: PNG, name },
    )
  await dropImage('first.png')
  const thumbs = chat.locator('.composer-attachments .attachment')
  await thumbs.first().waitFor({ timeout: 5_000 })
  check('a dropped image shows as a small picture in the message box', (await thumbs.locator('img').count()) === 1)
  await dropImage('second.png')
  await page.waitForFunction(() => document.querySelectorAll('.composer-attachments .attachment').length === 2)
  await shot('chat-8-attachments.png')
  await thumbs.nth(1).getByRole('button', { name: /^Remove / }).click()
  check('× removes an attachment', await soon(async () => (await thumbs.count()) === 1))
  await box.fill('What is in this picture?')
  await box.press('Enter')
  const got = chat.getByText(/^Echo: .*attachments[\\/]pasted-.*\.png.*What is in this picture\?$/)
  const reachedImage = await got.waitFor({ timeout: 15_000 }).then(() => true, () => false)
  check('the image goes to the agent by its saved path, before the text', reachedImage, (await chat.locator('.md p').allInnerTexts()).slice(-2).join(' | '))
  check('and only the one left in the box', reachedImage && ((await got.innerText()).match(/pasted-/g) ?? []).length === 1, reachedImage ? await got.innerText() : '')
  check('the box is empty again', (await thumbs.count()) === 0 && (await box.inputValue()) === '')
  check('and the queued card goes once the conversation shows the message', await chat.locator('.chat-sent-card').waitFor({ state: 'detached', timeout: 5_000 }).then(() => true, () => false))

  // A message with a picture sent while the agent works waits in the same line as one without:
  // going at once, it reached the agent before the words typed first.
  await box.fill('busy')
  await box.press('Enter')
  await page.locator('.pane .tab-status.ts-working').waitFor({ timeout: 10_000 })
  await chat.locator('.chat-sent-card').waitFor({ state: 'detached', timeout: 5_000 })
  const tookInBefore = await chat.getByText(/^Took in mid-turn:/).count()
  await box.fill('Words first')
  await box.press('Enter')
  await chat.locator('.chat-sent-card', { hasText: 'Words first' }).waitFor({ timeout: 5_000 })
  await dropImage('later.png')
  await thumbs.first().waitFor({ timeout: 5_000 })
  await box.fill('Then a picture')
  await box.press('Enter')
  const queuedTexts = () => chat.locator('.chat-sent-card .chat-sent-text').allInnerTexts()
  check('a message with a picture sent while the agent works is queued after the one sent before it',
    await soon(async () => (await queuedTexts()).join(' | ') === 'Words first | Then a picture (1)'), (await queuedTexts()).join(' | '))
  check('its picture goes with it, out of the box', (await thumbs.count()) === 0 && (await box.inputValue()) === '')
  // Taken back, the words and the picture both go back into the box.
  await dropImage('back.png')
  await thumbs.first().waitFor({ timeout: 5_000 })
  await box.fill('Take me back')
  await box.press('Enter')
  const takeBack = chat.locator('.chat-sent-card', { hasText: 'Take me back' })
  await takeBack.waitFor({ timeout: 5_000 })
  await takeBack.getByRole('button', { name: 'Cancel queued message' }).click()
  check('a queued message with a picture taken back puts its words and picture back in the box',
    await soon(async () => (await box.inputValue()) === 'Take me back' && (await thumbs.count()) === 1 && (await takeBack.count()) === 0))
  await thumbs.first().getByRole('button', { name: /^Remove / }).click()
  await box.fill('')
  await page.waitForTimeout(1_000)
  check('nothing queued is handed over while the turn goes on', (await chat.getByText(/^Took in mid-turn:/).count()) === tookInBefore)
  // The turn ends while one is being changed: it waits, with those after it, until that is done.
  const changing = chat.locator('.chat-sent-card').first()
  await changing.getByRole('button', { name: 'Edit', exact: true }).click()
  const changed = changing.getByRole('textbox', { name: 'Edit queued message' })
  await changed.fill('Words first, changed')
  writeFileSync(join(claudeConfig, 'busy-done'), '')
  await page.locator('.pane .tab-status.ts-waiting').waitFor({ timeout: 15_000 })
  await page.waitForTimeout(2_000)
  const keptEdit = await changed.inputValue({ timeout: 1_000 }).catch(() => null)
  check('a queued message being changed is not handed over as the turn ends', keptEdit === 'Words first, changed' && (await chat.getByText(/^Echo: Words first/).count()) === 0, String(keptEdit))
  if (keptEdit !== null) await changing.getByRole('button', { name: 'Save', exact: true }).click()
  const pictureEcho = chat.getByText(/^Echo: .*attachments[\\/]pasted-.*\.png.*Then a picture$/)
  const inOrder = await pictureEcho.waitFor({ timeout: 15_000 }).then(async () => {
    const replies = await chat.locator('.md p').allInnerTexts()
    const words = replies.indexOf('Echo: Words first, changed')
    return words >= 0 && words < replies.findIndex((r) => r.endsWith('Then a picture'))
  }, () => false)
  check('once the turn ends both go, in the order they were sent, the picture by its saved path', inOrder, (await chat.locator('.md p').allInnerTexts()).slice(-3).join(' | '))
  check('and the one taken back never went', (await chat.getByText(/Take me back/).count()) === 0)
  check('nor does anything wait above the box', await chat.locator('.chat-sent-card').waitFor({ state: 'detached', timeout: 5_000 }).then(() => true, () => false))

  await box.fill(rtlMessage)
  const direction = (element) => element.evaluate((el) => getComputedStyle(el).direction)
  check('the composer follows the direction of the text', await direction(box) === 'rtl')
  await box.press('Enter')
  const rtlUser = chat.locator('.chat-user-text', { hasText: rtlMessage })
  const rtlAnswer = chat.locator('.md p', { hasText: 'نعم، استخدم' })
  await rtlAnswer.waitFor({ timeout: 10_000 })
  check('sent text and reply prose are right to left', await direction(rtlUser) === 'rtl' && await direction(rtlAnswer) === 'rtl')
  check('code inside right-to-left prose is left to right', await direction(rtlAnswer.locator('code')) === 'ltr')
  const rtlPasted = rtlUser.locator('..').locator('.chat-pasted')
  await rtlPasted.getByRole('button', { name: /Pasted/ }).click()
  const pastedText = rtlPasted.locator('.chat-pasted-text')
  check('expanded right-to-left pasted text follows its direction',
    await pastedText.evaluate((el) => {
      const style = getComputedStyle(el)
      return style.direction === 'rtl' && style.textAlign === 'start'
    }) && (await pastedText.textContent()) === rtlPaste)
  const rtlBullet = chat.locator('.md ul', { hasText: 'الخيار الأول' })
  const rtlNumbered = chat.locator('.md ol', { hasText: 'ابدأ هنا' })
  check('tight Markdown lists put their markers and content on the right',
    await direction(rtlBullet.locator('li').first()) === 'rtl' &&
    await direction(rtlNumbered.locator('li').first()) === 'rtl' &&
    await rtlBullet.evaluate((list) => getComputedStyle(list).paddingRight === '22px' && getComputedStyle(list).paddingLeft === '0px') &&
    await rtlNumbered.getAttribute('start') === '3')
  await shot('chat-rtl.png')

  // The chat text size setting: standard, or large.
  const proseSize = () => chat.locator('.md p').last().evaluate((el) => getComputedStyle(el).fontSize)
  check('chat text is 13px by default', (await proseSize()) === '13px', await proseSize())
  await page.getByRole('button', { name: 'Settings', exact: true }).click()
  await page.locator('.modal.settings').locator('.settings-nav').getByRole('button', { name: 'Appearance', exact: true }).click()
  await page.getByRole('radiogroup', { name: 'Chat text size' }).getByRole('radio', { name: 'Large' }).click()
  await page.keyboard.press('Escape')
  check('Large makes the chat text larger', (await proseSize()) === '14px', await proseSize())
  check('and spaces its lines more widely', (await chat.locator('.md').last().evaluate((el) => getComputedStyle(el).lineHeight)) === '23.8px')
  check('the message box grows with the larger text instead of scrolling', await box.evaluate((el) => el.scrollHeight <= el.clientHeight + 1))
  await shot('chat-9-large.png')
  await page.getByRole('button', { name: 'Settings', exact: true }).click()
  await page.locator('.modal.settings').locator('.settings-nav').getByRole('button', { name: 'Appearance', exact: true }).click()
  await page.getByRole('radiogroup', { name: 'Chat text size' }).getByRole('radio', { name: 'Standard' }).click()
  await page.keyboard.press('Escape')

  // A diagram in a reply is drawn; one that cannot be drawn shows as its code.
  await showAs('Chat')
  await box.fill('diagram')
  await box.press('Enter')
  const diagramReply = chat.locator('.md', { hasText: 'The flow:' }).last()
  await diagramReply.waitFor({ timeout: 10_000 })
  const drawn = await diagramReply.locator('.diagram svg').first().waitFor({ timeout: 20_000 }).then(() => true, () => false)
  check('a mermaid block in a reply is drawn as a diagram', drawn && (await diagramReply.locator('.diagram').first().innerText()).includes('Start'))
  // Other kinds draw too, under the app's content rules (no eval).
  await page.waitForFunction(() => [...document.querySelectorAll('.chat .md')].find((m) => m.textContent.includes('The flow:'))?.querySelectorAll('.diagram svg').length === 6, null, { timeout: 20_000 }).catch(() => {})
  const kinds = await diagramReply.locator('.diagram svg').evaluateAll((svgs) => svgs.map((s) => s.getAttribute('aria-roledescription')))
  check('sequence, class, state, gantt and pie diagrams are drawn as well', ['sequence', 'class', 'state', 'gantt', 'pie'].every((k) => kinds.some((r) => r?.startsWith(k))), kinds.join(', '))
  check('one that cannot be drawn shows as its code', (await diagramReply.locator('pre', { hasText: 'A -->' }).count()) === 1)
  await diagramReply.locator('.code-block').first().getByRole('button', { name: 'Copy code' }).click()
  check('the copy button copies the diagram’s code, not the picture', (await copiedText()).replace(/\r\n/g, '\n') === 'graph TD\n  A[Start] --> B[Done]', JSON.stringify(await copiedText()))
  await shot('chat-27-diagram.png')
  // The color a box of the first diagram is drawn with, to see the theme change it.
  const boxColor = () =>
    page.evaluate(() => {
      const d = [...document.querySelectorAll('.chat .md')].find((m) => m.textContent.includes('The flow:'))?.querySelector('.diagram .node rect, .diagram .node polygon')
      if (!d) return null
      const s = getComputedStyle(d)
      return `${s.fill} ${s.stroke}`
    })
  const lightBox = await boxColor()

  // Dark theme, for the report.
  await showAs('Chat')
  await page.getByRole('button', { name: 'Settings', exact: true }).click()
  await page.locator('.modal.settings').locator('.settings-nav').getByRole('button', { name: 'Appearance', exact: true }).click()
  await page.getByRole('radio', { name: 'Dark' }).click()
  await page.keyboard.press('Escape')
  await scrollUpUntilDrawn('.md table')
  await chat.locator('.md table').first().waitFor()
  await shot('chat-3-dark.png')
  // Back to the latest, where the diagram is.
  await chat.locator('.chat-list').evaluate((el) => {
    el.scrollTop = el.scrollHeight
    el.dispatchEvent(new Event('scroll'))
  })
  let darkBox = null
  for (let i = 0; i < 40 && (darkBox === null || darkBox === lightBox); i++) {
    await page.waitForTimeout(250)
    darkBox = await boxColor()
  }
  check('the diagram is drawn again in the dark theme, in its colors', lightBox !== null && darkBox !== null && darkBox !== lightBox, `${lightBox} → ${darkBox}`)
  await diagramReply.scrollIntoViewIfNeeded()
  await shot('chat-28-diagram-dark.png')

  // Maths in a reply is typeset; what is not maths, or cannot be typeset, stays as written.
  await box.fill('formula')
  await box.press('Enter')
  const formulaReply = chat.locator('.md', { hasText: 'Energy:' }).last()
  await formulaReply.waitFor({ timeout: 10_000 })
  const typeset = await formulaReply.locator('.math-inline .katex').first().waitFor({ timeout: 20_000 }).then(() => true, () => false)
  check('a $…$ formula in a reply is typeset', typeset)
  check('and one on lines of its own is typeset as a block', (await formulaReply.locator('.math-display .katex-display, .math-display .katex').count()) >= 1)
  const proseText = await formulaReply.innerText()
  check('a cost written with two dollar signs stays as written', proseText.includes('$5 and $10'))
  check('a formula that cannot be typeset shows as written', (await formulaReply.locator('code.math-inline', { hasText: 'frac{a' }).count()) === 1)
  check('code that looks like a formula is not typeset', (await formulaReply.locator('code', { hasText: '$x$' }).count()) === 1 && (await formulaReply.locator('.katex').count()) === 4)
  check('formulas in LaTeX brackets are typeset, in a line and on their own', (await formulaReply.locator('.math-inline .katex').count()) === 2 && (await formulaReply.locator('.math-display .katex').count()) === 2)

  // Folded sections, keys and raised text are drawn; their attributes and other HTML are not.
  await box.fill('folds')
  await box.press('Enter')
  const foldReply = chat.locator('.md', { hasText: 'Folded notes:' }).last()
  await foldReply.locator('details summary').waitFor({ timeout: 10_000 })
  const fold = foldReply.locator('details')
  check('a <details> starts folded, its open and onclick attributes dropped', await fold.evaluate((el) => !el.open && el.attributes.length === 0))
  check('its Markdown is drawn inside', (await fold.locator('li').count()) === 2 && (await fold.locator('li strong').count()) === 1)
  check('keys and raised and lowered text are drawn', (await foldReply.locator('kbd').count()) === 2 && (await foldReply.locator('sub').count()) === 1 && (await foldReply.locator('sup').count()) === 1 && (await foldReply.locator('ins').count()) === 1)
  const foldText = await foldReply.innerText()
  check('other HTML stays as written', foldText.includes('<span>left as written</span>'), foldText)
  await foldReply.scrollIntoViewIfNeeded()
  await shot('chat-29-folds-closed.png')
  await fold.locator('summary').click()
  check('pressing the summary opens it', await fold.evaluate((el) => el.open))
  await shot('chat-30-folds-open.png')
  await fold.locator('summary').click()
  await box.press(process.platform === 'darwin' ? 'Meta+f' : 'Control+f')
  const finder = chat.getByRole('textbox', { name: 'Find in chat' })
  await finder.fill('zebra change')
  const unfolded = await page.waitForFunction(() => [...document.querySelectorAll('.md details')].some((el) => el.open), null, { timeout: 5_000 }).then(() => true, () => false)
  check('a find match inside a folded section opens it', unfolded)
  await finder.press('Escape')

  // The agent renames its session with the oyakata command: when its turn is over, the app
  // also types /rename into Claude Code, so the name messages are addressed to agrees.
  const renames = () => {
    try {
      return readFileSync(join(claudeConfig, 'renames.log'), 'utf8').split('\n').filter(Boolean)
    } catch {
      return []
    }
  }
  await app.evaluate(({ ipcMain }) => {
    globalThis.renamePastes = []
    ipcMain.on('pty:write', (_event, id, data) => {
      const name = id === 's_claude' && /^(?:\x1b\[200~)?\/rename ([^\x1b\r\n]+)/.exec(data)?.[1]
      if (name) globalThis.renamePastes.push(name)
    })
  })
  const renamePastes = async () => {
    // Wait for a reply from main after the renderer's earlier writes before reading them.
    await page.evaluate(() => window.oyakata.claudeNames())
    return app.evaluate(() => globalThis.renamePastes.join('|'))
  }
  const checkRenamePastes = async (message, expected) => {
    const actual = await renamePastes()
    check(message, actual === expected, actual)
  }
  const send = async (text) => {
    await box.fill(text)
    await box.press('Enter')
  }
  const renamedTo = (name, seconds) => soon(() => saved().sessions[0].chosenName === name, seconds * 1000)
  const RENAME_POLL_MS = 7_000
  const pollForRename = () => page.clock.runFor(RENAME_POLL_MS)
  const renameStatus = { ready: 'waiting', draft: 'waiting', menu: 'waiting', busy: 'working', ask: 'needs-approval', settled: 'waiting' }
  const startRenameCase = async (text, state) => {
    const marker = join(claudeConfig, 'rename-case')
    rmSync(marker, { force: true })
    await send(text)
    if (!(await soon(() => existsSync(marker) && readFileSync(marker, 'utf8') === state, 15_000))) {
      throw new Error(`The rename fixture did not reach ${state}`)
    }
    await page.locator(`.pane .tab-status.ts-${renameStatus[state]}`).waitFor({ timeout: 10_000 })
    // The reload for diff settings installed the clock before the renderer started its timers.
    // Advance past the typing guard, then let the rename poll and its delayed Enter both run.
    await page.clock.fastForward(15_000)
    await pollForRename()
  }
  // Ends the turn of the case before, the words of it sent into the agent: from then on only the
  // typing guard (15 seconds, by the page's clock) keeps the name back.
  const settleRenameCase = async (act, expected) => {
    await act()
    const typedAt = await page.evaluate(() => Date.now())
    if (!(await soon(() => readFileSync(join(claudeConfig, 'rename-case'), 'utf8') === 'settled', 15_000))) throw new Error('The rename fixture did not reach settled')
    await page.locator(`.pane .tab-status.ts-${renameStatus.settled}`).waitFor({ timeout: 10_000 })
    await page.clock.runFor(Math.max(0, typedAt + 13_000 - (await page.evaluate(() => Date.now()))))
    await checkRenamePastes('not typed within 13 seconds of something typed there', expected)
    await page.clock.fastForward(5_000)
    await pollForRename()
  }
  const before = renames().length
  await startRenameCase('run: oyakata session rename "Release prep"', 'ready')
  check('a name given with the oyakata command is also sent to Claude Code as /rename', await renamedTo('Release prep', 30), JSON.stringify(saved().sessions[0]))
  check('it is typed once the turn is over', renames().slice(before).join('|') === 'Release prep', renames().join('|'))
  await pollForRename()
  check('and only once', (await renamePastes()) === 'Release prep' && renames().length === before + 1, renames().join('|'))
  check('the tab keeps the name', saved().sessions[0].title === 'Release prep')

  // Never typed over something: words half-typed in the box, a menu of its own, a turn still going.
  await startRenameCase('run-draft: oyakata session rename "Held back"', 'draft')
  await checkRenamePastes('not typed while words are half-typed in its box', 'Release prep')
  await startRenameCase('run-menu: echo menu', 'menu')
  await checkRenamePastes('not typed while a menu of its own is open', 'Release prep')
  await startRenameCase('run-busy: echo busy', 'busy')
  await checkRenamePastes('not typed while the agent works', 'Release prep')
  await settleRenameCase(async () => {
    await send('settle')
    // Typed while the agent works, it is kept by the app: Send now hands it over.
    await box.press(command('Control+Shift+Enter'))
  }, 'Release prep')
  check('typed once the box is empty again and the turn is over', await renamedTo('Held back', 40), renames().join('|'))
  await startRenameCase('run-ask: oyakata session rename "Asked"', 'ask')
  await checkRenamePastes('not typed while the agent waits for an approval', 'Release prep|Held back')
  // Typed while the approval waits, it is kept by the app: the approval is answered, then Send now hands it over.
  await settleRenameCase(async () => {
    await send('settle')
    await chat.locator('.approval').getByRole('button', { name: 'No', exact: true }).click()
    await box.press(command('Control+Shift+Enter'))
  }, 'Release prep|Held back')
  check('typed once the approval is settled', await renamedTo('Asked', 40), renames().join('|'))
  check('each name was typed once', renames().slice(before).join('|') === 'Release prep|Held back|Asked', renames().join('|'))

  // A turn cut off by the app going away (an update, a crash): the agent is resumed and asked
  // to go on. A turn that had finished is left alone.
  await box.fill('busy')
  await box.press('Enter')
  await page.locator('.pane .tab-status.ts-working').waitFor({ timeout: 10_000 })
  const renamesBeforeRestart = renames().length
  await app.close()
  app = await launch()
  page = await app.firstWindow()
  const resumed = page.locator('.chat')
  const asked = await resumed
    .locator('.chat-user-text', { hasText: 'Oyakata restarted while you were working' })
    .waitFor({ timeout: 30_000 })
    .then(() => true, () => false)
  check('an agent cut off by a restart is asked to continue once it is resumed', asked)
  await resumed.getByText(/^Echo: Oyakata restarted while you were working/).waitFor({ timeout: 10_000 })
  await page.locator('.pane .tab-status.ts-waiting').waitFor({ timeout: 10_000 })
  const renamesBeforeSecondRestart = renames().length
  await app.close()
  app = await launch()
  page = await app.firstWindow()
  // The chat shown again, at its end (the replies there are the ones drawn).
  await page.locator('.chat .chat-list .md').last().waitFor({ timeout: 30_000 })
  const restartShownAt = Date.now()
  // Each restart resumes the conversation under the name Claude Code makes up from the folder,
  // though the tab's name was sent before: it is sent again, with nothing typed in this run.
  await soon(() => renames().length > renamesBeforeSecondRestart, 45_000)
  const observeRestartUntil = Math.max(restartShownAt + 4_000, Date.now() + RENAME_POLL_MS)
  // The New session page takes files too: dropped on the page or pasted into its box, shown
  // as in the chat, and given to the agent with the first message.
  const draft = page.locator('.new-page')
  const openDraft = async () => {
    await page.getByRole('button', { name: 'New session', exact: true }).click()
    await draft.waitFor()
    await draft.locator('[aria-label="Folder"] .pick-item').first().click()
  }
  const dropOnDraft = () =>
    page.evaluate((b64) => {
      const drop = new DataTransfer()
      drop.items.add(new File([Uint8Array.from(atob(b64), (c) => c.charCodeAt(0))], 'first.png', { type: 'image/png' }))
      const target = document.querySelector('.new-page .new-scroll')
      target.dispatchEvent(new DragEvent('dragover', { dataTransfer: drop, bubbles: true, cancelable: true }))
      target.dispatchEvent(new DragEvent('drop', { dataTransfer: drop, bubbles: true, cancelable: true }))
    }, PNG)
  const pasteOnDraft = () =>
    page.evaluate((b64) => {
      const paste = new DataTransfer()
      paste.items.add(new File([Uint8Array.from(atob(b64), (c) => c.charCodeAt(0))], '', { type: 'image/png' }))
      document.querySelector('.new-page textarea').dispatchEvent(new ClipboardEvent('paste', { clipboardData: paste, bubbles: true, cancelable: true }))
    }, PNG)
  // Read the first submission from the stand-in for this session. Terminal rows wrap and
  // can lose spaces at the right edge, so the visible echo cannot establish what it got.
  const firstTerminalInput = async (previousSessions) => {
    let input = ''
    await soon(() => {
      const session = saved().sessions.find((s) => !s.draft && !s.chatOnly && s.view !== 'chat' && !previousSessions.has(s.id))
      if (!session) return false
      const receipt = join(claudeConfig, 'first-input-' + session.id)
      if (existsSync(receipt)) input = readFileSync(receipt, 'utf8')
      return !!input
    }, 30_000)
    return input
  }
  const currentSessionIds = () => new Set(saved().sessions.map((s) => s.id))
  const isPastedImage = (path) =>
    dirname(path) === join(userData, 'attachments') &&
    basename(path).startsWith('pasted-') && path.endsWith('.png') &&
    existsSync(path) && readFileSync(path).toString('base64') === PNG

  // A shell takes no files, and says so.
  await openDraft()
  await draft.getByRole('radio', { name: /Shell/ }).click()
  await dropOnDraft()
  const shellNote = draft.locator('.composer-note', { hasText: 'Files cannot be attached to a shell.' })
  check('a shell refuses dropped files, and says so', (await shellNote.waitFor({ timeout: 3_000 }).then(() => true, () => false)) && (await draft.locator('.composer-attachments').count()) === 0)
  await draft.getByRole('radio', { name: /^Claude/ }).click()
  check('and the note goes with another agent', await soon(async () => (await shellNote.count()) === 0))
  await page.locator('.pane', { has: draft }).getByRole('button', { name: 'Cancel' }).click()

  await openDraft()
  await dropOnDraft()
  await pasteOnDraft()
  const draftThumbs = draft.locator('.composer-attachments .attachment')
  const bothShown = await page
    .waitForFunction(() => document.querySelectorAll('.new-page .composer-attachments .attachment img').length === 2, null, { timeout: 5_000 })
    .then(() => true, () => false)
  check('on the New session page, a dropped and a pasted image show as small pictures', bothShown)
  await shot('chat-23-new-session-attachments.png')
  await draftThumbs.nth(1).getByRole('button', { name: /^Remove / }).click()
  check('× takes one out', await soon(async () => (await draftThumbs.count()) === 1))
  await draft.getByRole('textbox').fill('Look at this')
  const startedAt = Date.now()
  await draft.getByRole('button', { name: /Start chat/ }).click()
  // The message shows the moment it is sent, waiting for the agent to start: not an empty chat.
  const firstCard = page.locator('.pane .chat-sent-card', { hasText: 'Look at this' })
  // Shown before the agent has started (still waiting to be sent), rather than within a set time,
  // which a busy computer can use up.
  const firstShown = await firstCard.waitFor({ timeout: 10_000 }).then(() => true, () => false)
  const firstState = await firstCard.locator('.chat-sent-state').innerText().catch(() => '')
  check('the first message shows the moment the chat starts, waiting to be sent', firstShown && /^Sending/.test(firstState), `${firstState || 'not shown'} after ${Date.now() - startedAt}ms`)
  check('with its file counted', (await firstCard.textContent().catch(() => '')).includes('1 attached'), await firstCard.textContent().catch(() => ''))
  const emptyLine = (await page.locator('.pane .chat-empty').textContent().catch(() => '')) ?? ''
  check('and the chat says the agent is starting, not that there are no messages', !emptyLine.includes('No messages yet'), emptyLine)
  await shot('chat-24-first-message-waiting.png')
  // Claude started as a chat runs with no terminal (chat-only.e2e.mjs), where an image goes as
  // data. That it goes to an agent in a terminal by its path is checked with one started there.
  await page.locator('.pane .tab.on', { hasText: 'Look at this' }).waitFor({ timeout: 10_000 })
  const beforeTextAndImage = currentSessionIds()
  await openDraft()
  await pasteOnDraft()
  await draft.locator('.composer-attachments .attachment img').first().waitFor({ timeout: 5_000 })
  const firstText = 'Look at this'
  await draft.getByRole('textbox').fill(firstText)
  await draft.getByRole('button', { name: /Start in the terminal/ }).click()
  const firstGot = await firstTerminalInput(beforeTextAndImage)
  const imagePath = firstGot.endsWith(firstText) ? firstGot.slice(0, -firstText.length).trimEnd() : ''
  check('the image goes to the agent with the first message, by its path', imagePath.endsWith('.png'), firstGot)
  check('and only the one left on the page', isPastedImage(imagePath))

  // Started in the terminal with a file and no words, and right after pasting it, while it
  // is still being saved: it starts once the file is in, and the agent gets the file alone.
  const beforeImageOnly = currentSessionIds()
  await openDraft()
  await pasteOnDraft()
  await draft.getByRole('textbox').press(command('Control+Enter'))
  const alone = await firstTerminalInput(beforeImageOnly)
  check('a file alone, pasted and started in the terminal at once, still reaches the agent', isPastedImage(alone), alone)

  // Run the no-hooks case last so the attachments above can use the already running app.
  // Without hooks the app only guesses from the terminal: an agent at its box may be working, so
  // nothing is typed, though the names differ again (the resumed conversation's made-up name).
  await page.locator('.pane .tab', { hasText: 'Asked' }).click()
  // The app was left running during the attachment checks. Observe at least one more rename
  // poll after the first receipt, as well as the startup window for a duplicate go-on prompt.
  const remaining = observeRestartUntil - Date.now()
  if (remaining > 0) await page.waitForTimeout(remaining)
  await page.locator('.chat .chat-list .md').last().waitFor({ timeout: 10_000 })
  const asks = await page.locator('.chat .chat-user-text', { hasText: 'Oyakata restarted while you were working' }).count()
  check('an agent that had finished is not asked again', asks === 1, String(asks))
  check('the name is sent again to a conversation resumed after a restart', renames().slice(renamesBeforeSecondRestart).join('|') === 'Asked', renames().join('|'))
  check('only the tab\'s name, never another', renames().slice(renamesBeforeRestart).every((r) => r === 'Asked'), renames().join('|'))
  check('the tab keeps its name through the restarts', saved().sessions[0].title === 'Asked', saved().sessions[0].title)
  // /clear: the chat shows at once the /clear and a line saying the context was cleared, and
  // nothing of the old conversation (not it until the next message).
  const shownNow = () => page.locator('.chat .chat-list .md, .chat .chat-user-text').count()
  check('the conversation is shown before /clear', (await shownNow()) > 0)
  const clearBox = page.locator('.chat').getByRole('textbox')
  await clearBox.fill('/clear')
  await clearBox.press('Enter')
  const clearedShown = () => page.evaluate(() => {
    const list = document.querySelector('.chat .chat-list')
    return JSON.stringify({
      said: [...(list?.querySelectorAll('.chat-user-text') ?? [])].map((e) => e.textContent),
      replies: list?.querySelectorAll('.md').length ?? -1,
      lines: [...(list?.querySelectorAll('.chat-compaction') ?? [])].map((e) => e.textContent),
    })
  })
  const onlyCleared = JSON.stringify({ said: ['/clear'], replies: 0, lines: ['Context clearedUndo'] })
  check('/clear shows only the /clear and that the context was cleared, at once', await soon(async () => (await clearedShown()) === onlyCleared, 10_000), await clearedShown())
  const clearedBox = await page.locator('.chat .chat-list .chat-compaction', { hasText: 'Context cleared' }).boundingBox()
  const clearBubble = await page.locator('.chat .chat-list .chat-user', { hasText: '/clear' }).boundingBox()
  check('the line saying so is under the /clear', !!clearedBox && !!clearBubble && clearedBox.y >= clearBubble.y + clearBubble.height - 1, JSON.stringify({ clearedBox, clearBubble }))
  await shot('chat-cleared.png')
  check('and it is saved as cleared', await soon(() => !!saved().sessions[0].clearedAt, 10_000))
  // /resume back to it: the conversation is shown again, not left empty.
  await clearBox.fill('resume the cleared one')
  await clearBox.press('Enter')
  check('/resume after /clear brings the conversation back', await page.waitForFunction(() => document.querySelectorAll('.chat .chat-list .md').length > 0 && ![...document.querySelectorAll('.chat .chat-list .chat-compaction')].some((e) => e.textContent.startsWith('Context cleared')), null, { timeout: 10_000 }).then(() => true, () => false), await clearedShown())
  // Shown a moment before it is saved: closed in between, the app would start a new conversation next.
  check('and it is saved as the conversation to resume', await soon(() => !saved().sessions[0].clearedAt, 10_000))
  await app.close()
  const unhookedFrom = renames().length
  app = await launch({ OYAKATA_STATUS_SOURCE: 'activity' })
  page = await app.firstWindow()
  await page.locator('.pane .tab.on', { hasText: 'Asked' }).waitFor({ timeout: 10_000 })
  // The clock is in place before the page starts its timers, so the app's looks can be brought on.
  await page.clock.install()
  await page.reload()
  await page.locator('.pane .tab.on', { hasText: 'Asked' }).waitFor({ timeout: 10_000 })
  // Wait for the app to see the different name, before its looks at whether to send it, all past
  // the typing guard. (The agent's own screen is not drawn: the pane shows the chat.)
  await waitInPage(page, async (id) => (await window.oyakata.claudeNames()).current.some((name) => name.sessionId === id && name.name === 'oyakata-e2e-f4'),
    saved().sessions[0].vendorSessionId, 20_000)
  await page.clock.fastForward(15_000)
  // Each look may first have to draw the terminal out of sight, which takes a moment of its own.
  for (let i = 0; i < 4; i++) {
    await pollForRename()
    await page.waitForTimeout(300)
  }
  check('nothing is typed into a session whose status is only guessed', renames().length === unhookedFrom, renames().join('|'))
} finally {
  await app.close().catch(() => {})
}

console.log(failed ? `${failed} failed` : 'all passed')
process.exit(failed ? 1 : 0)
