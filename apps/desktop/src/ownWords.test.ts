import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { changeItem, itemsWorkStarted, KEY_IN_COMMAND, type Item, type ItemActor, type ItemChange } from '@oyakata/core'
import { whyReplaced } from './shared/hostRenewal.ts'
import { FIXED_PORT, PORT_IN_SCRIPT, PORT_UNKNOWN } from './main/previewStart.ts'
import { ja } from './renderer/src/i18n.ja.ts'
import { botProblem, itemLogLines, requestDetail, requestSays, runDetail, whyNotStarted, worktreeProblem } from './renderer/src/ownWords.ts'

// The histories keep the app's own words in English; the screens show them in the person's language.

const fill = (text: string, values?: Record<string, string | number>) => text.replace(/\{(\w+)\}/g, (all, key: string) => String(values?.[key] ?? all))
const en = fill
const inJapanese = (text: string, values?: Record<string, string | number>) => fill((ja as Record<string, string>)[text] ?? text, values)

test('a missing edit diff is marked even with a reason or requested folder', () => {
  for (const detail of ['Save', 'Write access to /work', 'Save\nWrite access to /work']) {
    const request = { toolName: 'Edit', summary: '/work', detail }
    assert.equal(requestDetail({ ...request, diffUnavailable: true }, en), 'Diff: Unknown\n' + detail)
    assert.equal(requestDetail(request, en), detail)
  }
})

test('only the words the app puts in place of none are translated', () => {
  const t = (text: string) => `[${text}]`
  const write = { toolName: 'Tool', summary: 'A tool', detail: 'A command' }
  assert.deepEqual([requestSays(write, 'toolName', t), requestSays(write, 'summary', t), requestDetail(write, t)], ['Tool', 'A tool', 'A command'])
  const own = { ...write, appWords: ['toolName', 'summary', 'detail'] }
  assert.deepEqual([requestSays(own, 'toolName', t), requestSays(own, 'summary', t), requestDetail(own, t)], ['[Tool]', '[A tool]', '[A command]'])
})

/** An item's log after `changes`, made by the code that writes it. */
function logAfter(changes: [ItemChange, ItemActor?][]): Item['log'] {
  let items: Item[] = []
  for (const [change, actor] of changes) {
    const made = changeItem(items, 1, change, actor ?? { session: 's_a' }, { now: 1, working: () => false })
    assert.ok(made.ok, made.ok ? '' : made.error)
    items = made.items
  }
  return items[0]!.log
}

const shown = (log: Item['log'], t: typeof en) => itemLogLines(log, t).map((l) => l.what).reverse()

test('each line the app writes in an item’s log is shown in Japanese, with what was said as it was', () => {
  const log = logAfter([
    [{ kind: 'add', title: 'Release' }],
    [{ kind: 'set', to: 'active' }],
    [{ kind: 'set', to: 'planned' }],
    [{ kind: 'set', to: 'waiting', text: 'the review' }],
    [{ kind: 'link', sessions: [], urls: ['https://example.com/1'] }],
    [{ kind: 'ask', question: 'Ship: now?\nOr later?', choices: ['Yes', 'No'] }],
    [{ kind: 'answer', choice: 0 }, 'person'],
    [{ kind: 'done', result: 'Out' }],
    [{ kind: 'set', to: 'active' }],
    [{ kind: 'done', result: 'Out (again)', force: { reason: 'late (very)' } }],
    [{ kind: 'set', to: 'active' }],
    [{ kind: 'done', force: { reason: 'late (very)' } }],
    [{ kind: 'set', to: 'active' }],
    [{ kind: 'done' }],
    [{ kind: 'set', to: 'active' }],
    [{ kind: 'cancel', reason: 'Not needed' }],
  ])
  assert.deepEqual(shown(log, inJapanese), [
    '追加', '進行中', '予定', '待機中：the review', 'リンクしました：https://example.com/1', '質問：Ship: now?\nOr later?', '回答：Yes', '完了：Out',
    'もう一度開きました', '完了（強制：late (very)）：Out (again)', 'もう一度開きました', '完了（強制：late (very)）', 'もう一度開きました', '完了', 'もう一度開きました', 'キャンセル：Not needed',
  ])
  // In English it reads as it is kept.
  assert.deepEqual(shown(log, en), log.map((l) => l.what))
})

