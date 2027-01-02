import { readFileSync, writeFileSync } from 'node:fs'
const f = 'apps/desktop/e2e/chat.e2e.mjs'
let s = readFileSync(f, 'utf8').replace(/\r\n/g, '\n')
const from = "  await look('before')\n"
if (!s.includes(from)) throw new Error('no match')
s = s.replace(from, `  await page.evaluate(() => {
    const stop = Event.prototype.preventDefault
    Event.prototype.preventDefault = function () {
      if (this instanceof KeyboardEvent && this.key === 'Enter') console.log('SENDTRIAL stopped by ' + String(new Error().stack).split('\\n').slice(1, 4).join(' | ').replace(/file:[^ )]*\\//g, '') + ' lent=' + this.target.dataset?.lent + ' spared=' + this.target.dataset?.spared)
      return stop.call(this)
    }
  })
  await page.evaluate(() => {
    const box = document.querySelector('.chat textarea')
    console.log('SENDTRIAL before fill lent=' + box?.dataset.lent + ' active=' + document.activeElement?.className)
  })
  await page.evaluate(() => window.addEventListener('keydown', (e) => {
    if (e.key !== 'Enter') return
    console.log('SENDTRIAL keydown on ' + e.target.tagName + ' prevented=' + e.defaultPrevented + ' cards=' + document.querySelectorAll('.approval').length)
    setTimeout(() => console.log('SENDTRIAL after prevented=' + e.defaultPrevented))
  }, true))
` + from)
writeFileSync(f, s)

{
  const e = 'apps/desktop/e2e/chat.e2e.mjs'
  let t = readFileSync(e, 'utf8').replace(/\r\n/g, '\n')
  const at = "  await box.press('Enter')\n  const imagesReply"
  if (!t.includes(at)) throw new Error('no match press')
  t = t.replace(at, "  await page.evaluate(() => { const b = document.querySelector('.chat textarea'); console.log('SENDTRIAL at press lent=' + b?.dataset.lent + ' spared=' + b?.dataset.spared + ' len=' + b?.value.length) })\n" + at)
  writeFileSync(e, t)
}
