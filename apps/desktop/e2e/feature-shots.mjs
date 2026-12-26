// Takes pictures of what the app can do, for the home page, the README, articles and videos: in the light
// theme, in English and in Japanese, with made-up data only. No real agent is started (see
// featureStandIns.mjs), and the data, the agents' own folders and the projects are temporary.
//
//   pnpm build && node e2e/feature-shots.mjs [folder for the pictures] [en|ja|both] [scene ...]
//
// The scenes (a film has 30 pictures a second unless said otherwise):
//   many    sessions side by side, writing at the same time: a still, and the frames of a film (10 a second)
//   pair    Claude Code and Codex on one project: one reviewed the change, the other is fixing what it found
//   apart   Claude Code and Codex on two projects of one product, side by side: one asked the other for a name
//   benches three workbenches, switched between while every agent goes on, and a question answered: a film, and a still of each
//   handback a change sent back by the review once, fixed, and passed, in one workbench: a film, and stills of it
//   setup   a folder opened, two agents side by side, the workbench named, and another one switched to: a film
//   item    a session started from an item: the item, then the New session page with its words
//   phone   the phone's page: Your turn, and an answer to a comment on a pull request
//   far     a chat on another machine, and the changes made there. It needs a Windows machine reached over
//           SSH as `build-server` that is this one and may be written to: only GitHub's, so elsewhere it is
//           left out
//
// All of them, in both languages, on GitHub's machines (the pictures are kept with the run for a week, where anyone can see them):
//
//   gh workflow run screen-checks.yml --ref <branch> -f pictures=true
//
// Only some of them, by name: -f checks="handback setup" as well.

import { _electron as electron } from 'playwright-core'
import { execFileSync, spawnSync } from 'node:child_process'
import { createRequire } from 'node:module'
import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { BENCHES } from './featureBenches.mjs'
import { HANDBACK } from './featureHandback.mjs'
import { SETUP } from './featureSetup.mjs'
import { claudeStandIn, codexStandIn, grokStandIn } from './featureStandIns.mjs'
import { closeApp, tempFolder } from './testData.mjs'

const appDir = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const out = resolve(process.argv[2] ?? join(appDir, '../..', '.scratch', 'features'))
const languages = ['en', 'ja'].includes(process.argv[3]) ? [process.argv[3]] : ['en', 'ja']
const asked = process.argv.slice(4)
const FAR = 'build-server'
const FAR_FOLDER = 'C:/work'
const farHere = process.platform === 'win32' && process.env.GITHUB_ACTIONS === 'true' && process.env.OYAKATA_SHOTS_FAR === FAR
const electronPath = createRequire(join(appDir, 'package.json'))('electron')
mkdirSync(out, { recursive: true })

// The app's own Japanese, to find the buttons by what they say.
const jaDir = join(appDir, 'src', 'renderer', 'src', 'ja')
const ja = Object.assign({}, ...(await Promise.all(readdirSync(jaDir).map((name) => import(pathToFileURL(join(jaDir, name)).href)))).flatMap((module) => Object.values(module)))
const inApp = (lang) => (text) => {
  if (lang === 'en') return text
  if (!ja[text]) throw new Error(`The app has no Japanese for: ${text}`)
  return ja[text]
}

