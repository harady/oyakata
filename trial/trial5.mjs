import { readFileSync, writeFileSync } from 'node:fs'
const change = (f, pairs) => {
  let s = readFileSync(f, 'utf8').replace(/\r\n/g, '\n')
  for (const [from, to] of pairs) {
    if (!s.includes(from)) throw new Error('no match: ' + from)
    s = s.replace(from, to)
  }
  writeFileSync(f, s)
}
const log = (what) => `console.log('SENDTRIAL ${what}')`
change('apps/desktop/src/renderer/src/chatComposer.tsx', [
  ["    if (!walked && picker.onKeyDown(e)) return\n", `    if (e.key === 'Enter') console.log('SENDTRIAL enter walked=' + walked + ' composing=' + e.nativeEvent.isComposing + ' code=' + e.keyCode + ' repeat=' + e.repeat + ' value=' + e.currentTarget.value.length + ' text=' + text.length)\n    if (!walked && picker.onKeyDown(e)) { if (e.key === 'Enter') ${log('picker took it')}; return }\n`],
  ["    if (sending.current || isDraftQueueing(session.id) || !hasMessage) return false\n", "    console.log('SENDTRIAL send sending=' + !!sending.current + ' queueing=' + isDraftQueueing(session.id) + ' has=' + hasMessage + ' connecting=' + connecting + ' running=' + running + ' status=' + status + ' loading=' + props.attachmentsLoading)\n    if (sending.current || isDraftQueueing(session.id) || !hasMessage) return false\n"],
  ["    if (!anyway && lookForSelector()) return false\n", `    if (!anyway && lookForSelector()) { ${log('selector')}; return false }\n    ${log('past guards')}\n`],
])
change('apps/desktop/e2e/chat.e2e.mjs', [
  ["  await look('before')\n", "  page.on('console', (m) => { if (m.text().includes('SENDTRIAL')) console.log(m.text()) })\n  await look('before')\n"],
])
