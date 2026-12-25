// Settings › General › Settings file: save the settings and the workbenches as a file, and read one,
// showing what would change before anything does.

import { useEffect, useId, useRef, useState } from 'react'
import {
  archivesFinishedPullRequests, CHAT_TEXT_CHOICES, CHAT_WIDTH_CHOICES, chatTextSize, chatWidth, compactsIdleClaude, continuesAfterRestart, continuesLimitedChats,
  DEFAULT_BROWSER_IDLE_HOURS, DEFAULT_BRANCH_PREFIX, defaultSessionView, defaultVendor, editorWordWrap, effortLabel, FOLLOW_UP_CHOICES, followUpsOf,
  checksSpelling, hidesBotsSection, hidesDetachedWorktrees, installsUpdatesOnQuit, KEEP_AWAKE_CHOICES, keepAwakeMode, keepsProcessorsFree, keysForPlatform,
  LANGUAGE_CHOICES, languageSetting, lowersAgentPriority, NOTIFICATION_SOUNDS, notificationDelivery, planSettingsFile, sendsWithModifierEnter,
  SHORTCUTS, suggestsPrompts, takeSettingsFile, TERMINAL_COLOR_THEMES, TERMINAL_CURSOR_CHOICES, terminalFontSize, terminalLook,
  terminalScrollback, THEME_CHOICES, themeSetting, updateChannelOf, updateModeOf, vendorById,
  type AppSettings, type AppState, type SettingsFile, type SettingsFileKey, type VendorId,
} from '@oyakata/core'
import { currentLanguage, inOneLine, t, tAt } from './i18n'
import { SettingRow } from './settingRow'

type Update = (fn: (s: AppState) => AppState) => void

const chosen = <T,>(choices: readonly { id: T; label: string }[], id: T): string => t(choices.find((c) => c.id === id)?.label ?? String(id))
const onOff = (on: boolean): string => (on ? t('On') : t('Off'))
const delivery = (s: AppSettings, reason: 'finished' | 'needs-you'): string => {
  const how = notificationDelivery(s, reason)
  return how === 'system' ? t('System notification') : how === 'sound' ? t('Sound only') : t('Unread mark only')
}
const agentLabel = (id: string): string => vendorById(id as VendorId).label
const listed = (parts: string[], none: string): string => inOneLine(parts) || none

