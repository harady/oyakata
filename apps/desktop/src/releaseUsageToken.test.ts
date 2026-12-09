import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import { collectionBlock } from './main/telemetry/policy.ts'

const read = (path: string) => readFileSync(new URL(path, import.meta.url), 'utf8')
const name = 'OYAKATA_POSTHOG_PROJECT_TOKEN'

test('only the build that publishes a release is given the usage token', () => {
  const workflow = read('../../../.github/workflows/release.yml')
  const passed = `${name}: \${{ secrets.${name} }}`
  const publish = workflow.slice(workflow.indexOf('- name: Build and publish'), workflow.indexOf('- name: Build only'))
  assert.ok(publish.includes(passed))
  assert.equal(workflow.split(passed).length, 2)
})

test('a build with no secret, which gives an empty or blank value, sends nothing', () => {
  // The build takes the value trimmed, and nothing when it is not set.
  assert.ok(read('../electron.vite.config.ts').includes(`process.env.${name}?.trim() ?? ''`))
  for (const value of [undefined, '', '  \n']) assert.equal(collectionBlock(true, value?.trim() ?? '', {}), 'build')
})
