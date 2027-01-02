import { readFileSync, writeFileSync } from 'node:fs'
const f = 'apps/desktop/e2e/chat.e2e.mjs'
let s = readFileSync(f, 'utf8').replace(/\r\n/g, '\n')
const from = "  await look('before')\n"
if (!s.includes(from)) throw new Error('no match')
s = s.replace(from, `  await page.evaluate(() => window.addEventListener('keydown', (e) => {
    if (e.key !== 'Enter') return
    console.log('SENDTRIAL keydown on ' + e.target.tagName + ' prevented=' + e.defaultPrevented + ' cards=' + document.querySelectorAll('.approval').length)
    setTimeout(() => console.log('SENDTRIAL after prevented=' + e.defaultPrevented))
  }, true))
` + from)
writeFileSync(f, s)