/** Each setting a file can change: its name as the settings page has it, and how it stands in words. */
const WORDS: Record<SettingsFileKey, { name: () => string; say: (s: AppSettings) => string }> = {
  theme: { name: () => t('Theme'), say: (s) => chosen(THEME_CHOICES, themeSetting(s)) },
  accentColor: { name: () => t('Accent color'), say: (s) => (s.accentColor === 'blue' ? t('Blue') : s.accentColor === 'purple' ? t('Purple') : t('Default')) },
  diffColors: { name: () => t('Diff colors'), say: (s) => (s.diffColors ? t('Blue & orange') : t('Red & green')) },
  interfaceDensity: { name: () => t('Interface density'), say: (s) => (s.interfaceDensity ? t('Compact spacing') : t('Standard')) },
  language: { name: () => t('Language'), say: (s) => chosen(LANGUAGE_CHOICES, languageSetting(s)) },
  appFontFamily: { name: () => t('Interface font'), say: (s) => s.appFontFamily ?? t('System font') },
  editorFontFamily: { name: () => t('Editor font'), say: (s) => s.editorFontFamily ?? t('Follow terminal font') },
  chatTextSize: { name: () => t('Chat text size'), say: (s) => chosen(CHAT_TEXT_CHOICES, chatTextSize(s)) },
  chatWidth: { name: () => t('Chat width'), say: (s) => chosen(CHAT_WIDTH_CHOICES, chatWidth(s)) },
  terminalFontSize: { name: () => t('Terminal text size'), say: (s) => String(terminalFontSize(s)) },
  terminalColorTheme: {
    name: () => t('Terminal color theme'),
    say: (s) => (!s.terminalColorTheme ? t('Match the app theme')
      : s.terminalColorTheme.startsWith('import:') ? s.terminalColorTheme.slice('import:'.length)
        : t(TERMINAL_COLOR_THEMES.find((c) => c.id === s.terminalColorTheme)?.label ?? s.terminalColorTheme)),
  },
  terminalPalettes: { name: () => t('Imported terminal themes'), say: (s) => listed(Object.keys(s.terminalPalettes ?? {}).map((id) => id.slice('import:'.length)), t('None')) },
  terminalFontFamily: { name: () => t('Terminal font'), say: (s) => s.terminalFontFamily ?? t('Default') },
  terminalLineHeight: { name: () => t('Terminal line spacing'), say: (s) => String(terminalLook(s).lineHeight) },
  terminalPadding: { name: () => t('Terminal padding'), say: (s) => String(terminalLook(s).padding) },
  terminalCursor: { name: () => t('Terminal cursor'), say: (s) => chosen(TERMINAL_CURSOR_CHOICES, terminalLook(s).cursor) },
  terminalCursorBlink: { name: () => t('Blinking terminal cursor'), say: (s) => onOff(terminalLook(s).cursorBlink) },
  terminalBoldBright: { name: () => t('Bold text in bright colors'), say: (s) => onOff(s.terminalBoldBright !== false) },
  terminalScrollback: { name: () => t('Terminal scrollback'), say: (s) => t('{n} lines', { n: terminalScrollback(s).toLocaleString('en-US') }) },
  terminalYenBackslash: { name: () => t('Japanese yen key'), say: (s) => onOff(s.terminalYenBackslash === true) },
  terminalUrlClick: {
    name: () => t('Terminal URL clicks'),
    say: (s) => (s.terminalUrlClick === 'open' ? t('Open directly') : s.terminalUrlClick === 'modifier' ? t('Require Ctrl or Command') : t('Show link actions')),
  },
  editorWordWrap: { name: () => t('Wrap long lines in the editor'), say: (s) => onOff(editorWordWrap(s)) },
  editorMinimap: { name: () => t('Editor minimap'), say: (s) => onOff(s.editorMinimap === true) },
  editorFinalNewline: { name: () => t('Insert final newline on save'), say: (s) => onOff(s.editorFinalNewline === true) },
  editorFormatOnSave: { name: () => t('Format on save'), say: (s) => onOff(s.editorFormatOnSave === true) },
  spellCheck: { name: () => t('Spell check'), say: (s) => onOff(checksSpelling(s)) },
  defaultVendor: { name: () => t('Agent for new sessions'), say: (s) => agentLabel(defaultVendor(s)) },
  defaultSessionView: { name: () => t('Start sessions in'), say: (s) => (defaultSessionView(s) === 'terminal' ? t('Terminal') : t('Chat')) },
  sessionViews: {
    name: () => t('Start sessions in (by agent)'),
    say: (s) => listed(Object.entries(s.sessionViews ?? {}).map(([id, view]) => `${agentLabel(id)}: ${view === 'terminal' ? t('Terminal') : t('Chat')}`), t('Default')),
  },
  newSessionDefaults: {
    name: () => t('Model and effort for new sessions'),
    say: (s) => listed(Object.entries(s.newSessionDefaults ?? {}).flatMap(([id, o]) => {
      const said = [o?.model, o?.effort && effortLabel(o.effort), o?.fast === undefined ? undefined : `${t('Fast')} ${onOff(o.fast)}`, o?.speed].filter(Boolean)
      return said.length ? [`${agentLabel(id)}: ${said.join(' · ')}`] : []
    }), t('Default')),
  },
  hiddenAgents: {
    name: () => t('Show on the New session page'),
    say: (s) => (s.hiddenAgents?.length ? t('All but {agents}', { agents: inOneLine(s.hiddenAgents.map(agentLabel)) }) : t('All agents')),
  },
  branchPrefix: { name: () => t('Branch prefix'), say: (s) => s.branchPrefix ?? DEFAULT_BRANCH_PREFIX },
  followUps: { name: () => t('Messages sent while an agent works'), say: (s) => chosen(FOLLOW_UP_CHOICES, followUpsOf(s)) },
  sendWithModifierEnter: { name: () => t('Send messages with'), say: (s) => keysForPlatform(sendsWithModifierEnter(s) ? 'Ctrl+Enter' : 'Enter') },
  compactIdleClaude: { name: () => t('Compact idle Claude conversations'), say: (s) => onOff(compactsIdleClaude(s)) },
  continueLimitedChats: { name: () => t('Continue chats when the usage limit resets'), say: (s) => onOff(continuesLimitedChats(s)) },
  continueAfterRestart: { name: () => t('Continue interrupted work after a restart'), say: (s) => onOff(continuesAfterRestart(s)) },
  claudePromptSuggestions: { name: () => t('Suggest the next message in Claude Code chats'), say: (s) => onOff(suggestsPrompts(s)) },
  agentStatusHooks: { name: () => t('Agent status hooks'), say: (s) => onOff(s.agentStatusHooks !== false) },
  browserLinksInApp: { name: () => t('Open web links in'), say: (s) => (s.browserLinksInApp ? t('Built-in browser') : t('System browser')) },
  cleanBrowserUserAgent: { name: () => t('Browser user agent'), say: (s) => (s.cleanBrowserUserAgent ? 'Chromium' : t('Native')) },
  browserIdleHours: {
    name: () => t('Memory Saver'),
    say: (s) => {
      const hours = s.browserIdleHours ?? DEFAULT_BROWSER_IDLE_HOURS
      return hours === 0 ? t('Off') : hours === 1 ? t('1 hour') : t('{hours} hours', { hours })
    },
  },
  browserDefaultZoom: { name: () => t('Default zoom'), say: (s) => t('{percent}%', { percent: Math.round((s.browserDefaultZoom ?? 1) * 100) }) },
  notifyFinished: { name: () => t('When an agent finishes'), say: (s) => delivery(s, 'finished') },
  notifyNeedsYou: { name: () => t('When an agent needs you'), say: (s) => delivery(s, 'needs-you') },
  notificationSound: { name: () => t('Notification sound'), say: (s) => (s.notificationSound ? chosen(NOTIFICATION_SOUNDS, s.notificationSound) : t('System default')) },
  notificationVolume: { name: () => t('Sound volume'), say: (s) => t('{percent}%', { percent: s.notificationVolume ?? 100 }) },
  workbenchSort: { name: () => t('Sort workbenches'), say: (s) => (s.workbenchSort === 'recent' ? t('Recently used') : s.workbenchSort === 'name' ? t('By name') : t('Manual')) },
  archiveFinishedPullRequests: { name: () => t('Archive when the pull request is finished'), say: (s) => onOff(archivesFinishedPullRequests(s)) },
  hideDetachedWorktrees: { name: () => t('Hide detached worktrees'), say: (s) => onOff(hidesDetachedWorktrees(s)) },
  hideBotsSection: { name: () => t('Show Bots in the sidebar'), say: (s) => onOff(!hidesBotsSection(s)) },
  keepAwake: { name: () => t('Keep computer awake'), say: (s) => chosen(KEEP_AWAKE_CHOICES, keepAwakeMode(s)) },
  lowerAgentPriority: { name: () => t('Run agents at low priority'), say: (s) => onOff(lowersAgentPriority(s)) },
  keepProcessorsFree: { name: () => t('Keep processors free for using the computer'), say: (s) => onOff(keepsProcessorsFree(s)) },
  updateChannel: { name: () => t('Update channel'), say: (s) => (updateChannelOf(s) === 'latest' ? tAt('Update channel', 'Latest') : t('Stable (recommended)')) },
  updateMode: {
    name: () => t('Automatic updates'),
    say: (s) => {
      const mode = updateModeOf(s)
      return mode === 'notify' ? t('Notify only') : mode === 'off' ? t('Off') : t('Download automatically')
    },
  },
  installUpdatesOnQuit: { name: () => t('Install a downloaded update'), say: (s) => onOff(installsUpdatesOnQuit(s)) },
  shortcutKeys: {
    name: () => t('Keyboard shortcuts'),
    say: (s) => listed(SHORTCUTS.flatMap((k) => (k.id && s.shortcutKeys?.[k.id] ? [`${t(k.label)}: ${keysForPlatform(s.shortcutKeys[k.id]!)}`] : [])), t('Default')),
  },
}