// What is typed, answered and named, in each language. One shop, and the people who keep it.
const WORDS = {
  en: {
    still: 70, // the frame of the film that is the still
    api: 'API: paging', web: 'Web: show more', tests: 'Order tests', docs: 'Docs: paging', stock: 'Stock: low items', release: 'Release notes 2.3',
    paging: 'Order paging', empty: 'Notes', shop: 'Shop 2.3',
    apiAsk: 'Add paging to the orders list API.',
    apiDone: 'The orders list now reads with `cursor` and `limit`.\n\n- 50 by default, 200 at most\n- All 12 tests pass',
    apiMore: 'Return the total count as well.',
    apiTyped: 'The response now has `total` beside `orders` and `next`.\n\n- It is counted once and kept for a minute, so paging stays fast\n- An empty list answers `total: 0`\n\nI added two tests for it.',
    apiReason: 'Run the order tests',
    webAsk: 'Add a "Show more" button to the orders page, using the new paging.',
    webTyped: '"Show more" now loads the next 50 orders under the list. On the last page the button is hidden.\n\nI will run the tests of the page now.',
    webReason: 'Run the tests of the orders page',
    testsAsk: 'Find the order tests that fail now and then, and fix them.',
    testsTyped: 'Two of them compared times made in the same millisecond. Both now use a fixed clock.\n\nI ran the whole set 50 times: no failure.',
    docsAsk: 'Document the paging of the orders API.',
    docsTyped: 'I added a "Paging" section to api/orders.md: how to ask for a page, how to read the next one, and what the last page looks like. The example runs as written.',
    stockAsk: 'Tell the shop when an item runs low.',
    stockTyped: 'Each item now has a "low" mark, set at 5 by default. When stock falls to it, the shop gets one mail a day with everything that is low, not one for each item.',
    releaseAsk: 'Draft the release notes of 2.3 from the merged changes.',
    releaseTyped: 'Here is the draft.\n\n- **Orders load faster**: the list is read a page at a time\n- **Low stock**: a mail a day with what is running out\n- **Fixed**: the total was wrong after a refund',
    pairMake: 'Web: show more', pairReview: 'Review: show more',
    pairAsk: 'Add a "Show more" button to the orders page. It loads the next 50 orders.',
    pairDone: 'The orders page now has a "Show more" button under the list.\n\n- It loads the next 50 orders and adds them below\n- It is hidden on the last page\n- All 9 tests of the page pass',
    pairReviewAsk: 'Review the change on the orders page. Look for what a shop would run into.',
    pairFound: 'The change does what it should, and it is easy to read. I found two things to fix.\n\n1. **Two quick clicks load the same page twice.** Turn the button off while the orders are loading.\n2. **A failed load says nothing.** The button should come back, with a line that says what happened.\n\nThe last page and an empty list are both right. I ran the 9 tests, and they pass.',
    pairFix: 'Fix both points of the review, and add a test for each.',
    pairFixing: 'Both are right. The button is now off while the orders load, so a second click does nothing.\n\nNext is the failed load.',
    apartWeb: 'Web: stock', apartApi: 'API: stock',
    apartApiAsk: 'Add the number in stock to the product API.',
    apartApiDone: '`GET /products/:id` now returns a `stock` field.\n\n- It is a whole number, and 0 when sold out\n- No other field has changed\n- I added 3 tests, and all 14 pass',
    apartWebAsk: 'Show the stock on the product page. Ask the "API: stock" session what the field is called.',
    apartWebAsked: 'I asked the API session for the name of the field.',
    apartToApi: 'What is the stock field called in the product API?',
    apartApiTold: 'I told the web session: `stock`, a whole number.',
    apartToWeb: 'It is called stock. It is a whole number, and 0 when sold out.',
    apartWebNow: 'The field is `stock`. I will show it under the price, and "Sold out" when it is 0.',
    item: 'Mail the shop when stock is low', itemGoal: 'One mail a day with every item at its low mark or below.\nThe mark can be set for each item.',
    itemsMore: [['Release 2.3', 'Published, with its notes'], ['Faster order list', 'The first page shows within half a second']],
    lead: 'Shop: lead',
    phoneAsk: 'Move the orders of 2024 to the archive.', phoneSay: 'The archive table is ready, and a copy of the orders is saved. The last step moves 18,240 orders.', phoneReason: 'Move the orders of 2024 to the archive',
    phoneTitle: 'Archive old orders',
    phoneDocsAsk: 'Write the page about returns.', phoneDocsSay: 'The page about returns is written. It says how long a return takes, and who pays the postage.', phoneDocs: 'Docs: returns',
    question: 'Publish 2.3 today?', questionDetail: 'All checks passed. The notes are ready.', choices: ['Today', 'Tomorrow morning'],
    prTitle: 'Show more orders on the orders page', prBody: 'Adds a **Show more** button that loads the next 50 orders.', prComment: 'What happens on the last page?', prReply: 'The button is hidden there. I will add a test for it.',
    farTitle: 'Import: speed', farAsk: 'The nightly import on this server takes 40 minutes. Find out why, and fix it.',
    farSay: 'Each order was written on its own, 18,240 times. I changed it to write 500 at a time.\n\n| | Before | After |\n| --- | --- | --- |\n| Import | 40 min | 1 min 50 s |\n| Database calls | 18,240 | 37 |\n\nThe result is the same: I compared both tables, row by row.',
    farReason: 'Run the import once more, with last night’s file', farWeb: 'Web: import page',
    farWebAsk: 'Show the last import on the admin page: when it ran and how long it took.', farWebSay: 'The admin page now shows when the last import ran, how long it took and how many orders it read.',
  },
  ja: {
    still: 73,
    api: 'API：ページ送り', web: '画面：もっと見る', tests: '注文の試験', docs: '説明：ページ送り', stock: '在庫：残りわずか', release: '2.3 の変更点',
    paging: '注文のページ送り', empty: 'メモ', shop: 'お店 2.3',
    apiAsk: '注文の一覧 API にページ送りを足してください。',
    apiDone: '注文の一覧を `cursor` と `limit` で読めるようにしました。\n\n- 既定は 50 件、最大 200 件\n- 試験 12 本が通りました',
    apiMore: '合計の件数も返してください。',
    apiTyped: '返す中身の `orders` と `next` の隣に、`total` を足しました。\n\n- 数えるのは 1 回だけで、1 分間は同じ数を使うので、速さは変わりません\n- 注文が無いときは `total: 0` を返します\n\n試験を 2 本足しました。',
    apiReason: '注文の試験を回す',
    webAsk: '注文の画面に「もっと見る」を付けて、新しいページ送りを使ってください。',
    webTyped: '「もっと見る」を押すと、一覧の下に次の 50 件が出るようにしました。最後のページではボタンを出しません。\n\n続けて、画面の試験を回します。',
    webReason: '注文の画面の試験を回す',
    testsAsk: 'たまに落ちる注文の試験を見つけて、直してください。',
    testsTyped: '2 本が、同じミリ秒に作られた時刻を比べていました。どちらも、決まった時刻を使うようにしました。\n\n全部の試験を 50 回くり返して、1 度も落ちませんでした。',
    docsAsk: '注文 API のページ送りを説明に書いてください。',
    docsTyped: 'api/orders.md に「ページ送り」の節を足しました。1 ページの読み方、次のページの読み方、最後のページの見分け方を書いています。例はそのまま動きます。',
    stockAsk: '商品の残りが少なくなったら、お店に知らせてください。',
    stockTyped: '商品ごとに「残りわずか」の数を決められるようにしました。はじめは 5 個です。そこまで減ると、その日の分をまとめて 1 通のメールで知らせます。',
    releaseAsk: '取り込んだ変更から、2.3 の変更点の下書きを作ってください。',
    releaseTyped: '下書きです。\n\n- **注文の一覧が速くなりました**：1 ページずつ読みます\n- **残りわずかの知らせ**：少なくなった商品を、1 日 1 通のメールで\n- **直したこと**：返金のあとに合計が合わない',
    pairMake: '画面：もっと見る', pairReview: 'レビュー：もっと見る',
    pairAsk: '注文の画面に「もっと見る」のボタンを付けてください。押すと次の 50 件を読みます。',
    pairDone: '注文の一覧の下に「もっと見る」のボタンを付けました。\n\n- 押すと、次の 50 件を下に足します\n- 最後のページでは出しません\n- 画面の試験 9 本が通りました',
    pairReviewAsk: '注文の画面の変更をレビューしてください。お店の人が困りそうな所を見てください。',
    pairFound: '頼まれたとおりに動き、読みやすい変更です。直したい所が 2 つあります。\n\n1. **続けて 2 回押すと、同じページを 2 度読みます。** 読んでいる間は、ボタンを押せなくしてください。\n2. **読み込みに失敗しても、何も出ません。** ボタンを戻して、何が起きたかを 1 行で伝えてください。\n\n最後のページと、注文が 1 件も無いときは、正しく動きます。試験 9 本も通りました。',
    pairFix: 'レビューの 2 点を直して、それぞれ試験を足してください。',
    pairFixing: 'どちらも指摘のとおりです。読んでいる間はボタンを押せなくしたので、続けて押しても 1 度しか読みません。\n\n次は、読み込みに失敗したときです。',
    apartWeb: 'Web：在庫数', apartApi: 'API：在庫数',
    apartApiAsk: '商品の API に、在庫数を足してください。',
    apartApiDone: '`GET /products/:id` が `stock` を返すようにしました。\n\n- 整数で、売り切れは 0 です\n- ほかの項目は変えていません\n- テストを 3 本足し、14 本すべて通りました',
    apartWebAsk: '商品ページに在庫数を出してください。項目名は「API：在庫数」のセッションに聞いてください。',
    apartWebAsked: 'API のセッションに、項目名を聞きました。',
    apartToApi: '商品の API の、在庫数の項目名を教えてください。',
    apartApiTold: 'Web のセッションに、`stock` だと伝えました。',
    apartToWeb: '項目名は stock です。整数で、売り切れは 0 です。',
    apartWebNow: '項目名は `stock` でした。値段の下に出し、0 のときは「売り切れ」にします。',
    item: '在庫が少なくなったら、お店にメールで知らせる', itemGoal: '残りわずかの商品を、1 日 1 通にまとめて送る。\n知らせる数は、商品ごとに決められる。',
    itemsMore: [['2.3 を出す', '変更点を添えて公開する'], ['注文の一覧を速くする', '最初のページが 0.5 秒以内に出る']],
    lead: 'お店：進行',
    phoneAsk: '2024 年の注文を、保管用の表へ移してください。', phoneSay: '保管用の表を用意し、注文の控えも取りました。最後に、18,240 件を移します。', phoneReason: '2024 年の注文を保管用の表へ移す',
    phoneTitle: '古い注文の整理',
    phoneDocsAsk: '返品の説明のページを書いてください。', phoneDocsSay: '返品の説明を書きました。返品にかかる日数と、送料をどちらが払うかを入れています。', phoneDocs: '説明：返品',
    question: '2.3 を今日公開しますか？', questionDetail: '試験はすべて通りました。変更点の文もできています。', choices: ['今日', '明日の朝'],
    prTitle: '注文の画面に「もっと見る」を付ける', prBody: '次の 50 件を読む「**もっと見る**」のボタンを足します。', prComment: '最後のページでは、どうなりますか？', prReply: '最後のページではボタンを出しません。その試験も足しておきます。',
    farTitle: '取り込み：速さ', farAsk: 'このサーバーで毎晩動く取り込みに 40 分かかっています。理由を調べて、直してください。',
    farSay: '注文を 1 件ずつ、18,240 回に分けて書いていました。500 件ずつまとめて書くように直しました。\n\n| | 前 | 後 |\n| --- | --- | --- |\n| 取り込み | 40 分 | 1 分 50 秒 |\n| データベースの呼び出し | 18,240 回 | 37 回 |\n\n2 つの表を 1 行ずつ比べて、中身が同じことも確かめました。',
    farReason: '昨夜のファイルで、取り込みをもう一度動かす', farWeb: '画面：取り込み',
    farWebAsk: '管理の画面に、最後の取り込みの時刻とかかった時間を出してください。', farWebSay: '管理の画面に、最後の取り込みの時刻、かかった時間、読んだ注文の数を出しました。',
  },
}

const sleep = (ms) => new Promise((done) => setTimeout(done, ms))
const until = async (what, fn, ms = 30_000) => {
  for (const end = Date.now() + ms; Date.now() < end; await sleep(150)) {
    try {
      if (await fn()) return
    } catch {
      // Not there yet.
    }
  }
  throw new Error(`Did not show: ${what}`)
}
const git = (cwd, ...args) => execFileSync('git', ['-c', 'user.name=Sample', '-c', 'user.email=sample@example.test', '-c', 'commit.gpgSign=false', '-c', 'core.autocrlf=false', ...args], { cwd, windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] })
/** A repository with some files in it. */
const repository = (dir, files) => {
  const put = (all) => {
    for (const [name, text] of Object.entries(all)) {
      mkdirSync(dirname(join(dir, name)), { recursive: true })
      writeFileSync(join(dir, name), text)
    }
  }
  mkdirSync(dir, { recursive: true })
  put(files)
  git(dir, 'init', '-q', '-b', 'main')
  git(dir, 'add', '.')
  git(dir, 'commit', '-q', '-m', 'Start')
  return { dir, put }
}
const command = (file) => (process.platform === 'win32' ? `node "${file}"` : `node '${file}'`)
const pane = (id, sessionId) => ({ kind: 'pane', id, sessionId })
const split = (id, direction, ...children) => ({ kind: 'split', id, direction, sizes: children.map(() => 1), children })
const patch = (before, after) => [{ oldStart: 1, oldLines: before.length, newStart: 1, newLines: after.length, lines: [...before.map((l) => `-${l}`), ...after.map((l) => `+${l}`)] }]

/**
 * The app with one scene's data. `stories` are what its agents say (featureStandIns.mjs); `size` is the
 * window in the page's own points, drawn at `scale` of them.
 */
