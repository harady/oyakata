import { readFileSync, writeFileSync } from 'node:fs'
const f = '.github/workflows/mac-all-checks.yml'
let s = readFileSync(f, 'utf8').replace(/\r\n/g, '\n')
const at = '      - name: Keep the pictures\n'
if (!s.includes(at)) throw new Error('no match')
s = s.replace(at, `      - uses: actions/checkout@11d5960a326750d5838078e36cf38b85af677262 # v4.4.0
        if: always()
        with:
          ref: v0.5.8
          path: old
          persist-credentials: false
      - name: The same check on v0.5.8, on this machine
        if: always()
        working-directory: old
        env:
          OYAKATA_E2E_TURN: '0'
          OYAKATA_E2E_CHECK_MINUTES: '6'
          OYAKATA_E2E_OWN_HOME: '1'
        run: |
          node ../trial/trial4.mjs && node ../trial/trial5.mjs && node ../trial/trial6.mjs
          pnpm install --frozen-lockfile
          (cd apps/desktop && (node -e "require('electron')" || node -e "require('electron')"))
          pnpm build
          cd apps/desktop && node e2e/run-all.mjs chat
      - name: And on this branch once more
        if: always()
        working-directory: apps/desktop
        env:
          OYAKATA_E2E_TURN: '0'
          OYAKATA_E2E_CHECK_MINUTES: '6'
          OYAKATA_E2E_OWN_HOME: '1'
        run: node e2e/run-all.mjs chat
` + at)
writeFileSync(f, s)