/** What the main process keeps for itself of these settings, told as the settings page tells it. */
function tellMain(settings: AppSettings, changed: readonly SettingsFileKey[]): void {
  if (changed.includes('keepAwake')) window.oyakata.setKeepAwake(keepAwakeMode(settings))
  if (changed.includes('spellCheck')) window.oyakata.setSpellCheck(checksSpelling(settings))
  if (changed.includes('installUpdatesOnQuit')) window.oyakata.setInstallUpdatesOnQuit(installsUpdatesOnQuit(settings))
  if (changed.includes('updateMode')) window.oyakata.setUpdateMode(updateModeOf(settings))
  if (changed.includes('updateChannel')) window.oyakata.setUpdateChannel(updateChannelOf(settings))
}

export function SettingsFileSettings(props: { state: AppState; update: Update }) {
  const [said, setSaid] = useState<{ row: 'export' | 'import'; text: string; failed?: boolean } | null>(null)
  const [picked, setPicked] = useState<{ name: string; file: SettingsFile } | null>(null)
  const [busy, setBusy] = useState(false)
  // The rows are the last of the page: what is said below one would be out of view.
  const word = useRef<HTMLParagraphElement>(null)
  useEffect(() => { word.current?.scrollIntoView({ block: 'nearest' }) }, [said])
  const exportNow = async () => {
    setBusy(true)
    setSaid(null)
    const saved = await window.oyakata.exportSettings().catch(() => ({ ok: false }) as const)
    setBusy(false)
    if (saved) setSaid(saved.ok ? { row: 'export', text: t('Saved to {path}', { path: saved.path }) } : { row: 'export', text: t('The file could not be saved there.'), failed: true })
  }
  const pick = async () => {
    setBusy(true)
    setSaid(null)
    const read = await window.oyakata.pickSettingsFile().catch(() => ({ problem: 'unreadable' }) as const)
    setBusy(false)
    if (!read) return
    if ('file' in read) return setPicked(read)
    setSaid({
      row: 'import',
      failed: true,
      text: read.problem === 'too-large' ? t('The file is too large to be a settings file. Nothing was changed.')
        : read.problem === 'not-settings' ? t('This is not a settings file from Oyakata, or it is damaged. Nothing was changed.')
          : t('The file could not be read. Nothing was changed.'),
    })
  }
  const below = (row: 'export' | 'import') => (said?.row === row ? <p ref={word} className="hint settings-file-said" role={said.failed ? 'alert' : 'status'}>{said.text}</p> : undefined)
  return (
    <section aria-label={t('Settings file')}>
      <h3 className="setting-group">{t('Settings file')}</h3>
      <SettingRow data-setting="settings-export" tabIndex={-1} name={t('Export')} below={below('export')}
        note={t('Saves your settings, and the names, colors, groups and order of your workbenches, as one file. Keys, commands, accounts, conversations and folder locations are left out. The branch prefix is included.')}>
        <button type="button" disabled={busy} onClick={() => void exportNow()}>{t('Export…')}</button>
      </SettingRow>
      <SettingRow data-setting="settings-import" tabIndex={-1} name={t('Import')} below={below('import')}
        note={t('Reads a file you exported. You see what will change first.')}>
        <button type="button" disabled={busy} onClick={() => void pick()}>{t('Import…')}</button>
      </SettingRow>
      {picked && <ImportDialog {...picked} state={props.state} update={props.update} onClose={() => setPicked(null)} />}
    </section>
  )
}