/** One for each scene in each language, as the one before may still be held. */
const PLAIN = ['projects', 'code', 'dev', 'repos', 'src', 'apps', 'sites', 'web', 'work-1', 'work-2', 'work-3', 'work-4', 'mine', 'shop', 'team', 'home']
let opened = 0
async function open(lang, { stories = {}, sessions, workbenches, settings = {}, env = {}, size = [1416, 908], scale = 2, sidebar = 270, prepare, filmed }) {
  const userData = tempFolder()
  const homes = { CLAUDE_CONFIG_DIR: 'claude', CODEX_HOME: 'codex', GROK_HOME: 'grok', OYAKATA_ANTIGRAVITY_HOME: 'antigravity', COPILOT_HOME: 'copilot' }
  for (const [name, folder] of Object.entries(homes)) mkdirSync((homes[name] = join(userData, folder)), { recursive: true })
  const clock = join(userData, 'clock')
  writeFileSync(clock, '0')
  const agent = (name, text) => (writeFileSync(join(userData, name), text), command(join(userData, name)))
  const commands = {
    claude: agent('claude.mjs', claudeStandIn({ stories, clock, where: userData })),
    codex: agent('codex.mjs', codexStandIn({ stories, clock })),
    grok: agent('grok.mjs', grokStandIn({ stories, clock })),
  }
  const catalogs = join(homes.CLAUDE_CONFIG_DIR, 'cache', 'model-catalog')
  mkdirSync(catalogs, { recursive: true })
  writeFileSync(join(catalogs, 'sample-cc.json'), JSON.stringify({ catalog: { config: { models: [{ id: 'claude-opus-5-6', name: 'Opus 5.6', section: 'main' }], provider_alias_targets: { opus: { default: 'claude-opus-5-6' } } } } }))
  writeFileSync(join(homes.CODEX_HOME, 'models_cache.json'), JSON.stringify({ models: [{ slug: 'gpt-6.2-sol', display_name: 'GPT-6.2-Sol', visibility: 'list', priority: 1 }] }))
  // On GitHub's machines in a folder with a plain name, as the New session page shows where a project is.
  const projects = process.env.GITHUB_ACTIONS === 'true' && process.platform === 'win32' ? `C:\\${PLAIN[opened++]}` : join(userData, 'projects')
  const at = Date.now() - 3 * 3600_000
  const made = (typeof sessions === 'function' ? sessions(projects) : sessions).map((s, i) => ({ createdAt: at + i * 60_000, view: 'chat', chatOnly: true, ...s }))
  writeFileSync(join(userData, 'state.json'), JSON.stringify({ version: 2, chosenPermissions: true, sessions: made, workbenches, activeWorkbenchId: workbenches[0].id, settings: { theme: 'light', commands, ...(typeof settings === 'function' ? settings(projects) : settings) } }))
  const extra = prepare?.({ userData, projects }) ?? {}
  // Nothing of the computer this runs on: neither what an agent around it set, nor a real account's keys.
  const clean = Object.fromEntries(Object.entries(process.env).filter(([k]) => k !== 'CLAUDECODE' && !/^(CLAUDE_CODE_|ANTHROPIC_|OPENAI_|XAI_|GROK_|GH_|GITHUB_TOKEN|OYAKATA_)/.test(k)))
  const app = await electron.launch({
    executablePath: electronPath,
    args: [appDir],
    env: { ...clean, OYAKATA_USER_DATA: userData, OYAKATA_HIDDEN: '1', OYAKATA_LANGUAGE: lang, OYAKATA_TRUST_ALL_FOLDERS: '1', ...homes, ...env, ...extra },
  })
  try {
    const page = await app.firstWindow({ timeout: 60_000 })
    const fit = () => app.evaluate(({ BrowserWindow }, [w, h, scale]) => {
      const win = BrowserWindow.getAllWindows()[0]
      win.setContentSize(Math.round(w * scale), Math.round(h * scale))
      win.webContents.setZoomFactor(scale)
    }, [...size, scale])
    await fit()
    await page.evaluate((width) => localStorage.setItem('oyakata.sidebarWidth', String(width)), sidebar)
    if (filmed) {
      // The page's clock moves with the film (see filmer), as a frame takes longer to make than to show.
      await page.addInitScript(() => { window.filmFrame = window.requestAnimationFrame.bind(window) })
      await page.clock.install({ time: Date.now() })
    }
    await page.reload()
    await page.locator('.sidebar').waitFor()
    // The app gives a hidden window its usual size once it is first drawn, which may come after the one asked for here.
    let right = 0
    await until('the window at its size', async () => {
      if (await page.evaluate(([w, h]) => Math.abs(innerWidth - w) <= 20 && Math.abs(innerHeight - h) <= 20, size)) return ++right >= 10
      right = 0
      await fit()
      return false
    })
    // A window is made some points larger than asked for, so what is asked for makes up for it.
    let ask = filmed
    if (filmed) await until('the picture at its size', async () => {
      const got = await app.evaluate(async ({ BrowserWindow }) => (await BrowserWindow.getAllWindows()[0].webContents.capturePage()).getSize())
      if (got.width === filmed[0] && got.height === filmed[1]) return ++right >= 14
      right = 0
      ask = [ask[0] + filmed[0] - got.width, ask[1] + filmed[1] - got.height]
      console.log(`The picture is ${got.width} x ${got.height}: asking for ${ask.join(' x ')}`)
      await app.evaluate(({ BrowserWindow }, ask) => BrowserWindow.getAllWindows()[0].setContentSize(...ask), ask)
      await sleep(1200)
      return false
    })
    // No mark of a build from source: the installed app has none.
    await page.addStyleTag({ content: '.dev-mark { display: none !important; }' })
    const paneOf = (title) => page.locator('.pane', { has: page.locator('.tab-title', { hasText: title }) })
    return {
      app, page, userData, projects, paneOf,
      tick: (n) => writeFileSync(clock, String(n)),
      say: async (title, text) => {
        const box = paneOf(title).locator('.composer textarea')
        await until(`the box of ${title}`, () => box.isEnabled(), 90_000)
        await box.fill(text)
        await box.press('Enter')
      },
      /** The app's command, as the session `id` runs it. */
      oyakata: async (id, ...args) => {
        const file = join(userData, `where-${id}`)
        await until(`the command of ${id}`, () => existsSync(file))
        const reply = await (await fetch(readFileSync(file, 'utf8'), { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ session: id, args }) })).json()
        if (!reply.ok) throw new Error(`oyakata ${args.join(' ')}: ${reply.message}`)
        return reply
      },
      /** Nothing pointed at, and no caret. */
      rest: async () => {
        await page.mouse.move(size[0] / 2, 2)
        await page.evaluate(() => (document.activeElement instanceof HTMLElement ? document.activeElement.blur() : undefined))
      },
      /** The model's name on every Claude chat here: it comes once the program has been asked. */
      named: () => until('the name of the model', async () => (await page.locator('.pane', { hasText: 'Opus 5.6' }).count()) > 0 && (await page.getByText('claude-opus-5-6').count()) === 0, 60_000),
    }
  } catch (err) {
    await closeApp(app)
    throw err
  }
}

/** The picture of a window: the app's own, or the phone's page (`phone`). */
async function take(app, file, { phone = false, settle = 700 } = {}) {
  await sleep(settle)
  const png = await app.evaluate(async ({ BrowserWindow }, phone) => {
    const all = BrowserWindow.getAllWindows()
    const contents = (phone ? all.find((w) => w.webContents.getURL().startsWith('http:')) : all.find((w) => !w.webContents.getURL().startsWith('http:'))).webContents
    contents.invalidate()
    await Promise.race([contents.executeJavaScript('new Promise((done) => { const frame = window.filmFrame ?? requestAnimationFrame; frame(() => frame(() => done())) })'), new Promise((done) => setTimeout(done, 400))])
    return (await contents.capturePage()).toPNG().toString('base64')
  }, phone)
  mkdirSync(dirname(file), { recursive: true })
  writeFileSync(file, Buffer.from(png, 'base64'))
}
const picture = (lang, name) => join(out, `${name}-${lang}.png`)

/** Pictures for each tick of the story's clock (a tenth of a second), so 30 a second. */
const PER_TICK = 3
/** Takes the frames of a film, one after another: the story, the page's clock and its animations all go on by one frame's time. */
async function filmer(scene, frames) {
  const { app, page } = scene
  const from = Date.now() + 1000
  await page.clock.pauseAt(from)
  writeFileSync(join(scene.userData, 'clock-from'), String(from))
  let count = 0
  return async (settle = 60) => {
    const now = Math.round((count * 100) / PER_TICK)
    scene.tick(count / PER_TICK)
    await page.clock.runFor(Math.round(((count + 1) * 100) / PER_TICK) - now)
    await sleep(settle)
    await page.evaluate((now) => {
      const began = (window.filmBegan ??= new WeakMap())
      for (const a of document.getAnimations()) {
        if (!began.has(a)) began.set(a, now)
        const at = now - began.get(a)
        if (at >= a.effect.getComputedTiming().endTime) a.finish()
        else { a.pause(); a.currentTime = at }
      }
    }, now)
    await take(app, join(frames, `${String(count++).padStart(4, '0')}.png`), { settle: 0 })
  }
}

