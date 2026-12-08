import assert from 'node:assert/strict'
import { test } from 'node:test'
import { openableUrl } from './main/openableUrl.ts'

const editors = ['vscode', 'cursor']

test('web pages and the code editors’ addresses are opened', () => {
  for (const url of ['https://github.com/o/r/pull/1', 'http://localhost:5173/', 'HTTPS://EXAMPLE.COM', 'vscode://file/C:/work/a.ts', 'cursor://file/home/me/a.ts']) {
    assert.equal(openableUrl(url, editors), true, url)
  }
})

test('any other address is not handed to the OS', () => {
  for (const url of ['file:///C:/Windows/System32/calc.exe', 'ms-msdt:/id PCWDiagnostic', 'search-ms:query=x', 'ms-appinstaller:?source=https://x/a.msix', 'javascript:alert(1)', 'zed://file/a.ts', 'not a url', '']) {
    assert.equal(openableUrl(url, editors), false, url)
  }
})
