import { readFileSync, writeFileSync } from 'node:fs'
const f = 'apps/desktop/e2e/chat.e2e.mjs'
let s = readFileSync(f, 'utf8').replace(/\r\n/g, '\n')
const edit = (from, to) => {
  if (!s.includes(from)) throw new Error('no match: ' + from)
  s = s.replace(from, to)
}
edit("  await box.fill(`Images: ", `  const look = (when) => page.evaluate(() => {
    const list = document.querySelector('.chat-list')
    const box = document.querySelector('.chat textarea')
    const text = (q, n) => [...document.querySelectorAll(q)].slice(-n).map((e) => e.textContent.slice(0, 60))
    return {
      list: list && { top: Math.round(list.scrollTop), height: list.clientHeight, all: list.scrollHeight, width: list.clientWidth },
      box: box && { value: box.value.slice(0, 60), focused: document.activeElement === box },
      mine: text('.chat .chat-user-text', 3), replies: text('.chat .md', 3),
      status: document.querySelector('.pane .tab-status')?.className,
      queued: text('.chat [class*=queued]', 3), menu: text('[class*=menu]', 3), focus: document.activeElement?.className,
    }
  }).then((o) => console.log('LOOK', when, JSON.stringify(o)))
  await look('before')
  await box.fill(\`Images: `)
edit("  await imagesReply.waitFor({ timeout: 10_000 })\n", `  await look('sent')
  await imagesReply.waitFor({ timeout: 10_000 }).catch(async (e) => {
    await look('failed')
    await shot('chat-reply-missing.png')
    await page.waitForTimeout(15_000)
    await look('later')
    await shot('chat-reply-missing-later.png')
    throw e
  })
`)
writeFileSync(f, s)