test('an item moved, and one taken up or passed on', () => {
  const add: [ItemChange] = [{ kind: 'add', title: 'Release' }]
  const asked: [ItemChange] = [{ kind: 'ask', question: 'Now?', choices: ['Yes', 'No'] }]
  assert.deepEqual(shown(logAfter([add, asked, [{ kind: 'assign', to: { bot: 'b' }, name: 'Docs keeper' }, 'person'], [{ kind: 'assign', to: 'person', name: 'the person' }, 'person']]), inJapanese).slice(2),
    ['Docs keeper に移動しました', '回答待ちの質問を取り下げました：Now?', 'あなたに移動しました'])
  const suggest: [ItemChange, ItemActor] = [{ kind: 'suggest', title: 'Tidy', why: 'Old', ask: 'Tidy it' }, { lookAround: 'b' }]
  assert.deepEqual(shown(logAfter([suggest, [{ kind: 'take' }, 'person']]), inJapanese), ['提案', '引き受けました'])
  assert.deepEqual(shown(logAfter([suggest, [{ kind: 'cancel', reason: 'Dismissed' }, 'person']]), inJapanese), ['提案', '見送りました'])
  const started = itemsWorkStarted([{ ...changedItem(), links: { sessions: ['s_b'], urls: [] } }], 's_b', 2).items[0]!
  assert.equal(shown(started.log, inJapanese).at(-1), '進行中：リンクしたセッションが作業を始めました')
})

function changedItem(): Item {
  const made = changeItem([], 1, { kind: 'add', title: 'Release' }, 'person', { now: 1, working: () => false })
  assert.ok(made.ok)
  return made.item
}

test('whether an answer was sent is said in the answer’s line, and a note in own words stays as it is', () => {
  const line = (what: string) => ({ at: 1, by: 's_a', what })
  const log = [line('Answered: Yes'), line('The session that asked was not running; it was started to take the answer'), line('The answer was sent to the session that asked'), line('Notes drafted'), line('The answer was sent to the session that asked')]
  assert.deepEqual(shown(log, en), ['Answered: Yes (the session that asked was started to take it) (sent to the session that asked)', 'Notes drafted', 'The answer was sent to the session that asked'])
  assert.deepEqual(shown(log, inJapanese), ['回答：Yes （渡すために、質問したセッションを開始しました） （質問したセッションに送りました）', 'Notes drafted', '質問したセッションに回答を送りました'])
})

test('a scheduled run’s history says how it went in Japanese, with a command’s last line as it was', () => {
  const said = (detail: string) => runDetail(detail, inJapanese)
  assert.equal(said('exit code 1: could not start: x'), '終了コード 1: could not start: x')
  assert.equal(said('exit code 3'), '終了コード 3')
  assert.equal(said('did not end in 30 minutes: 12 of 40'), '30 分以内に終わりませんでした: 12 of 40')
  assert.equal(said('could not start'), '開始できませんでした')
  assert.equal(said('The folder is not there: C:\\work: old'), 'フォルダーがありません：C:\\work: old')
  assert.equal(said('Given to the bot: #12 opened'), 'ボットに渡しました：#12 opened')
  assert.equal(said('3 files checked: all good'), '3 files checked: all good')
  assert.equal(runDetail('exit code 1: no such file', en), 'exit code 1: no such file')
})

