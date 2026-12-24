// What the checks of a Claude Code chat on another machine have in common of its history: the
// session removed, its conversation stays there, and the History tab resumes it.

/** `chat`: the session's title, its machine's name, a line of the conversation, and its record there (by the conversation's ID). */
export async function checkHistoryThere(page, check, until, chat) {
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

  // Its record deleted there meanwhile: said once it is resumed.
  check('it is removed again', await remove())
  chat.deleteRecord(conversation)
  await resume()
  check('with no record there, resuming it says so', await until(() => page.locator('.conversation-gone').isVisible(), 60_000), (await pane().catch(() => '')).slice(-600))
}
