import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { acpImageAddresses, grokImageAddress, grokImageNamed, imagesWritten, serveChatImage, setChatImageFolder } from './main/chatImages.ts'

// The images of an agent run over ACP: one it made is shown from the file it saved it to, one it read from the app's own copy.

const PNG = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg=='
const CONVERSATION = '01a14fa6-d6cd-7173-9619-11dc95cecb5f'
const PROJECT = 'C%3A%5Cwork%5Cproject'

test('an image Grok made is shown from its own file; a file elsewhere, or a path that leaves the folder, is not', async () => {
  const home = mkdtempSync(join(tmpdir(), 'oyakata-grok-'))
  const was = process.env.GROK_HOME
  process.env.GROK_HOME = home
  try {
    const folder = join(home, 'sessions', PROJECT, CONVERSATION, 'images')
    mkdirSync(folder, { recursive: true })
    writeFileSync(join(folder, '1.jpg'), Buffer.from(PNG, 'base64'))
    const address = grokImageAddress(join(folder, '1.jpg'))
    assert.equal(address, `oyakata-image://grok/${encodeURIComponent(PROJECT)}/${CONVERSATION}/1.jpg`)
    const answer = await serveChatImage(address!)
    assert.equal(answer.status, 200)
    assert.equal(answer.headers.get('content-type'), 'image/jpeg')
    assert.deepEqual(Buffer.from(await answer.arrayBuffer()), Buffer.from(PNG, 'base64'))
    for (const origin of ['oyakata-app://desktop', 'oyakata-app://other', 'file://', 'null', 'https://example.com']) {
      const image = await serveChatImage(address, origin)
      assert.equal(image.headers.get('access-control-allow-origin'), origin === 'oyakata-app://desktop' ? origin : null)
    }
    // Not there; not an image; not in a conversation's images; not in Grok's folder at all.
    assert.equal(grokImageAddress(join(folder, '2.jpg')), null)
    writeFileSync(join(folder, 'notes.txt'), 'x')
    assert.equal(grokImageAddress(join(folder, 'notes.txt')), null)
    assert.equal(grokImageAddress(join(home, 'sessions', PROJECT, CONVERSATION, '1.jpg')), null)
    assert.equal(grokImageAddress(join(tmpdir(), '1.jpg')), null)
    assert.equal(grokImageAddress(''), null)
    // An address that climbs out of the folder is refused.
    for (const bad of ['oyakata-image://grok/..%2F..%2F/x/1.jpg', `oyakata-image://grok/${encodeURIComponent(PROJECT)}/..%2F${CONVERSATION}/1.jpg`, `oyakata-image://grok/${encodeURIComponent(PROJECT)}/${CONVERSATION}/..%2F1.jpg`]) {
      assert.equal((await serveChatImage(bad)).status, 404, bad)
    }
  } finally {
    if (was === undefined) delete process.env.GROK_HOME
    else process.env.GROK_HOME = was
    rmSync(home, { recursive: true, force: true })
  }
})

test('the addresses of a tool’s images: the files it saved them to first, then the data it returned, kept in a file of the app’s own', async () => {
  const home = mkdtempSync(join(tmpdir(), 'oyakata-grok-'))
  const was = process.env.GROK_HOME
  process.env.GROK_HOME = home
  try {
    setChatImageFolder(join(home, 'chat-images'))
    const folder = join(home, 'sessions', PROJECT, CONVERSATION, 'images')
    mkdirSync(folder, { recursive: true })
    writeFileSync(join(folder, '1.jpg'), Buffer.from(PNG, 'base64'))
    const addresses = acpImageAddresses([join(folder, '1.jpg'), join(folder, 'gone.jpg')], [`data:image/png;base64,${PNG}`, 'data:text/html;base64,AAAA'])
    assert.equal(addresses.length, 2)
    assert.match(addresses[0]!, /^oyakata-image:\/\/grok\//)
    assert.match(addresses[1]!, /^oyakata-image:\/\/chat\/[0-9a-f]{64}\.png$/)
    await imagesWritten()
    assert.equal((await serveChatImage(addresses[1]!)).status, 200)
    assert.deepEqual(acpImageAddresses(undefined, undefined), [])
  } finally {
    if (was === undefined) delete process.env.GROK_HOME
    else process.env.GROK_HOME = was
    rmSync(home, { recursive: true, force: true })
  }
})

test('an image a Grok reply names is found in its conversation’s own images, and nowhere else', () => {
  const home = mkdtempSync(join(tmpdir(), 'oyakata-grok-'))
  const was = process.env.GROK_HOME
  process.env.GROK_HOME = home
  try {
    const folder = join(home, 'sessions', PROJECT, CONVERSATION, 'images')
    mkdirSync(folder, { recursive: true })
    writeFileSync(join(folder, 'portrait.jpg'), Buffer.from(PNG, 'base64'))
    assert.equal(grokImageNamed(CONVERSATION, 'portrait.jpg'), `oyakata-image://grok/${encodeURIComponent(PROJECT)}/${CONVERSATION}/portrait.jpg`)
    assert.equal(grokImageNamed(CONVERSATION, 'other.jpg'), null)
    assert.equal(grokImageNamed('01a14fa6-0000-7173-9619-11dc95cecb5f', 'portrait.jpg'), null)
    assert.equal(grokImageNamed(CONVERSATION, '../portrait.jpg'), null)
    assert.equal(grokImageNamed('..', 'portrait.jpg'), null)
  } finally {
    if (was === undefined) delete process.env.GROK_HOME
    else process.env.GROK_HOME = was
    rmSync(home, { recursive: true, force: true })
  }
})
