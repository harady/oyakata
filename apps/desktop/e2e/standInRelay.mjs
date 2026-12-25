// A stand-in relay for the phone checks: the smallest WebSocket server that does (text frames, as
// the computer sends). It keeps what each computer sent and sends it what the check says. With
// `serve`, which answers plain requests (the phone's page), it also passes a phone's frames to the
// computer and back, as the real one does; else the phone's side is the check's own.

import { createHash } from 'node:crypto'
import { createServer } from 'node:http'

export async function standInRelay(serve, allowPhone = () => true, allowComputer = () => true) {
  const computers = []
  const phones = []
  const now = { silent: false }
  const relay = createServer((req, res) => (serve ? serve(req, res) : res.writeHead(404).end()))
  relay.on('upgrade', (req, socket) => {
    if (req.url.startsWith('/v1/pc/') && !allowComputer()) return socket.destroy()
    if (req.url.startsWith('/v1/phone/') && !allowPhone()) return socket.destroy()
    const accept = createHash('sha1').update(`${req.headers['sec-websocket-key']}258EAFA5-E914-47DA-95CA-C5AB0DC85B11`).digest('base64')
    socket.write(`HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Accept: ${accept}\r\n\r\n`)
    // `texts` are those not yet read; `all`, everything the computer sent.
    const computer = { path: req.url, headers: req.headers, texts: [], all: [], closed: false }
    const frame = (op, payload) => {
      const n = payload.length
      const head = n < 126 ? Buffer.from([0x80 | op, n]) : n < 65536 ? Buffer.from([0x80 | op, 126, n >> 8, n & 255]) : Buffer.concat([Buffer.from([0x80 | op, 127]), Buffer.from(BigInt(n).toString(16).padStart(16, '0'), 'hex')])
      if (!socket.destroyed) socket.write(Buffer.concat([head, payload]))
    }
    computer.send = (text) => frame(1, Buffer.from(text))
    /** Cuts it off without a word, as a lost network does at its end. */
    computer.cut = () => socket.destroy()
    let buffer = Buffer.alloc(0)
    socket.on('data', (data) => {
      buffer = Buffer.concat([buffer, data])
      for (;;) {
        if (buffer.length < 2) return
        const op = buffer[0] & 0x0f
        let length = buffer[1] & 0x7f
        let at = 2
        if (length === 126) {
          if (buffer.length < 4) return
          length = buffer.readUInt16BE(2)
          at = 4
        } else if (length === 127) {
          if (buffer.length < 10) return
          length = Number(buffer.readBigUInt64BE(2))
          at = 10
        }
        if (buffer.length < at + 4 + length) return
        const mask = buffer.subarray(at, at + 4)
        const payload = Buffer.from(buffer.subarray(at + 4, at + 4 + length))
        for (let i = 0; i < payload.length; i++) payload[i] ^= mask[i % 4]
        buffer = buffer.subarray(at + 4 + length)
        if (op === 1) {
          computer.texts.push(payload.toString('utf8'))
          computer.all.push(payload.toString('utf8'))
          computer.toPhone?.(payload.toString('utf8'))
        } else if (op === 2) computer.binary?.(payload)
        else if (op === 8) {
          frame(8, payload.subarray(0, 2))
          socket.end()
        }
      }
    })
    socket.on('close', () => (computer.closed = true))
    socket.on('error', () => {})
    if (serve && req.url.startsWith('/v1/phone/')) {
      // A phone: its number, the computer it reaches, and whether its network went without a word.
      const c = phones.length
      const to = computers.findLast((x) => !x.closed && x.path === req.url.replace('/phone/', '/pc/'))
      const phone = { dead: now.silent, take: (d) => phone.dead || frame(2, Buffer.from(d, 'base64url')) }
      phones.push(phone)
      if (!to) {
        frame(8, Buffer.from([4404 >> 8, 4404 & 255]))
        return socket.end()
      }
      computer.binary = (payload) => phone.dead || to.send(JSON.stringify({ t: 'data', c, d: payload.toString('base64url') }))
      socket.on('close', () => to.send(JSON.stringify({ t: 'close', c })))
      to.send(JSON.stringify({ t: 'open', c }))
      return
    }
    if (serve) {
      computer.toPhone = (text) => {
        const m = text.startsWith('{') ? JSON.parse(text) : {}
        if (m.t === 'ping') return frame(1, Buffer.from('{"t":"pong"}'))
        if (m.t === 'data') phones[m.c]?.take(m.d)
      }
    }
    computers.push(computer)
  })
  await new Promise((done) => relay.listen(0, '127.0.0.1', done))
  /** The network of every phone goes without a word (nothing passes, nothing is closed); with `newToo`, of those that connect from now on as well, until called again. */
  const silence = (newToo = false) => {
    now.silent = newToo
    for (const p of phones) p.dead = true
  }
  return { relay, computers, phones, silence, url: `http://127.0.0.1:${relay.address().port}` }
}
