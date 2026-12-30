// Japanese for the app's own words. Keys are the English texts exactly as
// passed to t() (see i18n.ts). Keep {placeholders} as they are.
// Wording follows the words Japanese users already know from similar tools
// (新しいセッション, 設定, 権限をバイパス, …).
//
// The words are in the file of their area in ja/ (ja/common.ts when more than one uses them), so that
// changes to different parts of the app do not meet. A text is translated once, whichever file it is
// in: i18nJa.test.ts looks.
import { app } from './ja/app.ts'
import { bots } from './ja/bots.ts'
import { browser } from './ja/browser.ts'
import { changes } from './ja/changes.ts'
import { chat } from './ja/chat.ts'
import { common } from './ja/common.ts'
import { files } from './ja/files.ts'
import { phone } from './ja/phone.ts'
import { publish } from './ja/publish.ts'
import { pullRequests } from './ja/pullRequests.ts'
import { sessions } from './ja/sessions.ts'
import { settings } from './ja/settings.ts'
import { terminal } from './ja/terminal.ts'
import { usage } from './ja/usage.ts'
import { worktrees } from './ja/worktrees.ts'

/** Put together one by one: thousands of words spread into one object take several times as long, at every start. */
function together(...areas: readonly Readonly<Record<string, string>>[]): Readonly<Record<string, string>> {
  const all: Record<string, string> = Object.create(null)
  for (const words of areas) for (const text in words) all[text] = words[text]!
  return all
}

export const ja = together(app, sessions, chat, terminal, bots, changes, publish, pullRequests, worktrees, files, browser, phone, usage, settings, common)
