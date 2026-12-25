import { test } from 'node:test'
import assert from 'node:assert/strict'
import { chmodSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { delimiter, join } from 'node:path'
import { lookupLine, readLookup } from './main/programLookup.ts'
import { spawnHidden } from './shared/hiddenChild.ts'

test("a program found only as an editor's launcher is marked as one", async () => {
  const dir = mkdtempSync(join(tmpdir(), 'oyakata-lookup-'))
  try {
    const windows = process.platform === 'win32'
    const put = (folder: string, name: string) => {
      mkdirSync(join(dir, folder), { recursive: true })
      const file = join(dir, folder, windows ? `${name}.cmd` : name)
      writeFileSync(file, windows ? '@exit /b 0\r\n' : '#!/bin/sh\n')
      chmodSync(file, 0o755)
    }
    put('copilot-shim', 'copilot')
    put('bin', 'agent')
    const env: NodeJS.ProcessEnv = Object.fromEntries(Object.entries(process.env).filter(([key]) => key.toUpperCase() !== 'PATH'))
    env.PATH = [join(dir, 'copilot-shim'), join(dir, 'bin')].join(delimiter)
    // A command of a module is no agent: looking through the modules is what takes PowerShell seconds.
    mkdirSync(join(dir, 'modules', 'HasOne'), { recursive: true })
    writeFileSync(join(dir, 'modules', 'HasOne', 'HasOne.psm1'), 'function only-in-a-module { }\n')
    env.PSModulePath = [join(dir, 'modules'), env.PSModulePath].filter(Boolean).join(delimiter)
    const names = ['agent', 'copilot', 'not-installed-here', 'only-in-a-module']
    // As a person's profile may have it: what is not there must not take the answer of the name before.
    for (const profile of windows ? ['', 'Set-StrictMode -Version 3.0; '] : ['']) {
      const [file, args] = windows
        ? [join(process.env.SystemRoot!, 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe'), ['-NoLogo', '-NoProfile', '-NonInteractive', '-Command', profile + lookupLine(names)]]
        : ['/bin/sh', ['-c', lookupLine(names)]]
      const output = await new Promise<string>((resolve, reject) => {
        let text = ''
        const child = spawnHidden(file, args, { stdio: ['ignore', 'pipe', 'ignore'], env })
        child.stdout?.on('data', (chunk: Buffer) => (text += chunk.toString('utf8')))
        child.on('error', reject)
        child.on('close', () => resolve(text))
      })
      assert.deepEqual(readLookup(output, names), [
        { name: 'agent', shim: false },
        { name: 'copilot', shim: true },
      ], profile)
    }
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})
