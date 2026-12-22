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
import { chat } from './ja/chat.ts'
import { common } from './ja/common.ts'
import { files } from './ja/files.ts'
import { git } from './ja/git.ts'
import { phone } from './ja/phone.ts'
import { sessions } from './ja/sessions.ts'
import { settings } from './ja/settings.ts'
import { terminal } from './ja/terminal.ts'
import { usage } from './ja/usage.ts'

export const ja: Readonly<Record<string, string>> = {
  ...app,
  ...sessions,
  ...chat,
  ...terminal,
  ...bots,
  ...git,
  ...files,
  ...browser,
  ...phone,
  ...usage,
  ...settings,
  ...common,
}
