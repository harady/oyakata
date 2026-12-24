import { readFileSync, writeFileSync } from 'node:fs'
const [checkout, arm] = process.argv.slice(2)
const file = checkout + '/apps/desktop/src/renderer/src/styles/sidebar.css'
let s = readFileSync(file, 'utf8').replaceAll('\r\n', '\n')
const swap = (a, b) => { if (s.split(a).length !== 2) throw new Error('not once: ' + a); s = s.replace(a, () => b) }
const HOLDS = '.session { container-type: inline-size; }\n'
if (arm === 'nohas') { const was = s.split('\n').length; s = s.split('\n').filter((l) => !/^\.s-line:has\(/.test(l)).join('\n'); if (was - s.split('\n').length !== 7) throw new Error('lines') }
else if (arm === 'nocont') swap(HOLDS, '')
else if (arm === 'onecont') swap(HOLDS, '.sidebar { container-type: inline-size; }\n')
else if (arm !== 'new') throw new Error(arm)
writeFileSync(file, s)