function ImportDialog(props: { name: string; file: SettingsFile; state: AppState; update: Update; onClose: () => void }) {
  const { file, state } = props
  const dialog = useRef<HTMLDialogElement>(null)
  const title = useId()
  const [step, setStep] = useState<'ask' | 'taking' | 'failed' | { copy: string }>('ask')
  useEffect(() => { dialog.current?.showModal() }, [])
  const close = () => {
    dialog.current?.close()
    props.onClose()
  }
  const platform = window.oyakata.platform
  const plan = planSettingsFile(state, file, platform)
  const now = state.settings ?? {}
  const nothing = plan.changed.length === 0 && plan.workbenches.length === 0
  const take = async () => {
    setStep('taking')
    // The way back first: without it nothing is changed.
    const copy = await window.oyakata.keepSettingsCopy().catch(() => null)
    if (!copy) return setStep('failed')
    props.update((s) => takeSettingsFile(s, file, platform))
    tellMain(plan.settings, plan.changed)
    setStep({ copy })
  }
  const saved = file.savedAt && new Date(file.savedAt).toLocaleString(currentLanguage())
  return (
    <dialog ref={dialog} className="modal settings-import" aria-labelledby={title} onCancel={(e) => { e.preventDefault(); if (step !== 'taking') close() }}>
      <header className="modal-head"><h1 id={title}>{t('Import settings')}</h1></header>
      {typeof step === 'object' ? (
        <div role="status">
          <p>{t('Imported.')}</p>
          <p className="hint">{t('Your settings as they were are kept in this file. Import it to put them back:')} <span className="settings-import-path">{step.copy}</span></p>
        </div>
      ) : <>
        <p className="hint">{saved ? t('{file} · saved {date}', { file: props.name, date: saved }) : props.name}</p>
        {nothing && <p role="status">{t('Your settings and workbenches already match this file. There is nothing to import.')}</p>}
        {plan.changed.length > 0 && <>
          <h2>{t('Settings to change: {n}', { n: plan.changed.length })}</h2>
          <ul className="settings-import-list">
            {plan.changed.map((key) => (
              <li key={key} data-key={key}>
                <span>{WORDS[key].name()}</span>
                <span><span className="settings-import-old">{WORDS[key].say(now)}</span> → {WORDS[key].say(plan.settings)}</span>
              </li>
            ))}
          </ul>
        </>}
        {plan.workbenches.length > 0 && <>
          <h2>{t('Workbenches to add: {n}', { n: plan.workbenches.length })}</h2>
          <ul className="settings-import-list workbenches">
            {plan.workbenches.map((w) => (
              <li key={w.name}>
                <span>{w.name}</span>
                <span>{w.color && <><span className="wb-dot" data-color={w.color} aria-hidden="true" /> {t(w.color)}</>}{w.group && ` · ${w.group}`}</span>
              </li>
            ))}
          </ul>
        </>}
        {plan.otherSystemKeys && <p className="hint">{t('The keyboard shortcuts in this file are for another operating system, so yours stay.')}</p>}
        {plan.skipped > 0 && <p className="hint">{t('Settings in this file that cannot be imported here: {n}. They are skipped.', { n: plan.skipped })}</p>}
        {!nothing && <>
          <p className="hint">{t('Your settings as they are now are saved to a separate file first. Import that file to put them back.')}</p>
          <p className="hint">{t('The workbenches you have stay. Commands and environment variables are not in the file: enter them again in Settings.')}</p>
        </>}
        {step === 'failed' && <p role="alert">{t('A copy of your settings could not be saved, so nothing was changed.')}</p>}
      </>}
      <footer>
        {typeof step === 'object' || nothing
          ? <button type="button" className="primary" autoFocus onClick={close}>{t('Close')}</button>
          : <>
            <button type="button" disabled={step === 'taking'} onClick={close}>{t('Cancel')}</button>
            <button type="button" className="primary" disabled={step === 'taking'} onClick={() => void take()}>{t('Import')}</button>
          </>}
      </footer>
    </dialog>
  )
}
