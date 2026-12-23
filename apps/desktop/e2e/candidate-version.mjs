// Run by the upgrade check when it builds the branch as the newer version (.github/workflows/windows-installed.yml):
// puts the version one patch above the one in package.json, for this run's copy only, so that the installer
// is a newer version than the published one it updates and the check can tell they differ.
import { readFileSync, writeFileSync } from 'node:fs'

const file = new URL('../package.json', import.meta.url)
const pack = JSON.parse(readFileSync(file, 'utf8'))
const [major, minor, patch] = pack.version.split('.').map(Number)
pack.version = `${major}.${minor}.${patch + 1}`
writeFileSync(file, `${JSON.stringify(pack, null, 2)}\n`)
console.log(`Building as ${pack.version}`)