const TICKS = 120
const SCENES = {
  async many(lang, w) {
    const stories = {
      s_api: [
        [{ read: 'src/orders/list.ts' }, { edit: 'src/orders/list.ts', patch: patch(['  return db.orders.all()'], ['  const size = Math.min(limit, PAGE_MAX)', '  return db.orders.page({ cursor, take: size })']) }, { run: 'pnpm test orders', reason: w.apiReason, says: '12 passed' }, { say: w.apiDone }],
        [{ read: 'src/orders/count.ts' }, { type: w.apiTyped, at: 2, rate: 2 }],
      ],
      s_web: [[{ read: 'src/pages/orders.tsx' }, { type: w.webTyped, at: 6, rate: 2 }, { edit: 'src/pages/orders.tsx', patch: '-      <OrderList orders={orders} />\n+      <OrderList orders={orders} />\n+      {next && <button onClick={showMore}>Show more</button>}' }, { ask: 'pnpm test pages/orders', reason: w.webReason, at: 92 }]],
      s_tests: [[{ run: 'pnpm test orders --repeat 50', says: '2 failed' }, { type: w.testsTyped, at: 14, rate: 1 }, { hold: true }]],
      s_docs: [[{ read: 'api/orders.md' }, { type: w.docsTyped, at: 8, rate: 1.5 }, { edit: 'api/orders.md' }, { hold: true }]],
      s_stock: [[{ read: 'src/stock/level.ts' }, { type: w.stockTyped, at: 20, rate: 1.2 }, { hold: true }]],
      s_release: [[{ run: 'git log --oneline v2.2..main', says: '14 commits' }, { type: w.releaseTyped, at: 28, rate: 1.3 }, { hold: true }]],
    }
    const scene = await open(lang, {
      stories,
      size: [1760, 1100],
      scale: 1.1,
      prepare: ({ projects }) => { for (const name of ['shop-api', 'shop-web', 'docs']) repository(join(projects, name), { 'README.md': `# ${name}\n` }) },
      sessions: (projects) => [
        { id: 's_api', vendor: 'claude', cwd: join(projects, 'shop-api'), title: w.api },
        { id: 's_web', vendor: 'codex', cwd: join(projects, 'shop-web'), title: w.web, launch: { model: 'gpt-6.2-sol' } },
        { id: 's_docs', vendor: 'grok', cwd: join(projects, 'docs'), title: w.docs },
        { id: 's_tests', vendor: 'codex', cwd: join(projects, 'shop-api'), title: w.tests, launch: { model: 'gpt-6.2-sol' } },
        { id: 's_stock', vendor: 'claude', cwd: join(projects, 'shop-api'), title: w.stock },
        { id: 's_release', vendor: 'claude', cwd: join(projects, 'docs'), title: w.release },
      ],
      workbenches: [{ id: 'wb_shop', name: w.shop, layout: split('sp', 'column', split('sp_1', 'row', pane('p_1', 's_api'), pane('p_2', 's_web'), pane('p_3', 's_docs')), split('sp_2', 'row', pane('p_4', 's_tests'), pane('p_5', 's_stock'), pane('p_6', 's_release'))) }],
    })
    try {
      await scene.say(w.api, w.apiAsk)
      await until('the first answer', () => scene.paneOf(w.api).getByText(lang === 'ja' ? '最大 200 件' : '200 at most').first().isVisible())
      for (const [title, text] of [[w.web, w.webAsk], [w.docs, w.docsAsk], [w.tests, w.testsAsk], [w.stock, w.stockAsk], [w.release, w.releaseAsk], [w.api, w.apiMore]]) await scene.say(title, text)
      await sleep(3000)
      await scene.rest()
      const frames = join(out, `many-${lang}-frames`)
      for (let n = 0; n <= TICKS; n++) {
        scene.tick(n)
        // Time for the agents to see the clock and for the words to reach the page.
        await take(scene.app, join(frames, `${String(n).padStart(4, '0')}.png`), { settle: 120 })
        if (n === w.still) await take(scene.app, picture(lang, 'many'))
      }
      await until('the question at the end', () => scene.paneOf(w.web).locator('.approval').isVisible(), 5000)
      film(frames, join(out, `many-${lang}.mp4`))
    } finally {
      await closeApp(scene.app)
    }
  },

  async pair(lang, w) {
    const page = 'src/pages/orders.tsx'
    const scene = await open(lang, {
      // Lower than the others, as there is less to read.
      size: [1416, 780],
      stories: {
        s_make: [
          [{ read: page }, { edit: page, patch: patch(['  <OrderList orders={orders} />'], ['  <OrderList orders={orders} />', '  {next && <button onClick={showMore}>Show more</button>}']) }, { run: 'pnpm test pages/orders', reason: w.webReason, says: '9 passed' }, { say: w.pairDone }],
          [{ edit: page, patch: patch(['  {next && <button onClick={showMore}>Show more</button>}'], ['  {next && <button disabled={loading} onClick={showMore}>Show more</button>}']) }, { say: w.pairFixing }, { read: 'src/api/orders.ts' }, { hold: true }],
        ],
        s_review: [[{ run: 'git diff main', says: '2 files changed' }, { read: page }, { run: 'pnpm test pages/orders', says: '9 passed' }, { say: w.pairFound }]],
      },
      prepare: ({ projects }) => void repository(join(projects, 'shop-web'), { 'README.md': '# shop-web\n' }),
      sessions: (projects) => [
        { id: 's_make', vendor: 'claude', cwd: join(projects, 'shop-web'), title: w.pairMake },
        { id: 's_review', vendor: 'codex', cwd: join(projects, 'shop-web'), title: w.pairReview, launch: { model: 'gpt-6.2-sol' } },
      ],
      workbenches: [{ id: 'wb_shop', name: w.shop, layout: split('sp', 'row', pane('p_1', 's_make'), pane('p_2', 's_review')) }],
    })
    try {
      const shown = (title, text) => until(text, () => scene.paneOf(title).getByText(text.slice(0, 12)).first().isVisible())
      await scene.say(w.pairMake, w.pairAsk)
      await shown(w.pairMake, w.pairDone)
      await scene.say(w.pairReview, w.pairReviewAsk)
      await shown(w.pairReview, w.pairFound)
      await scene.say(w.pairMake, w.pairFix)
      await shown(w.pairMake, w.pairFixing)
      await scene.named()
      await scene.rest()
      await take(scene.app, picture(lang, 'pair'), { settle: 3000 })
    } finally {
      await closeApp(scene.app)
    }
  },

  async apart(lang, w) {
    const page = 'src/pages/product.tsx'
    const scene = await open(lang, {
      size: [1416, 780],
      stories: {
        s_web: [
          [{ read: page }, { run: `oyakata session send --to "${w.apartApi}" --file message.md`, says: `Sent to "${w.apartApi}"` }, { say: w.apartWebAsked }],
          [{ say: w.apartWebNow }, { edit: page, patch: patch(['  <Price value={item.price} />'], ['  <Price value={item.price} />', '  <Stock count={item.stock} />']) }, { hold: true }],
        ],
        s_api: [
          [{ read: 'src/products/read.ts' }, { run: 'pnpm test products', says: '14 passed' }, { say: w.apartApiDone }],
          [{ run: `oyakata session send --to "${w.apartWeb}" --file message.md`, says: `Sent to "${w.apartWeb}"` }, { say: w.apartApiTold }],
        ],
      },
      prepare: ({ projects }) => { for (const name of ['shop-web', 'shop-api']) repository(join(projects, name), { 'README.md': `# ${name}\n` }) },
      sessions: (projects) => [
        { id: 's_web', vendor: 'claude', cwd: join(projects, 'shop-web'), title: w.apartWeb },
        { id: 's_api', vendor: 'codex', cwd: join(projects, 'shop-api'), title: w.apartApi, launch: { model: 'gpt-6.2-sol' } },
      ],
      workbenches: [{ id: 'wb_shop', name: w.shop, layout: split('sp', 'row', pane('p_1', 's_web'), pane('p_2', 's_api')) }],
    })
    try {
      const shown = (title, text) => until(text, () => scene.paneOf(title).getByText(text).first().isVisible())
      await scene.say(w.apartApi, w.apartApiAsk)
      await shown(w.apartApi, 'GET /products/:id')
      await scene.say(w.apartWeb, w.apartWebAsk)
      await shown(w.apartWeb, w.apartWebAsked)
      // What the commands above send, by the app's own command. The address of it is the same for every session.
      await scene.oyakata('s_web', 'session', 'send', '--to', w.apartApi, w.apartToApi)
      await shown(w.apartApi, w.apartApiTold.split('`')[0].trim())
      writeFileSync(join(scene.userData, 'where-s_api'), readFileSync(join(scene.userData, 'where-s_web')))
      await scene.oyakata('s_api', 'session', 'send', '--to', w.apartWeb, w.apartToWeb)
      await shown(w.apartWeb, w.apartWebNow.split('`')[2].slice(-12))
      await scene.named()
      await scene.rest()
      await take(scene.app, picture(lang, 'apart'), { settle: 3000 })
    } catch (err) {
      await take(scene.app, picture(lang, 'apart-stopped')).catch(() => {})
      throw err
    } finally {
      await closeApp(scene.app)
    }
  },

  async benches(lang) {
    const t = inApp(lang)
    const benches = BENCHES[lang]
    // What is seen when, in ticks: the first workbench and its question, the other two, and the first once more.
    const YES = 62
    const TO = [[80, 1], [136, 2], [192, 0]]
    const END = 250
    const over = (text, from, to) => ({ type: text, at: from, rate: [...text].length / (to - from) })
    const change = (s, at) => ({ edit: s.file, patch: s.vendor === 'codex' ? '-old\n+new' : patch(['old'], ['new']), at })
    const all = benches.flatMap((b, i) => b.sessions.map((s, k) => ({ ...s, id: `s_${i}_${k}`, bench: i, k })))
    const now = (s) => {
      if (s.command) return [{ read: s.file }, over(s.first, 2, 34), { ask: s.command, reason: s.reason, at: 40 }, { run: s.command, says: s.says }, over(s.then, YES + 6, 176), change(s, 180), over(s.last, 186, END + 6), { hold: true }]
      // Halfway through when its workbench comes into view, and never all at the same word.
      const change_at = [88, 112, 166][s.bench] + s.k * 5
      return [{ read: s.file }, over(s.first, 2 + s.bench * 24 + s.k * 6, change_at), change(s, change_at + 3), over(s.then, change_at + 6, [END + 10, 176, 226][s.bench] + s.k * 6), { hold: true }]
    }
    const row = (i) => split(`sp_${i}`, 'row', ...[0, 1, 2].map((k) => pane(`p_${i}_${k}`, `s_${i}_${k}`)))
    const two = (i) => split(`sp_${i}`, 'row', pane(`p_${i}_0`, `s_${i}_0`), split(`sq_${i}`, 'column', pane(`p_${i}_1`, `s_${i}_1`), pane(`p_${i}_2`, `s_${i}_2`)))
    const scene = await open(lang, {
      stories: Object.fromEntries(all.map((s) => [s.id, [[{ read: s.file }, change(s), { say: s.answered }], now(s)]])),
      size: [1568, 882],
      sidebar: 276,
      scale: 1920 / 1568,
      filmed: [1920, 1080],
      prepare: ({ projects }) => { for (const s of all) repository(join(projects, s.project), { 'README.md': `# ${s.project}\n` }) },
      sessions: (projects) => all.map((s) => ({ id: s.id, vendor: s.vendor, cwd: join(projects, s.project), title: s.title, ...(s.vendor === 'codex' ? { launch: { model: 'gpt-6.2-sol' } } : {}) })),
      workbenches: benches.map((b, i) => ({ id: `wb_${i}`, name: b.name, layout: i === 1 ? two(i) : row(i) })),
    })
    try {
      const { page } = scene
      const nameOf = (i) => page.locator('.sidebar .workbench-list li', { hasText: benches[i].name }).first()
      for (const [i, bench] of benches.entries()) {
        await nameOf(i).click()
        for (const s of bench.sessions) await scene.say(s.title, s.asked)
        for (const s of bench.sessions) await until(`the answer of ${s.title}`, () => scene.paneOf(s.title).getByText(s.answered.slice(0, 10)).first().isVisible())
        for (const s of bench.sessions) await scene.say(s.title, s.now)
        for (const s of bench.sessions) await until(`the words sent to ${s.title}`, () => scene.paneOf(s.title).getByText(s.now.slice(0, 10)).first().isVisible())
      }
      await nameOf(0).click()
      await scene.named()
      await sleep(3000)
      await scene.rest()
      // The app's window has no pointer in its pictures: one drawn over it shows what is pressed.
      await page.evaluate(() => {
        const at = document.createElement('div')
        at.id = 'film-pointer'
        at.style.cssText = 'position:fixed;left:0;top:0;z-index:2147483647;pointer-events:none;filter:drop-shadow(0 1px 2px rgba(0,0,0,.35))'
        at.innerHTML = '<svg width="26" height="26" viewBox="0 0 24 24"><path d="M4 2l15 11.5-7 .9 4 7.2-3 1.6-3.9-7.3L4 21z" fill="#111" stroke="#fff" stroke-width="1.6" stroke-linejoin="round"/></svg>'
        document.body.append(at)
      })
      let from = [820, 560]
      const pointTo = ([x, y]) => page.evaluate(([x, y]) => { document.getElementById('film-pointer').style.transform = `translate(${x - 4}px, ${y - 2}px)` }, [x, y])
      await pointTo(from)
      const middle = async (what) => {
        const box = await what.evaluate((el) => { const r = el.getBoundingClientRect(); return [r.left, r.top, r.width, r.height] })
        return [box[0] + Math.min(box[2] / 2, 90), box[1] + box[3] / 2]
      }
      const presses = [[YES, () => scene.paneOf(benches[0].sessions[0].title).locator('.approval').getByRole('button', { name: t('Yes'), exact: true })], ...TO.map(([at, i]) => [at, () => nameOf(i)])]
      const MOVE = 12
      const stills = { 30: 'benches-1', 125: 'benches-2', 180: 'benches-3' }
      const frames = join(out, `benches-${lang}-frames`)
      let to = from
      const shoot = await filmer(scene, frames)
      for (let f = 0; f <= END * PER_TICK; f++) {
        const n = f / PER_TICK
        const next = presses.find(([at]) => at >= n)
        if (next && next[0] - n <= MOVE) {
          if (next[0] - n === MOVE) to = await middle(next[1]())
          const part = 1 - (next[0] - n) / MOVE
          const eased = part * part * (3 - 2 * part)
          const at = from.map((v, i) => v + (to[i] - v) * eased)
          await pointTo(at)
          await page.mouse.move(...at)
          if (next[0] === n) {
            await next[1]().click()
            from = to
          }
        }
        await shoot(next?.[0] === n ? 400 : 60)
        if (stills[n]) await take(scene.app, picture(lang, stills[n]))
      }
      film(frames, join(out, `benches-${lang}.mp4`), 10 * PER_TICK)
    } finally {
      await closeApp(scene.app)
    }
  },

  async handback(lang) {
    const w = HANDBACK[lang]
    const END = 318
    const file = 'src/favorites/move.ts'
    const over = (text, from, to) => ({ type: text, at: from, rate: [...text].length / (to - from) })
    const sent = (to) => ({ run: `oyakata session send --to "${to}" --file message.md`, says: `Sent to "${to}"` })
    const scene = await open(lang, {
      stories: {
        s_lead: [
          [{ read: 'docs/favorites.md' }, sent(w.one), sent(w.two), { say: w.split }],
          [{ pause: 200, at: 284 }, over(w.end, 286, 308), { hold: true, at: END + 20 }],
        ],
        s_one: [
          [{ read: file }, { edit: file, at: 5, patch: patch(['  return list'], ['  const next = [...list]', '  next.splice(to, 0, ...next.splice(from, 1))', '  return next']) }, { run: 'pnpm test favorites', at: 14, says: '9 passed' }, over(w.oneDone, 18, 54), { ...sent(w.review), at: 58 }],
          [{ read: file, at: 172 }, { edit: file, at: 178, patch: patch(['  onCancel()'], ['  onCancel(() => setList(before))']) }, over(w.fixing, 182, 208), { run: 'pnpm test favorites', at: 214, says: '10 passed' }, over(w.fixed, 217, 230), { ...sent(w.review), at: 234 }],
        ],
        s_two: [[{ read: 'src/favorites/order.ts' }, over(w.twoFirst, 4, 50), { edit: 'src/favorites/order.ts', at: 62, patch: '-old\n+new' }, over(w.twoNext, 78, 140), { run: 'pnpm test order', at: 160, says: '7 passed' }, over(w.twoLast, 196, 262), { edit: 'src/favorites/order.test.ts', at: 280, patch: '-old\n+new' }, { hold: true }]],
        s_review: [
          [{ run: 'git diff main', at: 72, says: '2 files changed' }, { read: file, at: 80 }, { run: 'pnpm test favorites', at: 88, says: '9 passed' }, over(w.found, 94, 150), { ...sent(w.one), at: 156 }],
          [{ run: 'pnpm test favorites', at: 246, says: '10 passed' }, over(w.pass, 250, 268), { ...sent(w.lead), at: 272 }],
        ],
      },
      size: [1568, 882],
      sidebar: 276,
      scale: 1920 / 1568,
      filmed: [1920, 1080],
      prepare: ({ projects }) => { for (const name of ['recipe-app', 'recipe-api']) repository(join(projects, name), { 'README.md': `# ${name}\n` }) },
      sessions: (projects) => [
        { id: 's_lead', vendor: 'claude', cwd: join(projects, 'recipe-app'), title: w.lead },
        { id: 's_one', vendor: 'claude', cwd: join(projects, 'recipe-app'), title: w.one },
        { id: 's_two', vendor: 'codex', cwd: join(projects, 'recipe-api'), title: w.two, launch: { model: 'gpt-6.2-sol' } },
        { id: 's_review', vendor: 'claude', cwd: join(projects, 'recipe-app'), title: w.review },
      ],
      workbenches: [{ id: 'wb_app', name: w.bench, layout: split('sp', 'column', split('sp_1', 'row', pane('p_1', 's_lead'), pane('p_2', 's_one')), split('sp_2', 'row', pane('p_3', 's_two'), pane('p_4', 's_review'))) }],
    })
    try {
      const started = (id) => until(`${id} running`, () => existsSync(join(scene.userData, `where-${id}`)), 90_000)
      for (const id of ['s_lead', 's_one', 's_review']) await started(id)
      await until(`the box of ${w.two}`, () => scene.paneOf(w.two).locator('.composer textarea').isEnabled(), 90_000)
      await scene.say(w.lead, w.asked)
      await until('the parts given out', () => scene.paneOf(w.lead).getByText(w.split.slice(0, 8)).first().isVisible())
      const mail = (from, to, text) => scene.oyakata(from, 'session', 'send', '--to', to, text)
      for (const [to, text] of [[w.one, w.toOne], [w.two, w.toTwo]]) {
        console.log((await mail('s_lead', to, text)).message ?? 'sent')
        await until(`the message in ${to}`, () => scene.paneOf(to).getByText(text.slice(0, 10)).first().isVisible(), 60_000)
      }
      await scene.named()
      await sleep(3000)
      await scene.rest()
      const frames = join(out, `handback-${lang}-frames`)
      // What the agents' commands above send, by the app's own command.
      const mails = { 60: ['s_one', w.review, w.ask], 158: ['s_review', w.one, w.back], 236: ['s_one', w.review, w.again], 274: ['s_review', w.lead, w.passed] }
      const stills = { 40: 1, 110: 2, 152: 3, 168: 4, 212: 5, 262: 6, 316: 7 }
      const shoot = await filmer(scene, frames)
      for (let f = 0; f <= END * PER_TICK; f++) {
        const n = f / PER_TICK
        if (mails[n]) await mail(...mails[n])
        await shoot(mails[n] ? 400 : 60)
        if (stills[n]) await take(scene.app, picture(lang, `handback-${stills[n]}`))
      }
      film(frames, join(out, `handback-${lang}.mp4`), 10 * PER_TICK)
    } catch (err) {
      console.log('Shown:', await scene.page.locator('.pane').allInnerTexts().catch(() => []))
      await take(scene.app, picture(lang, 'handback-stopped')).catch(() => {})
      throw err
    } finally {
      await closeApp(scene.app)
    }
  },

  async setup(lang) {
    const t = inApp(lang)
    const w = SETUP[lang]
    const END = 352
    const other = BENCHES[lang][1]
    const theirs = other.sessions.map((s, k) => ({ ...s, id: `s_${k}` }))
    const over = (text, from, to) => ({ type: text, at: from, rate: [...text].length / (to - from) })
    const change = (s, at) => ({ edit: s.file, patch: s.vendor === 'codex' ? '-old\n+new' : patch(['old'], ['new']), at })
    const scene = await open(lang, {
      stories: {
        ...Object.fromEntries(theirs.map((s, k) => [s.id, [[{ read: s.file }, change(s), { say: s.answered }], [{ read: s.file }, over(s.first, 250 + k * 8, 300 + k * 6), change(s, 304 + k * 6), over(s.then, 310 + k * 6, END + 20), { hold: true }]]])),
        'new claude': [[{ read: 'src/favorites/list.tsx', at: 128 }, over(w.oneFirst, 134, 196), { edit: 'src/favorites/list.tsx', at: 206, patch: patch(['  return list'], ['  const next = [...list]', '  next.splice(to, 0, ...next.splice(from, 1))', '  return next']) }, over(w.oneNext, 240, 345), { hold: true }]],
        'new codex': [[{ read: 'src/search/index.ts', at: 204 }, over(w.twoFirst, 210, 270), { edit: 'src/search/index.ts', at: 278, patch: '-old\n+new' }, over(w.twoNext, 284, END + 10), { hold: true }]],
      },
      size: [1568, 882],
      sidebar: 276,
      scale: 1920 / 1568,
      filmed: [1920, 1080],
      // The folder opened here is asked about, as any is the first time; those of the other workbench were before.
      env: { OYAKATA_TRUST_ALL_FOLDERS: '' },
      settings: (projects) => ({ trustedFolders: theirs.map((s) => join(projects, s.project)) }),
      prepare: ({ projects }) => { for (const name of ['recipe-app', ...theirs.map((s) => s.project)]) repository(join(projects, name), { 'README.md': `# ${name}\n` }) },
      sessions: (projects) => theirs.map((s) => ({ id: s.id, vendor: s.vendor, cwd: join(projects, s.project), title: s.title, ...(s.vendor === 'codex' ? { launch: { model: 'gpt-6.2-sol' } } : {}) })),
      workbenches: [
        { id: 'wb_other', name: other.name, layout: split('sp', 'row', pane('p_0', 's_0'), split('sq', 'column', pane('p_1', 's_1'), pane('p_2', 's_2'))) },
        { id: 'wb_new', name: w.before, layout: pane('p_new', null) },
      ],
    })
    const { app, page, projects } = scene
    try {
      const bench = (name) => page.locator('.sidebar .workbench-list li', { hasText: name }).first()
      for (const s of theirs) await scene.say(s.title, s.asked)
      for (const s of theirs) await until(`the answer of ${s.title}`, () => scene.paneOf(s.title).getByText(s.answered.slice(0, 10)).first().isVisible())
      for (const s of theirs) await scene.say(s.title, s.now)
      for (const s of theirs) await until(`the words sent to ${s.title}`, () => scene.paneOf(s.title).getByText(s.now.slice(0, 10)).first().isVisible())
      await scene.named()
      await bench(w.before).click()
      // The window that picks a folder is the system's own, and in no picture: it answers at once.
      await app.evaluate(({ dialog }, folder) => { dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [folder] }) }, join(projects, 'recipe-app'))
      await sleep(3000)
      await scene.rest()
      await page.evaluate(() => {
        const at = document.createElement('div')
        at.id = 'film-pointer'
        at.style.cssText = 'position:fixed;left:0;top:0;z-index:2147483647;pointer-events:none;filter:drop-shadow(0 1px 2px rgba(0,0,0,.35))'
        at.innerHTML = '<svg width="26" height="26" viewBox="0 0 24 24"><path d="M4 2l15 11.5-7 .9 4 7.2-3 1.6-3.9-7.3L4 21z" fill="#111" stroke="#fff" stroke-width="1.6" stroke-linejoin="round"/></svg>'
        document.body.append(at)
      })
      const pointTo = ([x, y]) => page.evaluate(([x, y]) => { document.getElementById('film-pointer').style.transform = `translate(${x - 4}px, ${y - 2}px)` }, [x, y])
      const middle = async (what) => {
        const [x, y, width, height] = await what.evaluate((el) => { el.scrollIntoView({ block: 'nearest' }); const r = el.getBoundingClientRect(); return [r.left, r.top, r.width, r.height] })
        return [x + Math.min(width / 2, 90), y + height / 2]
      }
      const frames = join(out, `setup-${lang}-frames`)
      let from = [820, 560]
      await pointTo(from)
      const shoot = await filmer(scene, frames)
      /** Waits for the app without a frame, its clock hardly moving: a program that starts is not waited for in the film. */
      const shown = (what, fn) => until(what, async () => { await page.clock.runFor(5); return fn() }, 60_000)
      const box = () => page.locator('.new-page .composer-box textarea')
      const type = (text, tick, each) => [...text].map((letter, i) => [tick + Math.floor(i * each * PER_TICK) / PER_TICK, null, () => page.keyboard.insertText(letter)])
      const newPage = () => page.locator('.new-page')
      const pick = (label) => newPage().locator('.pick-item', { hasText: label }).first()
      const tab = () => page.locator('.tab', { hasText: w.two.slice(0, 6) }).first()
      const acts = [
        [22, () => page.locator('.sidebar').getByRole('button', { name: t('New session') }).first(), async (at) => { await page.mouse.click(...at()); await shown('the New session page', () => newPage().isVisible()) }],
        [44, () => pick(t('Choose a folder…')), async (at) => { await page.mouse.click(...at()); await shown('the folder chosen', () => newPage().locator('.pick-item[aria-checked="true"]', { hasText: 'recipe-app' }).isVisible()) }],
        [62, box, async (at) => page.mouse.click(...at())],
        ...type(w.one, 66, lang === 'ja' ? 0.8 : 0.4),
        [96, null, async () => { await page.keyboard.press('Enter'); await shown('the question of trust', () => page.getByRole('button', { name: t('Trust this folder') }).isVisible()) }],
        [118, () => page.getByRole('button', { name: t('Trust this folder') }), async (at) => { await page.mouse.click(...at()); await shown('the first session', async () => !(await page.getByRole('button', { name: t('Trust this folder') }).isVisible()) && page.locator('.pane').getByText(w.one.slice(0, 10)).first().isVisible()) }],
        [140, () => page.locator('.sidebar').getByRole('button', { name: t('New session') }).first(), async (at) => { await page.mouse.click(...at()); await shown('the New session page once more', () => newPage().isVisible()) }],
        [156, () => pick('Codex'), async (at) => page.mouse.click(...at())],
        [168, box, async (at) => page.mouse.click(...at())],
        ...type(w.two, 170, lang === 'ja' ? 0.8 : 0.45),
        [194, null, async () => { await page.keyboard.press('Enter'); await shown('the second session', async () => (await tab().count()) > 0 && !(await newPage().isVisible())) }],
        // The tab is taken to the right edge, where it opens a pane of its own.
        [212, tab, async (at) => { await page.mouse.move(...at()); await page.mouse.down() }],
        [230, async () => { const r = await page.locator('.pane').first().evaluate((el) => { const r = el.getBoundingClientRect(); return [r.right - 40, r.top + r.height / 2] }); return r }, async () => { await page.mouse.up(); await shown('two panes', async () => (await page.locator('.pane').count()) === 2) }],
        [250, () => bench(w.before).locator('.workbench'), async (at) => { await page.mouse.dblclick(...at()); await shown('the box of the name', () => page.locator('.wb-edit').isVisible()); await page.keyboard.press(process.platform === 'darwin' ? 'Meta+A' : 'Control+A') }],
        ...type(w.name, 258, lang === 'ja' ? 1.6 : 1.2),
        [276, null, () => page.keyboard.press('Enter')],
        [296, () => bench(other.name).locator('.workbench'), async (at) => page.mouse.click(...at())],
        [326, () => bench(w.name).locator('.workbench'), async (at) => page.mouse.click(...at())],
      ].sort((a, b) => a[0] - b[0])
      const stills = { 50: 1, 104: 2, 200: 3, 224: 4, 246: 5, 268: 6, 312: 7, 345: 8 }
      const MOVE = 13
      const moves = acts.filter(([, where]) => where)
      let to = from
      let begun = null
      for (let f = 0; f <= END * PER_TICK; f++) {
        const n = f / PER_TICK
        const next = moves.find(([at]) => at >= n)
        if (next && next[0] - n <= MOVE) {
          if (begun !== next) {
            begun = next
            const where = await next[1]()
            to = Array.isArray(where) ? where : await middle(where)
          }
          const part = 1 - (next[0] - n) / MOVE
          const eased = part * part * (3 - 2 * part)
          const at = from.map((v, i) => v + (to[i] - v) * eased)
          await pointTo(at)
          await page.mouse.move(...at)
        }
        let acted = false
        for (const [at, where, act] of acts) {
          if (Math.abs(at - n) > 0.001) continue
          await act(() => to)
          acted ||= !!where
          if (where) from = to
        }
        await shoot(acted ? 300 : 60)
        if (stills[n]) await take(app, picture(lang, `setup-${stills[n]}`))
      }
      film(frames, join(out, `setup-${lang}.mp4`), 10 * PER_TICK)
    } catch (err) {
      console.log('Shown:', await page.locator('.sidebar, .pane').allInnerTexts().catch(() => []))
      await take(app, picture(lang, 'setup-stopped')).catch(() => {})
      throw err
    } finally {
      await closeApp(app)
    }
  },

  async item(lang, w) {
    const t = inApp(lang)
    const scene = await open(lang, {
      stories: { s_lead: [], s_stock: [[{ read: 'src/stock/level.ts' }, { edit: 'src/stock/level.ts', patch: patch(['const LOW = 5'], ['const LOW_BY_DEFAULT = 5', 'const lowOf = (item) => item.low ?? LOW_BY_DEFAULT']) }, { run: 'pnpm test stock', says: '8 passed' }, { say: w.stockTyped }]] },
      prepare: ({ projects }) => { for (const name of ['shop-api', 'shop-plan']) repository(join(projects, name), { 'README.md': `# ${name}\n` }) },
      sessions: (projects) => [
        { id: 's_lead', vendor: 'claude', cwd: join(projects, 'shop-plan'), title: w.lead },
        { id: 's_stock', vendor: 'claude', cwd: join(projects, 'shop-api'), title: w.stock },
      ],
      workbenches: [{ id: 'wb_shop', name: w.shop, layout: split('sp', 'row', pane('p_1', 's_lead'), pane('p_2', 's_stock')) }],
    })
    try {
      const { page } = scene
      await scene.say(w.stock, w.stockAsk)
      await until('its answer', () => scene.paneOf(w.stock).getByText(w.stockTyped.slice(0, 12)).first().isVisible())
      await scene.oyakata('s_lead', 'item', 'add', w.item, '--goal', w.itemGoal, '--link', w.stock)
      for (const [title, goal] of w.itemsMore) await scene.oyakata('s_lead', 'item', 'add', title, '--goal', goal)
      for (const n of ['1', '2', '3']) await scene.oyakata('s_lead', 'item', 'set', n, '--active')
      await page.locator('.sidebar .side-nav', { hasText: t('Items') }).click()
      const row = page.locator('.items-row', { hasText: w.item })
      await row.locator('.items-pick').click()
      const start = row.getByRole('button', { name: t('Start session') })
      await start.waitFor()
      await scene.named()
      await scene.rest()
      await take(scene.app, picture(lang, 'item'))
      await start.click()
      await until('the New session page with the words of the item', async () => (await page.locator('.new-page .composer-box textarea').inputValue()).startsWith(w.item))
      await scene.rest()
      await take(scene.app, picture(lang, 'item-new-session'), { settle: 2500 })
    } finally {
      await closeApp(scene.app)
    }
  },

  async phone(lang, w) {
    const t = inApp(lang)
    const port = 20000 + Math.floor(Math.random() * 20000)
    const pull = { number: 42, title: w.prTitle, state: 'OPEN', isDraft: false, url: 'https://github.com/example/shop-web/pull/42', headRefName: 'show-more', baseRefName: 'main' }
    const scene = await open(lang, {
      stories: {
        s_old: [[{ run: 'pnpm db copy orders_2024', says: '18240', at: 1 }, { say: w.phoneSay }, { ask: 'pnpm db move orders_2024 archive', reason: w.phoneReason }]],
        s_returns: [[{ edit: 'guide/returns.md', patch: patch(['TODO'], ['# Returns']), at: 2 }, { say: w.phoneDocsSay }]],
      },
      scale: 1,
      settings: { mobile: true },
      env: { OYAKATA_MOBILE_PORT: String(port), OYAKATA_TEST_TAILSCALE: JSON.stringify({ installed: true, running: true, host: 'desk.example.ts.net', ownerLogin: 'owner@example.com', httpsReady: true }) },
      prepare: ({ userData, projects }) => {
        for (const name of ['shop-api', 'docs']) repository(join(projects, name), { 'README.md': `# ${name}\n` })
        const web = repository(join(projects, 'shop-web'), { 'src/pages/orders.tsx': 'export const Orders = ({ orders }) => (\n  <OrderList orders={orders} />\n)\n' })
        git(web.dir, 'switch', '-q', '-c', 'show-more')
        web.put({ 'src/pages/orders.tsx': 'export const Orders = ({ orders, next }) => (\n  <>\n    <OrderList orders={orders} />\n    {next && <button onClick={showMore}>Show more</button>}\n  </>\n)\n' })
        git(web.dir, 'commit', '-q', '-am', 'Show more orders')
        const put = (name, value) => (writeFileSync(join(userData, name), JSON.stringify(value)), join(userData, name))
        const ago = (minutes) => new Date(Date.now() - minutes * 60_000).toISOString()
        return {
          OYAKATA_E2E_PULL_REQUESTS: put('pulls.json', [pull]),
          OYAKATA_E2E_PULL_REQUEST_CHECKS: put('checks.json', { 42: [{ name: 'build', bucket: 'pass' }, { name: 'unit tests', bucket: 'pass' }, { name: 'screen checks', bucket: 'pending' }] }),
          OYAKATA_E2E_PULL_REQUEST_VIEW: put('view.json', { 42: { description: w.prBody, comments: [], reviews: [] } }),
          OYAKATA_E2E_REVIEW_COMMENTS: put('comments.json', { login: 'sample-shop', comments: [{ id: 81, path: 'src/pages/orders.tsx', line: 4, body: w.prComment, created_at: ago(12), diff_hunk: '@@ -1,3 +1,6 @@\n+    <OrderList orders={orders} />\n+    {next && <button onClick={showMore}>Show more</button>}', user: { login: 'aiko' }, pull_request_url: 'https://api.github.com/repos/example/shop-web/pulls/42' }] }),
        }
      },
      sessions: (projects) => [
        { id: 's_old', vendor: 'claude', cwd: join(projects, 'shop-api'), title: w.phoneTitle },
        { id: 's_returns', vendor: 'claude', cwd: join(projects, 'docs'), title: w.phoneDocs },
        { id: 's_web', vendor: 'claude', cwd: join(projects, 'shop-web'), title: w.web, worktree: { root: join(projects, 'shop-web'), path: join(projects, 'shop-web'), branch: 'show-more' } },
      ],
      workbenches: [
        { id: 'wb_shop', name: w.shop, layout: split('sp', 'row', pane('p_1', 's_old'), pane('p_2', 's_returns')) },
        { id: 'wb_empty', name: w.empty, layout: pane('p_0', null) },
      ],
    })
    try {
      const { app, page } = scene
      await scene.oyakata('s_old', 'item', 'add', w.itemsMore[0][0], '--goal', w.itemsMore[0][1])
      await scene.oyakata('s_old', 'item', 'ask', '1', w.question, '--choice', w.choices[0], '--choice', w.choices[1], '--recommend', '1', '--detail', w.questionDetail)
      await scene.say(w.phoneTitle, w.phoneAsk)
      await scene.say(w.phoneDocs, w.phoneDocsAsk)
      // Away from them before they answer, so they wait for the person. The one that asks comes first: it is the one shown open.
      await sleep(1500)
      await page.locator('.sidebar .workbench-list li', { hasText: w.empty }).first().click()
      await scene.paneOf(w.phoneTitle).waitFor({ state: 'hidden' })
      await sleep(1000)
      scene.tick(1)
      await sleep(4000)
      scene.tick(2)
      const code = await page.evaluate(async () => (await window.oyakata.mobilePair())?.code)
      const opened = app.waitForEvent('window')
      await app.evaluate(({ BrowserWindow }, url) => {
        const w = new BrowserWindow({ width: 780, height: 1688, useContentSize: true, frame: false, x: -32000, y: -32000, show: false, skipTaskbar: true, focusable: false, webPreferences: { backgroundThrottling: false, zoomFactor: 2 } })
        w.once('ready-to-show', () => {
          w.showInactive()
          // Taller than the screen, which a window can only be once it is there.
          w.setContentSize(780, 1688)
        })
        void w.loadURL(url)
      }, `http://127.0.0.1:${port}/#pair=${code}`)
      const phone = await opened
      const turns = phone.locator('.phone-turns')
      await until('three things in Your turn', async () => (await turns.locator('.turn-list > li').count()) === 3 && (await turns.locator('.approval').count()) === 1, 40_000).catch(async (err) => {
        throw new Error(`${err.message}; the phone shows: ${await phone.locator('body').innerText()}`)
      })
      await phone.getByRole('button', { name: t('Not now') }).click()
      // As on a phone: no scroll bar at the side, and nothing pointed at.
      await phone.addStyleTag({ content: '::-webkit-scrollbar { display: none; }' })
      await phone.mouse.move(190, 2)
      await until('the phone at its size', () => phone.evaluate(() => innerHeight >= 830), 10_000)
      await take(app, picture(lang, 'phone-your-turn'), { phone: true, settle: 1500 })
      await phone.locator('.phone-sessions .phone-session', { hasText: w.web }).first().click()
      await phone.locator('.phone-changes').click()
      const list = phone.locator('.phone-over').last()
      const words = list.getByRole('button', { name: t('Read the description, comments and reviews') })
      await until('the pull request', async () => {
        if (await words.count()) return true
        await list.getByRole('button', { name: t('Refresh') }).click()
        await sleep(1500)
        return false
      }, 60_000).catch(async (err) => {
        throw new Error(`${err.message}; the phone shows: ${await list.innerText()}`)
      })
      await words.click()
      const thread = list.locator('li', { hasText: w.prComment })
      await thread.getByRole('button', { name: t('Reply…') }).click({ timeout: 10_000 }).catch(async (err) => {
        throw new Error(`${err.message}; the phone shows: ${await list.innerText()}`)
      })
      await thread.getByRole('textbox').fill(w.prReply)
      await phone.mouse.move(190, 2)
      await take(app, picture(lang, 'phone-pr-reply'), { phone: true, settle: 1200 })
    } finally {
      await closeApp(scene.app)
    }
  },

  async far(lang, w) {
    if (!farHere) return console.log(`far: left out, as it needs GitHub's machine with ${FAR} set up`)
    const folder = `${FAR_FOLDER}/${lang}/shop-api`
    const before = 'export async function importOrders(file) {\n  for (const order of await readOrders(file)) {\n    await db.orders.insert(order)\n  }\n}\n'
    const after = 'const BATCH = 500\n\nexport async function importOrders(file) {\n  const orders = await readOrders(file)\n  for (let i = 0; i < orders.length; i += BATCH) {\n    await db.orders.insertMany(orders.slice(i, i + BATCH))\n  }\n}\n'
    const there = repository(folder, { 'README.md': '# shop-api\n', 'src/import/orders.js': before })
    git(there.dir, 'switch', '-q', '-c', 'faster-import')
    there.put({ 'src/import/orders.js': after, 'src/import/orders.test.js': "import { importOrders } from './orders.js'\n\ntest('writes every order once, 500 at a time', async () => {\n  const calls = await importOrders('fixtures/1200-orders.csv')\n  expect(calls).toBe(3)\n})\n" })
    const stories = {
      s_far: [[{ read: 'src/import/orders.js' }, { edit: 'src/import/orders.js', patch: patch(before.trimEnd().split('\n'), after.trimEnd().split('\n')) }, { write: 'src/import/orders.test.js', text: 'test()' }, { run: 'npm test import', says: '6 passed' }, { say: w.farSay }, { ask: 'npm run import -- --file last-night.csv', reason: w.farReason }]],
      s_page: [[{ read: 'src/pages/admin.tsx' }, { edit: 'src/pages/admin.tsx', patch: '-  <h1>Import</h1>\n+  <h1>Import</h1>\n+  <LastImport />' }, { say: w.farWebSay }]],
    }
    // Claude Code there: on the PATH of the user there, as an installed one is.
    const bin = `${FAR_FOLDER}/bin`
    mkdirSync(bin, { recursive: true })
    writeFileSync(join(bin, 'claude.mjs'), claudeStandIn({ stories, clock: join(bin, 'clock') }))
    writeFileSync(join(bin, 'claude.cmd'), '@echo off\r\nnode "%~dp0claude.mjs" %*\r\n')
    const path = execFileSync('powershell', ['-NoProfile', '-Command', "[Environment]::GetEnvironmentVariable('Path', 'User')"], { encoding: 'utf8', windowsHide: true }).trim()
    if (!path.includes('C:\\work\\bin')) execFileSync('powershell', ['-NoProfile', '-Command', `[Environment]::SetEnvironmentVariable('Path', 'C:\\work\\bin;' + [Environment]::GetEnvironmentVariable('Path', 'User'), 'User')`], { windowsHide: true })
    const place = `ssh://${FAR}/${folder}`
    const scene = await open(lang, {
      stories,
      // Room for the name of the machine.
      sidebar: 320,
      settings: { trustedFolders: [place] },
      prepare: ({ projects }) => void repository(join(projects, 'shop-web'), { 'README.md': '# shop-web\n' }),
      sessions: (projects) => [
        { id: 's_far', vendor: 'claude', cwd: place, title: w.farTitle },
        { id: 's_page', vendor: 'codex', cwd: join(projects, 'shop-web'), title: w.farWeb },
      ],
      workbenches: [
        { id: 'wb_empty', name: w.empty, layout: pane('p_0', null) },
        { id: 'wb_shop', name: w.shop, layout: split('sp', 'row', pane('p_1', 's_far'), pane('p_2', 's_page')) },
      ],
    })
    try {
      const { page } = scene
      const put = await page.evaluate((name) => window.oyakata.connectMachine({ kind: 'ssh', name }, true), FAR)
      if (!put.ok) throw new Error(`${FAR} was not reached: ${JSON.stringify(put)}`)
      await page.locator('.sidebar .workbench-list li', { hasText: w.shop }).first().click()
      await scene.say(w.farWeb, w.farWebAsk)
      await scene.say(w.farTitle, w.farAsk)
      await until('the question from there', () => scene.paneOf(w.farTitle).locator('.approval').isVisible(), 120_000)
      await scene.rest()
      await take(scene.app, picture(lang, 'far-chat'), { settle: 2000 })
      // The changes made there, beside the chat.
      await scene.paneOf(w.farTitle).locator('.composer textarea').click()
      const side = page.locator('.right-side')
      if (!(await side.isVisible())) await page.locator('.side-toggle').click()
      await side.getByRole('tab', { name: inApp(lang)('Changes') }).click()
      await until('the changes there', async () => (await side.innerText()).includes('orders.test.js'), 60_000)
      await scene.rest()
      await take(scene.app, picture(lang, 'far-changes'), { settle: 2500 })
    } finally {
      await closeApp(scene.app)
    }
  },
}

