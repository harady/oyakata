// How a release is made (release.yml): the checks before the draft (scripts/release-draft.mjs), and
// that the workflow goes by their one answer.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { load } from 'js-yaml'

interface Asked { version: string; tag: string; commit: string }
interface Found { packageVersion: string; onMain: boolean; tagged: boolean; releases: { draft: boolean; target: string }[] }
const { releaseAsked, draftToUse } = (await import(new URL('../../../scripts/release-draft.mjs', import.meta.url).href)) as {
  releaseAsked: (asked: { version?: string; commit?: string; ref?: string }) => Asked | null
  draftToUse: (asked: Asked, found: Found) => 'make' | 'use'
}

const commit = '0123456789abcdef0123456789abcdef01234567'
const other = 'f'.repeat(40)
const main = 'refs/heads/main'
const asked: Asked = { version: '0.1.9', tag: 'v0.1.9', commit }
const found: Found = { packageVersion: '0.1.9', onMain: true, tagged: false, releases: [] }

test('a run with a version and a commit is a release; with neither it only builds', () => {
  assert.deepEqual(releaseAsked({ version: '0.1.9', commit, ref: main }), asked)
  assert.equal(releaseAsked({ version: '', commit: '', ref: 'refs/heads/some-fix' }), null)
  assert.equal(releaseAsked({}), null)
})

test('a version or commit not in its whole form, or one without the other, stops the run', () => {
  for (const version of ['v0.1.9', '0.1', '0.1.9-beta', '0.1.9\n', '0.1.9; true', ''])
    assert.throws(() => releaseAsked({ version, commit, ref: main }), /The version must be/, JSON.stringify(version))
  for (const c of ['', 'main', commit.slice(0, 9), `${commit}\n`, commit.toUpperCase()])
    assert.throws(() => releaseAsked({ version: '0.1.9', commit: c, ref: main }), /The commit must be/, JSON.stringify(c))
  assert.throws(() => releaseAsked({ version: '0.1.9', commit, ref: 'refs/heads/some-fix' }), /run from main/)
})

test('the draft is made once, and used again by a run for the same commit', () => {
  assert.equal(draftToUse(asked, found), 'make')
  assert.equal(draftToUse(asked, { ...found, releases: [{ draft: true, target: commit }] }), 'use')
  assert.throws(() => draftToUse(asked, { ...found, releases: [{ draft: true, target: other }] }), /is for f+, not 0123/)
  assert.throws(() => draftToUse(asked, { ...found, releases: [{ draft: true, target: commit }, { draft: true, target: commit }] }), /2 drafts/)
})

test('nothing is drafted for a commit off main, another version, a tag already there or a published version', () => {
  assert.throws(() => draftToUse(asked, { ...found, onMain: false }), /not on main/)
  assert.throws(() => draftToUse(asked, { ...found, packageVersion: '0.1.8' }), /says 0\.1\.8/)
  assert.throws(() => draftToUse(asked, { ...found, tagged: true }), /tag v0\.1\.9 is there already/)
  assert.throws(() => draftToUse(asked, { ...found, tagged: true, releases: [{ draft: false, target: commit }] }), /published already/)
})

interface Step { name?: string; if?: string; uses?: string; with?: Record<string, unknown>; env?: Record<string, string> }
interface Workflow { on: object; concurrency: { group: string }; jobs: { draft: { outputs: object }; build: { needs: string; environment: string; steps: Step[] } } }

test('the workflow starts only by hand, and that answer alone tells a release from a build to look at', () => {
  const text = readFileSync(new URL('../../../.github/workflows/release.yml', import.meta.url), 'utf8')
  // A tag, or how the run was started, says nothing any more.
  assert.doesNotMatch(text, /github\.event|GITHUB_EVENT|github\.ref_name|GITHUB_REF_NAME/)
  const { on, concurrency, jobs } = load(text) as Workflow
  assert.deepEqual(Object.keys(on), ['workflow_dispatch'])
  assert.match(concurrency.group, /inputs\.version/)
  assert.deepEqual(Object.keys(jobs.draft.outputs), ['publish', 'version', 'tag', 'commit'])
  assert.equal(jobs.build.needs, 'draft')

  const { steps } = jobs.build
  const named = (name: string) => steps.find((s) => s.name === name)
  const forRelease = "needs.draft.outputs.publish == 'true'"
  assert.equal(jobs.build.environment, `\${{ ${forRelease} && 'release' || '' }}`)
  const mac = named('Build, sign, notarize and publish macOS')
  assert.ok(mac && mac.if?.includes(forRelease))
  assert.equal(mac.env?.CSC_LINK, '${{ secrets.MAC_CERTS }}')
  assert.equal(mac.env?.CSC_KEY_PASSWORD, '${{ secrets.MAC_CERTS_PASSWORD }}')
  for (const key of ['APPLE_ID', 'APPLE_APP_SPECIFIC_PASSWORD', 'APPLE_TEAM_ID'])
    assert.equal(mac.env?.[key], `\${{ secrets.${key} }}`)
  assert.ok(named('Sign Windows through SignPath?')?.if?.includes(forRelease))
  // Whatever is given a secret is for a release alone: by the step's condition, by that of the
  // SignPath step before it, or value by value (Windows on Arm, which does both).
  for (const step of steps.filter((s) => s.name !== 'Skip a system not chosen')) {
    if (step.if?.includes(forRelease) || step.if?.includes("steps.signpath.outputs.on == 'true'")) continue
    for (const value of Object.values({ ...step.env, ...step.with }).filter((v) => String(v).includes('secrets.')))
      assert.ok(String(value).includes(`${forRelease} && secrets.`), `${step.name}: ${value}`)
  }
  assert.equal(named('Build and publish Windows on Arm')?.env?.PUBLISH, `\${{ ${forRelease} && 'always' || 'never' }}`)
  const onlyBuilds = steps.filter((s) => s.if?.includes("needs.draft.outputs.publish != 'true'"))
  assert.deepEqual(onlyBuilds.map((s) => s.name ?? s.uses?.split('@')[0]), ['Build only', 'actions/upload-artifact'])
  const checkout = steps.find((s) => s.uses?.startsWith('actions/checkout@'))
  assert.equal(checkout?.with?.ref, '${{ needs.draft.outputs.commit || github.sha }}')
})
