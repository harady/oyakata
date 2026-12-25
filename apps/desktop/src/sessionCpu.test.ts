import { test } from 'node:test'
import assert from 'node:assert/strict'
import { loadAsBuilt } from './mainImports.ts'

loadAsBuilt()
const { cpuShare, cpuShareOn, noteCpuShare } = await import('./main/sessionCpu.ts')

test('sessions over SSH run at the usual priority; those in WSL follow the setting, as here', () => {
  assert.deepEqual(cpuShareOn('ssh'), { belowNormal: false, keepProcessorsFree: false })
  assert.deepEqual(cpuShareOn('wsl'), { belowNormal: true, keepProcessorsFree: false })
  noteCpuShare({ settings: { lowerAgentPriority: false, keepProcessorsFree: true } })
  assert.deepEqual(cpuShareOn('ssh'), { belowNormal: false, keepProcessorsFree: false })
  assert.deepEqual(cpuShareOn('wsl'), { belowNormal: false, keepProcessorsFree: false })
  assert.equal(cpuShare().belowNormal, false)
  noteCpuShare({ settings: {} })
  assert.equal(cpuShareOn('wsl').belowNormal, true)
})
