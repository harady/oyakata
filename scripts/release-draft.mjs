// The first step of a release (.github/workflows/release.yml): checks what is asked for and makes
// the draft GitHub Release that the builds add their files to.
//
// It alone decides whether a run publishes: with a version it writes publish=true with the tag and
// the commit, with none publish=false, and everything in the workflow goes by that one answer.
//
// The draft is made for a commit, with no tag. GitHub makes the tag when the draft is published, at
// that commit. A tag pushed first would stand at the top of the releases feed while the files are
// still being built, and an installed copy that checks in those minutes finds nothing to download.
//
//   VERSION=0.1.9 COMMIT=<40 characters> GH_REPO=<owner/name> GH_TOKEN=<token> node scripts/release-draft.mjs

import { execFileSync } from 'node:child_process'
import { appendFileSync } from 'node:fs'
import { pathToFileURL } from 'node:url'

/**
 * What the run was asked to release: null for one that only builds. Throws when it makes no sense.
 * @param {{ version?: string, commit?: string, ref?: string }} asked
 */
export function releaseAsked({ version = '', commit = '', ref = '' }) {
  if (!version && !commit) return null
  if (!/^\d+\.\d+\.\d+$/.test(version)) throw new Error(`The version must be three numbers, such as 0.1.9, not "${version}"`)
  if (!/^[0-9a-f]{40}$/.test(commit)) throw new Error(`The commit must be given in full, 40 characters, not "${commit}"`)
  if (ref !== 'refs/heads/main') throw new Error(`A release is run from main, not from ${ref}`)
  return { version, tag: `v${version}`, commit }
}

/**
 * Whether the draft is still to be made ('make') or one from an earlier try is there ('use').
 * Throws when this version cannot be released from this commit.
 * @param {{ version: string, tag: string, commit: string }} asked
 * @param {{ packageVersion: string, onMain: boolean, tagged: boolean, releases: { draft: boolean, target: string }[] }} found
 */
export function draftToUse({ version, tag, commit }, { packageVersion, onMain, tagged, releases }) {
  if (!onMain) throw new Error(`${commit} is not on main`)
  if (packageVersion !== version) throw new Error(`apps/desktop/package.json says ${packageVersion} at ${commit}, not ${version}`)
  if (releases.some((release) => !release.draft)) throw new Error(`${tag} is published already`)
  if (tagged) throw new Error(`The tag ${tag} is there already: GitHub makes it when the draft is published`)
  if (releases.length > 1) throw new Error(`There are ${releases.length} drafts for ${tag}: delete all but one`)
  if (!releases.length) return 'make'
  if (releases[0].target !== commit) throw new Error(`The draft for ${tag} is for ${releases[0].target}, not ${commit}: delete it to start over`)
  return 'use'
}

// What gh says when it fails is in the error's message.
const gh = (...args) => execFileSync('gh', args, { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true }).trim()

function run() {
  const asked = releaseAsked({ version: process.env.VERSION, commit: process.env.COMMIT, ref: process.env.GITHUB_REF })
  const say = (name, value) => appendFileSync(process.env.GITHUB_OUTPUT ?? 1, `${name}=${value}\n`)
  if (!asked) {
    console.log('No version: this run only builds.')
    say('publish', 'false')
    return
  }
  const { tag, commit } = asked
  const repo = `repos/${process.env.GH_REPO}`
  const status = gh('api', `${repo}/compare/${commit}...main`, '--jq', '.status')
  const draft = draftToUse(asked, {
    onMain: status === 'ahead' || status === 'identical',
    packageVersion: JSON.parse(gh('api', `${repo}/contents/apps/desktop/package.json?ref=${commit}`, '-H', 'Accept: application/vnd.github.raw+json')).version,
    // Every tag that begins so, v0.1.10 for v0.1.1 too.
    tagged: gh('api', `${repo}/git/matching-refs/tags/${tag}`, '--jq', '.[].ref').split('\n').includes(`refs/tags/${tag}`),
    // The list has the drafts too, which asking for one by its tag does not find.
    releases: gh('api', '--paginate', `${repo}/releases?per_page=100`, '--jq', '.[] | {tag: .tag_name, draft, target: .target_commitish} | tojson')
      .split('\n')
      .filter(Boolean)
      .map((line) => JSON.parse(line))
      .filter((release) => release.tag === tag),
  })
  if (draft === 'make') console.log(gh('release', 'create', tag, '--draft', '--target', commit, '--title', asked.version, '--notes', ''))
  console.log(`${draft === 'make' ? 'Made' : 'Found'} the draft for ${tag}, at ${commit}.`)
  say('publish', 'true')
  say('version', asked.version)
  say('tag', tag)
  say('commit', commit)
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
  try {
    run()
  } catch (err) {
    console.error(err.message)
    process.exit(1)
  }
}
