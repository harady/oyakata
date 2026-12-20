import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import { collectionBlock } from './main/telemetry/policy.ts'

const read = (path: string) => readFileSync(new URL(path, import.meta.url), 'utf8')
const name = 'OYAKATA_POSTHOG_PROJECT_TOKEN'

test('only the builds that publish a release are given the usage token', () => {
  const workflow = read('../../../.github/workflows/release.yml')
  const passed = `${name}: \${{ secrets.${name} }}`
  // Each step, from its name to the next: the token goes only to the release builds (the Windows
  // one signed through SignPath, the macOS one and the others), never to a build made only to look at.
  const steps = workflow.split(/\n\s+- name: /).slice(1)
  const given = steps.filter((s) => s.includes(passed)).map((s) => s.split(/\r?\n/)[0])
  assert.deepEqual(given, ['Build Windows to be signed', 'Build and publish', 'Build, sign, notarize and publish macOS', 'Build the Linux files for a release'])
  assert.equal(workflow.split(passed).length, 5)
  // The Windows on Arm build both publishes and only builds, in one step: only when publishing.
  const whenPublishing = `${name}: \${{ needs.draft.outputs.publish == 'true' && secrets.${name} || '' }}`
  assert.deepEqual(steps.filter((s) => s.includes(whenPublishing)).map((s) => s.split(/\r?\n/)[0]), ['Build and publish Windows on Arm'])
})

test('a build with no secret, which gives an empty or blank value, sends nothing', () => {
  // The build takes the value trimmed, and nothing when it is not set.
  assert.ok(read('../electron.vite.config.ts').includes(`process.env.${name}?.trim() ?? ''`))
  for (const value of [undefined, '', '  \n']) assert.equal(collectionBlock(true, value?.trim() ?? '', {}), 'build')
})