/** The frames as a film, where there is ffmpeg. Without it they are left as they are. */
function film(frames, file, perSecond = 10) {
  const made = spawnSync('ffmpeg', ['-y', '-loglevel', 'error', '-framerate', String(perSecond), '-i', join(frames, '%04d.png'), '-vf', 'pad=ceil(iw/2)*2:ceil(ih/2)*2', '-c:v', 'libx264', '-crf', '18', '-pix_fmt', 'yuv420p', file], { encoding: 'utf8', windowsHide: true })
  console.log(made.status === 0 ? `Wrote ${file}` : `No film (${made.error?.message ?? made.stderr.trim()}); the frames are in ${frames}, ${perSecond} a second`)
  if (made.status === 0 && perSecond > 10) rmSync(frames, { recursive: true, force: true })
}

let failed = 0
for (const name of asked) if (!SCENES[name]) throw new Error(`No such scene: ${name}. There are ${Object.keys(SCENES).join(', ')}`)
for (const lang of languages) {
  for (const name of asked.length ? asked : Object.keys(SCENES)) {
    try {
      // A film is made anew when an agent was slow to take its message.
      for (let left = name === 'handback' ? 2 : 0; ; left--) {
        try {
          await SCENES[name](lang, WORDS[lang])
          break
        } catch (err) {
          if (!left) throw err
          console.log(`Once more: ${name}, ${lang} (${err.message})`)
        }
      }
      console.log(`Done: ${name}, ${lang}`)
    } catch (err) {
      failed++
      console.error(`FAILED: ${name}, ${lang}\n`, err)
    }
  }
}
process.exit(failed ? 1 : 0)
