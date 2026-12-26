// What the checks of a Claude Code chat on another machine have in common of its history: the
// session removed, its conversation stays there, and the History tab resumes it. One begun there without
// the app is listed too while the machine is connected.

const BEGUN_THERE = 'b1e90000-0000-4000-8000-000000000001'

/** `app`, for the folder of the one begun there to be one nobody trusted; `chat`: `begunIn`, the folder of that one there, which nothing was trusted in before, and `ranThere`, whether the agent ran in it; the session's title, its machine's name, a line of the conversation, and its record there (by the conversation's ID). */
export async function checkHistoryThere(app, page, check, until, chat) {
  const pane = () => page.locator('.pane').first().innerText()
  const sessions = async () => (await page.evaluate(() => window.oyakata.loadState())).sessions
  const conversation = (await sessions()).find((s) => s.title === chat.title).vendorSessionId
  const remove = async () => {
    await page.evaluate(() => { window.confirm = (question) => { window.asked = question; return true } })
    await page.locator('.sidebar .session').filter({ hasText: chat.title }).first().click({ button: 'right' })
    await page.locator('.menu-item').filter({ hasText: 'Remove…' }).first().click()
    return until(async () => !(await sessions()).some((s) => s.vendorSessionId === conversation), 60_000)
  }
  check('its session is removed', await remove())
  check('the question says the History tab resumes it', (await page.evaluate(() => window.asked)).includes('you can resume it from the History tab'), await page.evaluate(() => window.asked))
  if (!(await page.locator('.right-side').isVisible())) await page.locator('.side-toggle').click()
  const side = page.locator('.right-side')
  await side.getByRole('tab', { name: 'History' }).click()
  await side.getByRole('radio', { name: 'All' }).click()
  const row = side.locator('.history-row').filter({ hasText: chat.title })
  const resume = () => row.locator('.history-head').dblclick()
  check('the History tab lists it, with its machine', await until(async () => (await row.locator('.history-meta').innerText()).startsWith(chat.machine)), await side.innerText())
  await resume()
  check('resumed, the conversation shows', await until(async () => (await page.locator('.pane .chat').first().innerText()).toLowerCase().includes(chat.said.toLowerCase()), 120_000), (await pane().catch(() => '')).slice(-600))
  const box = page.locator('.composer textarea')
  await until(() => box.isEnabled(), 60_000)
  await box.fill('hello again')
  await box.press('Enter')
  check('and goes on in the same record', await until(async () => (await page.locator('.pane .chat').first().innerText()).includes('Got it: hello again') && chat.readRecord(conversation).includes('hello again'), 60_000), (await pane().catch(() => '')).slice(-600))

  if (chat.moveFolder) {
    check('it is removed, and its folder there moved away', await remove())
    chat.moveFolder(true)
    await resume()
    check('with its folder not there, resuming it says so', await until(async () => (await pane()).includes('The folder is not there'), 60_000), (await pane().catch(() => '')).slice(-600))
    chat.moveFolder(false)
  }

  // One begun there in a terminal, say: no session of the app ever had it.
  const line = (o) => JSON.stringify({ sessionId: BEGUN_THERE, cwd: chat.begunIn, timestamp: '2026-12-01T09:00:00.000Z', ...o })
  chat.writeRecord(BEGUN_THERE, [
    line({ type: 'user', uuid: 'b1e90000-0000-4000-8000-0000000000a1', parentUuid: null, message: { role: 'user', content: 'Paint the shed' } }),
    line({ type: 'assistant', uuid: 'b1e90000-0000-4000-8000-0000000000a2', parentUuid: 'b1e90000-0000-4000-8000-0000000000a1', message: { id: 'msg_shed', role: 'assistant', content: [{ type: 'text', text: 'The shed is green.' }] } }),
    '',
  ].join('\n'))
  await side.getByRole('button', { name: 'Refresh' }).click()
  const begun = side.locator('.history-row').filter({ hasText: 'Paint the shed' })
  check('one begun there without the app is listed, with its machine', await until(async () => (await begun.locator('.history-meta').innerText()).startsWith(chat.machine), 60_000), await side.innerText())
  await begun.locator('.history-head').click({ button: 'right' })
  check('and is not offered to be taken off the list, which it would come back to', (await page.locator('.menu-item').filter({ hasText: 'Copy conversation ID' }).isVisible()) && (await page.locator('.menu-item').filter({ hasText: 'Remove from history' }).count()) === 0)
  await page.keyboard.press('Escape')
  const trustAll = (value) => app.evaluate((_electron, to) => { process.env.OYAKATA_TRUST_ALL_FOLDERS = to }, value)
  await trustAll('')
  await begun.locator('.history-head').dblclick()
  const trust = page.locator('.pane .folder-trust').getByRole('button', { name: 'Trust this folder' })
  check('resumed, it is first asked whether its folder is trusted', await until(() => trust.isVisible(), 60_000), (await pane().catch(() => '')).slice(-600))
  check('and nothing runs there before the answer', !chat.ranThere())
  await trust.click()
  await trustAll('1')
  check('then what was said in it shows', await until(async () => (await page.locator('.pane .chat').first().innerText()).includes('The shed is green.'), 120_000), (await pane().catch(() => '')).slice(-600))
  check('and its agent runs there', await until(() => chat.ranThere(), 60_000), (await pane().catch(() => '')).slice(-600))
  await page.locator('.sidebar .session').filter({ hasText: 'Paint the shed' }).first().click({ button: 'right' })
  await page.locator('.menu-item').filter({ hasText: 'Remove…' }).first().click()
  check('it is removed as well', await until(async () => !(await sessions()).some((s) => s.vendorSessionId === BEGUN_THERE), 60_000))

  // Its record deleted there meanwhile: said once it is resumed.
  check('it is removed again', await remove())
  chat.deleteRecord(conversation)
  await resume()
  check('with no record there, resuming it says so', await until(() => page.locator('.conversation-gone').isVisible(), 60_000), (await pane().catch(() => '')).slice(-600))
}
