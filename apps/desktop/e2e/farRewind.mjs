// Putting a chat's code back where the chat is on another machine: the parts of the stand-in for
// Claude Code there that change a file and put it back, and the check itself.

import { questionsOf } from './dialogs.mjs'

/**
 * Asked to put its files back, it does so where it was told it may, and ends; with `leave.txt`
 * there, it says on its error output that it left one. After its `value` is defined.
 */
export const PUTS_BACK = `if (args.includes('--rewind-files')) {
  const fs = process.getBuiltinModule('node:fs')
  if (process.env.CLAUDE_CODE_ENABLE_SDK_FILE_CHECKPOINTING !== '1') {
    console.error('File rewinding is not enabled.')
    process.exit(1)
  }
  if (fs.existsSync('leave.txt')) console.error('Warning: 1 tracked path was skipped: its directory changed since the checkpoint')
  else fs.writeFileSync('changed.txt', 'before\\n')
  console.log('Files rewound to state at message ' + value('--rewind-files'))
  process.exit(0)
}
`

/** Told to, it changes a file. After it recorded what it was told (\`said\`). */
export const CHANGES_FILE = `    if (said === 'change the file') {
      process.getBuiltinModule('node:fs').writeFileSync('changed.txt', 'after\\n')
      const path = process.getBuiltinModule('node:path').join(process.cwd(), 'changed.txt')
      record({ type: 'assistant', message: { id: 'msg_w', role: 'assistant', content: [{ type: 'tool_use', id: 'toolu_w', name: 'Write', input: { file_path: path, content: 'after' } }] } })
      record({ type: 'user', message: { role: 'user', content: [{ type: 'tool_result', tool_use_id: 'toolu_w', content: 'File created successfully' }] } })
    }
`

/** `read`, `write` and `remove`: a file by its name, in the chat's folder there. The chat is at rest. */
export async function checkCodePutBackThere(page, check, until, { read, write, remove }) {
  const box = page.locator('.composer textarea')
  write('changed.txt', 'before\n')
  await box.fill('change the file')
  await box.press('Enter')
  check('the agent there changes a file', await until(() => read('changed.txt').trim() === 'after', 60_000), read('changed.txt'))
  const message = page.locator('.chat-user').filter({ has: page.locator('.chat-user-text', { hasText: /^change the file$/ }) })
  const menu = page.locator('.chat-rewind-menu')
  const questions = questionsOf(page)
  await questions.clear()
  const restore = async () => {
    await until(async () => (await page.locator('.composer .stop').count()) === 0, 60_000)
    await message.hover()
    await message.getByRole('button', { name: 'Rewind to here' }).click()
    await menu.getByRole('menuitem', { name: 'Restore code', exact: true }).click()
  }
  await restore()
  check('Restore code puts it back there', await until(() => read('changed.txt').trim() === 'before', 60_000), `${read('changed.txt')} ${await menu.innerText().catch(() => '')}`)
  check('the file was named first, and that there is no way back', (await questions.asked()).some((q) => q.startsWith('Restore code?') && q.includes('changed.txt') && q.includes('This cannot be undone.')), JSON.stringify(await questions.asked()))
  check('and its menu closes', await until(async () => (await menu.count()) === 0, 30_000), await menu.innerText().catch(() => ''))
  check('the chat can go on', await until(() => box.isEnabled(), 60_000))
  // What it says of a file it left is told, though it ended well.
  write('leave.txt', '')
  await restore()
  check('a file left as it was there is told of', await until(async () => (await menu.innerText()).includes('Claude Code left some files as they are'), 60_000), await menu.innerText().catch(() => ''))
  await menu.getByRole('menuitem', { name: 'Never mind' }).click()
  await until(() => box.isEnabled(), 60_000)
  for (const name of ['changed.txt', 'leave.txt']) remove(name)
}
