// Commits that have to be signed, in English and Japanese: a key locked with a passphrase and a key
// that is not there are named with Git's own line first, and while a commit signed with GPG waits, the
// dialog says a window may be asking for the passphrase. Keys are made for this run only; gpg itself
// is never run (its program is one that is not there), so no keyring is touched.
import { _electron as electron } from 'playwright-core'
import { spawnSync } from 'node:child_process'
import { mkdirSync, writeFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { tempFolder } from './testData.mjs'
import { command } from './commandKey.mjs'

const appDir = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const electronPath = createRequire(join(appDir, 'package.json'))('electron')
const shots = join(appDir, '..', '..', '.scratch', 'e2e')
mkdirSync(shots, { recursive: true })
const slash = (path) => path.replaceAll('\\', '/')
// As the app is started from the system's menu: no agent, terminal or prompt of the shell this runs in.
const env = Object.fromEntries(Object.entries(process.env).filter(([key]) => !/^(SSH_ASKPASS|SSH_ASKPASS_REQUIRE|SSH_AUTH_SOCK|SSH_AGENT_PID|GPG_TTY|TERM|MSYSTEM|GIT_ASKPASS)$/i.test(key) && !(process.platform === 'win32' && /^DISPLAY$/i.test(key))))
const run = (program, args, more = {}) => {
  const done = spawnSync(program, args, { encoding: 'utf8', windowsHide: true, timeout: 60_000, env, ...more })
  return { ok: done.status === 0, out: `${done.stdout ?? ''}${done.stderr ?? ''}`.trim() }
}

const WORDS = {
  en: {
    side: 'Files, changes and history', open: 'Commit…', dialog: 'Commit staged changes', message: 'Commit message', commit: 'Commit', cancel: 'Cancel',
    locked: "The commit has to be signed, and the key's passphrase cannot be typed here.",
    gone: 'The commit has to be signed, and the key Git is set to sign with (user.signingkey) was not found on the computer the repository is on.',
    unsigned: 'The commit has to be signed, and Git could not sign it.',
    window: "A window asking for the key's passphrase may be open behind this one.",
    hooks: 'Git and its hooks are still at work.', hook: 'A Git hook may have refused it.',
  },
  ja: {
    side: 'ファイル・変更・履歴', open: 'コミット…', dialog: 'ステージ済みの変更をコミット', message: 'コミットメッセージ', commit: 'コミット', cancel: 'キャンセル',
    locked: 'コミットには署名が必要ですが、鍵のパスフレーズはここでは入力できません。',
    gone: 'コミットには署名が必要ですが、Git が署名に使う鍵（user.signingkey）がリポジトリのあるコンピューターに見つかりませんでした。',
    unsigned: 'コミットには署名が必要ですが、Git が署名できませんでした。',
    window: '鍵のパスフレーズを聞くウィンドウが、この画面の後ろに出ているかもしれません。',
    hooks: 'Git とフックがまだ動いています。', hook: 'フック',
  },
}

let failures = 0
const check = (name, ok, said) => {
  if (!ok) failures++
  console.log(`${ok ? 'ok' : 'FAILED'} - ${name}${!ok && said ? ` (${JSON.stringify(said)})` : ''}`)
}

for (const language of ['en', 'ja']) {
  const words = WORDS[language]
  const data = tempFolder()
  const keys = join(data, 'keys')
  mkdirSync(keys)
  check(`${language}: a key with a passphrase is made for this run`, run('ssh-keygen', ['-q', '-t', 'ed25519', '-N', 'made-up words', '-C', 'made-up', '-f', join(keys, 'locked')]).ok)
  const cases = {
    'ssh-locked': { 'gpg.format': 'ssh', 'user.signingkey': slash(join(keys, 'locked.pub')) },
    'ssh-gone': { 'gpg.format': 'ssh', 'user.signingkey': slash(join(keys, 'gone.pub')) },
    // Its hook runs long enough for the dialog to say how long; gpg is then not found.
    'gpg-waits': { 'gpg.program': 'oyakata-no-such-gpg', 'user.signingkey': 'made-up@example.com', 'core.hooksPath': slash(join(data, 'hooks')) },
  }
  mkdirSync(join(data, 'hooks'))
  writeFileSync(join(data, 'hooks', 'pre-commit'), '#!/bin/sh\nsleep 9\n', { mode: 0o755 })
  for (const [name, set] of Object.entries(cases)) {
    const cwd = join(data, name)
    mkdirSync(cwd)
    const git = (...args) => run('git', args, { cwd })
    git('init', '-qb', 'main')
    for (const [key, value] of Object.entries({ 'user.name': 'Test', 'user.email': 'test@example.com', 'commit.gpgsign': 'false' })) git('config', key, value)
    writeFileSync(join(cwd, 'a.txt'), 'one\n')
    git('add', 'a.txt')
    git('commit', '-qm', 'First')
    for (const [key, value] of Object.entries({ ...set, 'commit.gpgsign': 'true' })) git('config', key, value)
    writeFileSync(join(cwd, 'a.txt'), 'two\n')
    git('add', 'a.txt')
  }
  const names = Object.keys(cases)
  writeFileSync(join(data, 'state.json'), JSON.stringify({
    version: 2, chosenPermissions: true,
    sessions: names.map((name, i) => ({ id: `s_${name}`, vendor: 'shell', cwd: join(data, name), title: name, createdAt: i + 1 })),
    workbenches: [{ id: 'wb', name: 'Main', layout: { kind: 'pane', id: 'p', sessionId: `s_${names[0]}`, tabs: names.map((name) => `s_${name}`) } }],
    activeWorkbenchId: 'wb',
  }))
  const app = await electron.launch({ executablePath: electronPath, args: [appDir], env: { ...env, OYAKATA_HIDDEN: '1', OYAKATA_LANGUAGE: language, OYAKATA_USER_DATA: data, OYAKATA_TRUST_ALL_FOLDERS: '1' } })
  const capture = async (name) => {
    const shot = await app.evaluate(async ({ BrowserWindow }) => {
      const contents = BrowserWindow.getAllWindows()[0].webContents
      contents.invalidate()
      await new Promise((done) => setTimeout(done, 300))
      return (await contents.capturePage()).toPNG().toString('base64')
    })
    writeFileSync(join(shots, `commit-signing-${language}-${name}.png`), Buffer.from(shot, 'base64'))
  }
  try {
    const page = await app.firstWindow()
    await page.locator('.sidebar').waitFor()
    await page.keyboard.press(command('Control+Shift+D'))
    const side = page.getByRole('complementary', { name: words.side })
    for (const name of names) {
      await page.locator('.pane .tab-title', { hasText: new RegExp(`^${name}$`) }).click()
      await side.locator('[data-publish-next="commit"], [data-publish-action="commit"]').click()
      const dialog = page.getByRole('dialog', { name: words.dialog })
      await dialog.getByRole('textbox', { name: words.message }).fill('Signed')
      await dialog.getByRole('button', { name: words.commit, exact: true }).click()
      if (name === 'gpg-waits') {
        const status = dialog.getByRole('status')
        await status.getByText(words.window).waitFor({ timeout: 20_000 }).catch(() => {})
        const said = await status.innerText().catch(() => '')
        check(`${language}: while it waits, the dialog says a window may ask for the passphrase, under the line on hooks`,
          said.includes(words.hooks) && said.indexOf(words.window) > said.indexOf(words.hooks))
        await capture('waits')
      }
      const alert = dialog.getByRole('alert')
      await alert.waitFor({ timeout: 40_000 })
      const said = (await alert.innerText()).trim()
      const first = said.split('\n')[0]
      if (name === 'ssh-locked') check(`${language}: a locked key: ssh-keygen's line first, then that the passphrase cannot be typed here`, /Load key .*incorrect passphrase/.test(first) && said.includes(words.locked), said)
      if (name === 'ssh-gone') check(`${language}: a key that is not there: ssh-keygen's line first, then that the key was not found`, /^Couldn't load public key /.test(first) && said.includes(words.gone), said)
      if (name === 'gpg-waits') check(`${language}: gpg that is not there: the commit is said not to be signed`, said.includes(words.unsigned), said)
      check(`${language}: ${name}: no talk of hooks`, !said.includes(words.hook))
      check(`${language}: ${name}: nothing was committed`, run('git', ['rev-list', '--count', 'HEAD'], { cwd: join(data, name) }).out === '1')
      await capture(name)
      await dialog.getByRole('button', { name: words.cancel }).click()
    }
  } finally {
    await app.close()
  }
}
console.log(failures ? failures + ' failed' : 'all passed')
process.exit(failures ? 1 : 0)