/** The texts with places in them that a file of the main process answers a refusal with, each place filled in. */
function refusals(file: string): string[] {
  const code = readFileSync(new URL(file, import.meta.url), 'utf8')
  const texts = [...code.matchAll(/ok: false, error: (?:[^`'\n]*\? )?`([^`\n]+)`/g)].map((m) => m[1]!)
  assert.ok(texts.length > 0, `nothing found in ${file}: update the pattern`)
  // Another repository's own refusal, named: it is one of the others.
  return texts.filter((text) => !text.includes('next.error')).map((text) => text.replace(/\$\{[^}]*\}\)?\}?/g, 'web-1'))
}

test('why a worktree was not made is shown in Japanese, with the names as they are', () => {
  for (const said of [...refusals('./main/worktrees.ts'), ...refusals('./main/moveTarget.ts')]) {
    const shown = worktreeProblem(said, inJapanese)
    assert.match(shown, /[ぁ-ん]/, said)
    assert.match(shown, /web-1/, said)
    assert.equal(worktreeProblem(said, en), said)
  }
  assert.equal(worktreeProblem('api: The name fox is taken. Please choose another.', inJapanese), 'api: 「fox」という名前はすでに使われています。別の名前にしてください。')
  assert.equal(worktreeProblem('fatal: could not lock config file', inJapanese), 'fatal: could not lock config file')
})

test('why a session did not start, or a bot stopped, is shown in Japanese where the words are the app’s', () => {
  assert.equal(whyNotStarted('The folder is not there: C:\\work', inJapanese), 'フォルダーがありません：C:\\work')
  assert.match(whyNotStarted('The agent did not open a conversation within 60 seconds. Check that its command runs in a terminal, then start it again.', inJapanese), /60 秒以内/)
  assert.match(whyNotStarted('devbox: another machine answers to this name now, so the setup command was not run.', inJapanese), /^devbox：.*[ぁ-ん]/)
  assert.match(whyNotStarted('devbox: another machine answers to this name now, so nothing was started.', inJapanese), /^devbox：.*[ぁ-ん]/)
  assert.match(whyNotStarted('my tool was not found on me@dev-box.example. Install it there, then restart this session.', inJapanese), /^my tool が me@dev-box\.example に見つかりません/)
  assert.match(whyNotStarted(KEY_IN_COMMAND, inJapanese), /[ぁ-ん]/)
  assert.equal(whyNotStarted('spawn claude ENOENT', inJapanese), 'spawn claude ENOENT')
  // A preview's port, in the words main/previewStart.ts says (previewStart.test.ts has them whole).
  for (const why of [FIXED_PORT(3000), PORT_IN_SCRIPT(3000, 'dev'), PORT_UNKNOWN(3000)]) {
    assert.match(whyNotStarted(why, inJapanese), /^ポート 3000 は使用できません。/, why)
    assert.equal(whyNotStarted(why, en), why)
  }
  // On another machine: what the app says of it, and what ssh said as it was.
  assert.match(whyNotStarted('devbox: Its session host did not answer', inJapanese), /^devbox: [^a-z]*$/)
  assert.equal(whyNotStarted('devbox: Permission denied (publickey).', inJapanese), 'devbox: Permission denied (publickey).')
  const old = whyReplaced({ fingerprint: 'an older one', renewal: 0, terminals: [1, 2] }, { fingerprint: 'this one', installed: true })
  const replace = `The session host on devbox must be replaced first, which ends its 2 sessions: ${old}`
  assert.match(whyNotStarted(replace, inJapanese), /devbox のセッションホスト.* 2 件/)
  assert.equal(whyNotStarted(replace, en), replace)
  assert.equal(botProblem('Its agent stopped (1).', inJapanese), 'エージェントが終了しました（終了コード 1）。')
  assert.equal(botProblem('Not logged in · Please run /login', inJapanese), 'Not logged in · Please run /login')
})

test('why a run did not start on another machine is shown in the words of the app', () => {
  assert.equal(runDetail('could not connect to box, so nothing was started: ssh: no route', inJapanese), 'box に接続できませんでした：ssh: no route')
  assert.equal(runDetail('the folder is not trusted on box, so nothing was started: /home/me/api', inJapanese), 'box のフォルダーが信頼されていません：/home/me/api。スケジュールを保存すると確認できます。')
  assert.equal(runDetail('the folder is not there on box: /home/me/api', inJapanese), 'box にフォルダーがありません：/home/me/api')
  assert.equal(runDetail('Codex was not found on box, so nothing was started', inJapanese), 'box に Codex が見つかりません')
  assert.equal(runDetail("box has nothing of the app's yet; the person connects to it once, from the New session page", en), 'Oyakata’s parts are not on box. Connect to it once from the New session page.')
})

test('a line saved before its shown wording changed is shown with the new words', () => {
  const t = (text: string) => text
  assert.equal(runDetail('Paused: its session may do more now than this task starts with', t), 'Paused: the session it continues in now has more permissions than this task starts with')
  assert.equal(itemLogLines([{ at: 1, by: 'you', what: 'Canceled: the person canceled it' }], t)[0]!.what, 'Canceled by you')
})
