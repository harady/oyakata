// The check before a signed macOS build (scripts/notary-check.cjs): it stops the build unless
// electron-builder will be able to notarize what it signs.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { createRequire } from 'node:module'

const { problem } = createRequire(import.meta.url)('../scripts/notary-check.cjs') as {
  problem: (env: Record<string, string | undefined>, platform: string) => string | null
}

test('a signed macOS build is made on a Mac only', () => {
  assert.match(problem({ APPLE_KEYCHAIN_PROFILE: 'p' }, 'win32') ?? '', /on a Mac/)
})

test('without credentials it is stopped', () => {
  assert.match(problem({}, 'darwin') ?? '', /store-credentials/)
})

test('a keychain profile alone is enough', () => {
  assert.equal(problem({ APPLE_KEYCHAIN_PROFILE: 'p' }, 'darwin'), null)
})

test('an Apple ID needs its password and team, and the missing ones are named without any value', () => {
  const said = problem({ APPLE_ID: 'someone@example.com' }, 'darwin') ?? ''
  assert.match(said, /APPLE_APP_SPECIFIC_PASSWORD, APPLE_TEAM_ID/)
  assert.doesNotMatch(said, /someone@example\.com/)
  assert.match(problem({ APPLE_APP_SPECIFIC_PASSWORD: 'x', APPLE_TEAM_ID: 't' }, 'darwin') ?? '', /needs APPLE_ID\./)
  assert.equal(problem({ APPLE_ID: 'a', APPLE_APP_SPECIFIC_PASSWORD: 'x', APPLE_TEAM_ID: 't' }, 'darwin'), null)
})

test('an API key needs its key ID and issuer', () => {
  assert.match(problem({ APPLE_API_KEY: '/k.p8' }, 'darwin') ?? '', /APPLE_API_KEY_ID, APPLE_API_ISSUER/)
  assert.equal(problem({ APPLE_API_KEY: '/k.p8', APPLE_API_KEY_ID: 'i', APPLE_API_ISSUER: 's' }, 'darwin'), null)
})

test('a part of an Apple ID is used before a whole profile, as electron-builder picks it', () => {
  assert.match(problem({ APPLE_ID: 'a', APPLE_KEYCHAIN_PROFILE: 'p' }, 'darwin') ?? '', /Apple ID/)
  // A team ID alone does not pick the Apple ID.
  assert.equal(problem({ APPLE_TEAM_ID: 't', APPLE_KEYCHAIN_PROFILE: 'p' }, 'darwin'), null)
})
