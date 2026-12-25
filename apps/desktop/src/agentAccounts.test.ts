// An agent run for a session has that session's account, from wherever in the app it is run. What it is
// run with is made in one place: main/agentHere.ts, and vendorStart for a session itself. This keeps it
// so: every start of a program in the main process, every use of an agent's usual account and every
// place that makes a session is listed here, with the account it has. A new one that is not listed fails:
// give it the account of the session it is for, then list it.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readdirSync, readFileSync } from 'node:fs'
import { join, sep } from 'node:path'

/** Files of the main process that start agents: how many starts are in each, and the account they have. */
const AGENTS: Record<string, { starts: number; account: string }> = {
  'acpCopy.ts': { starts: 1, account: "the session's: given by ipc/streamIpc.ts" },
  'acpHistory.ts': { starts: 1, account: 'agentHere' },
  'agentCheck.ts': { starts: 2, account: 'the one asked about (accountEnv); none for a version or an update' },
  'agyUsage.ts': { starts: 3, account: 'an agent with no accounts here' },
  'ask.ts': { starts: 1, account: 'agentHere' },
  'claudeUsage.ts': { starts: 2, account: 'the one whose usage is read' },
  'claudeVersion.ts': { starts: 1, account: "the session's: its whole environment is given" },
  'codexMcp.ts': { starts: 1, account: 'given by ipc/agentToolsIpc.ts' },
  'copilotUsage.ts': { starts: 1, account: 'an agent with no accounts here' },
  'draftAgent.ts': { starts: 1, account: "the session's: given by changesDraft.ts" },
  'ipc/filesBeforeIpc.ts': { starts: 1, account: "the session's: the page gives what the session started with" },
  'ipc/historyIpc.ts': { starts: 1, account: 'the one whose folder holds the conversation' },
  'ipc/streamIpc.ts': { starts: 1, account: 'agentHere' },
  'lookAround.ts': { starts: 2, account: 'agentHere' },
  'mcpManage.ts': { starts: 1, account: 'given by ipc/agentToolsIpc.ts' },
  'memoryTidy.ts': { starts: 1, account: 'agentHere' },
  'moveHere.ts': { starts: 1, account: 'agentHere' },
  'sessionRuntime.ts': { starts: 1, account: "the session's: what it starts with is in its request" },
  'usage.ts': { starts: 1, account: 'the one whose usage is read' },
  'workLocation.ts': { starts: 1, account: "the session's (vendorEnv)" },
}

/** Files of the main process that start other programs only, or whatever they are given. */
const OTHERS = [
  'agentPace.ts', 'archiveRun.ts', 'claudeOpenElsewhere.ts', 'consoleEnd.ts', 'fileClipboard.ts', 'gitCloneStart.ts', 'gitRun.ts', 'hiddenRun.ts',
  'hostFiles.ts', 'loginShellEnv.ts', 'machineBack.ts', 'machineStart.ts', 'mobile.ts', 'probeProgram.ts', 'processUsage.ts', 'pullRequests.ts',
  'scheduledTasks.ts', 'sessionHost.ts', 'shellLaunch.ts', 'sideProgram.ts', 'updateSignature.ts', 'windowsPath.ts', 'wslDistributions.ts', 'wslHold.ts',
]

/** Where an agent has its usual account whatever session is there: how often in each file, and why. */
const USUAL: Record<string, { uses: number; why: string }> = {
  'acpHistory.ts': { uses: 1, why: 'agents with no accounts here' },
  'ipc/agentToolsIpc.ts': { uses: 2, why: 'the MCP servers listed for a folder, not for a session' },
  'lookAround.ts': { uses: 1, why: 'a bot has no account of its own' },
  'memoryTidy.ts': { uses: 1, why: 'a bot has no account of its own' },
  'moveHere.ts': { uses: 1, why: 'a conversation come from another machine, whose account it had there' },
  'workLocation.ts': { uses: 1, why: 'the same conversation, asked about before it comes' },
}

/** Functions that make a session and give it no account, and why. */
const WITHOUT: Record<string, string> = {
  'index.ts addSession': 'what the tests make sessions with',
  'index.ts shellBeside': 'a shell',
  'botState.ts withBotHomeSession': 'a bot has no account of its own',
}

/** Each source file under `dir` (no tests), by its path from there, without the comments on lines of their own. */
function sources(dir: string): [name: string, text: string][] {
  return readdirSync(dir, { recursive: true, withFileTypes: true })
    .filter((d) => d.isFile() && /\.tsx?$/.test(d.name) && !/\.test\.tsx?$/.test(d.name))
    .map((d) => join(d.parentPath, d.name))
    .map((file) => [file.slice(dir.length + 1).split(sep).join('/'), readFileSync(file, 'utf8').replace(/^\s*(\/\/|\/?\*).*$/gm, '')])
}

const main = sources(join(import.meta.dirname, 'main'))

/** How often `what` is in each file that has it. */
const uses = (what: RegExp) => Object.fromEntries(main.map(([name, text]) => [name, [...text.matchAll(what)].length] as const).filter(([, n]) => n))

test('every start of an agent says which account it has', () => {
  // Not where one of these is declared. `probe(program`: probeProgram.ts's, another function has its name.
  const starts = uses(/(?<!function )\b(?:(?:runHidden|spawnHidden|spawnSyncHidden|execFileHidden|sideProgramHere|runClaudeOnce|startCodexServer)\(|probe\(program\b)/g)
  assert.deepEqual(Object.keys(starts).filter((name) => !AGENTS[name] && !OTHERS.includes(name)), [], 'a file starts programs and is not listed')
  assert.deepEqual([...Object.keys(AGENTS), ...OTHERS].filter((name) => !starts[name]), [], 'a file listed starts nothing any more')
  for (const [name, { starts: listed, account }] of Object.entries(AGENTS)) {
    assert.equal(starts[name], listed, `the starts in ${name}`)
    if (account === 'agentHere') assert.match(main.find(([file]) => file === name)![1], /\bagentHere\(/, `${name} runs its agent with agentHere`)
  }
})

test('an agent has its usual account only where it is said why', () => {
  assert.deepEqual(uses(/\b(?:agentHere|vendorEnv)\([^\n]*?, (?:null|undefined)[,)]/g), Object.fromEntries(Object.entries(USUAL).map(([name, { uses: n }]) => [name, n])))
})

test('every session made is given an account, or it is said why not', () => {
  const core = sources(join(import.meta.dirname, '..', '..', '..', 'packages', 'core', 'src'))
  const makers = core.flatMap(([file, text]) =>
    text
      .split(/^(?=(?:export |async )*function )/m)
      .filter((made) => /: Session = \{(?!\s*\.\.\.)/.test(made))
      .map((made) => ({ name: `${file} ${/function (\w+)/.exec(made)?.[1]}`, account: /\baccount\b/.test(made) })),
  )
  assert.ok(makers.length > 5, 'they are found')
  assert.deepEqual(makers.filter((m) => !m.account).map((m) => m.name).sort(), Object.keys(WITHOUT).sort())
})
