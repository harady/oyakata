import type { ShortcutKeyChoices } from '@oyakata/core'
import type { MenuItemConstructorOptions } from 'electron'

/**
 * The menu at the top of the screen on macOS: the app's (About, Settings, Hide, Quit), Edit's (so copy, paste
 * and undo work in text boxes), View's (full screen) and Window's. Electron's own would also reload
 * the page and open its developer tools, and names its items in English whatever the app's language,
 * so each has its label here, in Apple's words. Settings gives up its usual keys once the person
 * chose others for it: they may belong to another shortcut then, and the page answers to the new ones.
 */
export function macMenuBar(language: 'en' | 'ja', name: string, openSettings: () => void, choices?: ShortcutKeyChoices): MenuItemConstructorOptions[] {
  const say = (en: string, ja: string): string => (language === 'ja' ? ja : en)
  return [
    {
      label: name,
      submenu: [
        { role: 'about', label: say(`About ${name}`, `${name}について`) },
        { type: 'separator' },
        { label: say('Settings…', '設定…'), ...(choices?.settings ? {} : { accelerator: 'Command+,' }), click: openSettings },
        { type: 'separator' },
        { role: 'services', label: say('Services', 'サービス') },
        { type: 'separator' },
        { role: 'hide', label: say(`Hide ${name}`, `${name}を非表示`) },
        { role: 'hideOthers', label: say('Hide Others', 'ほかを非表示') },
        { role: 'unhide', label: say('Show All', 'すべてを表示') },
        { type: 'separator' },
        { role: 'quit', label: say(`Quit ${name}`, `${name}を終了`) },
      ],
    },
    {
      label: say('Edit', '編集'),
      submenu: [
        { role: 'undo', label: say('Undo', '取り消す') },
        { role: 'redo', label: say('Redo', 'やり直す') },
        { type: 'separator' },
        { role: 'cut', label: say('Cut', 'カット') },
        { role: 'copy', label: say('Copy', 'コピー') },
        { role: 'paste', label: say('Paste', 'ペースト') },
        { role: 'pasteAndMatchStyle', label: say('Paste and Match Style', 'ペーストしてスタイルを合わせる') },
        { role: 'delete', label: say('Delete', '削除') },
        { role: 'selectAll', label: say('Select All', 'すべてを選択') },
        { type: 'separator' },
        {
          label: say('Speech', 'スピーチ'),
          submenu: [
            { role: 'startSpeaking', label: say('Start Speaking', '読み上げを開始') },
            { role: 'stopSpeaking', label: say('Stop Speaking', '読み上げを停止') },
          ],
        },
      ],
    },
    { label: say('View', '表示'), submenu: [{ role: 'togglefullscreen', label: say('Full Screen', 'フルスクリーン') }] },
    {
      // The role lets macOS list the app's windows here.
      role: 'window',
      label: say('Window', 'ウインドウ'),
      submenu: [
        { role: 'minimize', label: say('Minimize', 'しまう') },
        { role: 'zoom', label: say('Zoom', '拡大／縮小') },
        { type: 'separator' },
        { role: 'front', label: say('Bring All to Front', 'すべてを手前に移動') },
      ],
    },
  ]
}
