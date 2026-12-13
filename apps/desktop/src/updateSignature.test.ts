import assert from 'node:assert/strict'
import { test } from 'node:test'
import { nameParts, signatureVerdict, signerMatches } from './main/updateSignature.ts'

const subject = 'CN=SignPath Foundation, O=SignPath Foundation, L=Lewes, S=Delaware, C=US'
const file = 'C:\\Users\\me\\AppData\\Local\\oyakata-updater\\pending\\Oyakata-Setup-1.0.0.exe'
const said = (o: object) => JSON.stringify({ status: 'Valid', subject, path: file, ...o })

test('a distinguished name is read into its parts, quoted ones too', () => {
  assert.deepEqual([...nameParts(subject)], [['CN', 'SignPath Foundation'], ['O', 'SignPath Foundation'], ['L', 'Lewes'], ['S', 'Delaware'], ['C', 'US']])
  assert.deepEqual([...nameParts('CN="Maker, Inc.", c=DE')], [['CN', 'Maker, Inc.'], ['C', 'DE']])
})

test('the signer matches a bare name by its CN, a full name by every part', () => {
  assert.equal(signerMatches(subject, ['SignPath Foundation']), true)
  assert.equal(signerMatches(subject, ['CN=SignPath Foundation, C=US']), true)
  assert.equal(signerMatches(subject, ['Someone Else', 'SignPath Foundation']), true)
  assert.equal(signerMatches(subject, ['SignPath']), false)
  assert.equal(signerMatches(subject, ['CN=SignPath Foundation, C=DE']), false)
  assert.equal(signerMatches('CN=Someone Else, O=SignPath Foundation', ['SignPath Foundation']), false)
  assert.equal(signerMatches('', ['SignPath Foundation']), false)
})

test('only a valid signature by a named signer lets the update install', () => {
  const names = ['SignPath Foundation']
  assert.equal(signatureVerdict(said({}), file, names), null)
  assert.equal(signatureVerdict(said({ path: file.toUpperCase() }), file, names), null)
  assert.match(signatureVerdict(said({ status: 'NotSigned', subject: '' }), file, names) ?? '', /not validly signed \(NotSigned\)/)
  assert.match(signatureVerdict(said({ status: 'HashMismatch' }), file, names) ?? '', /HashMismatch/)
  assert.match(signatureVerdict(said({ subject: 'CN=Someone Else' }), file, names) ?? '', /signed by CN=Someone Else/)
  assert.match(signatureVerdict(said({ path: 'C:\\other.exe' }), file, names) ?? '', /another file/)
})

test('an answer that cannot be read refuses the update', () => {
  for (const out of ['', 'not json', 'Get-AuthenticodeSignature : not found']) {
    assert.match(signatureVerdict(out, file, ['SignPath Foundation']) ?? '', /could not be read/)
  }
  assert.match(signatureVerdict('{}', file, ['SignPath Foundation']) ?? '', /not validly signed/)
})
