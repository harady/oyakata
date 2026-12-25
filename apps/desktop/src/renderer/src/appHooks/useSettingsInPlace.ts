import { useEffect } from 'react'
import { cleanFontFamily, editorWordWrap, followUpsOf, sendsWithModifierEnter, terminalLook, updateSettings, type AppState } from '@oyakata/core'
import { setEditorFinalNewline, setEditorFormatter } from '../editorDocument'
import { formattingChanges } from '../editorFormat'
import { setEditorLook } from '../fileEditor'
import { setFollowUps } from '../followUpsChoice'
import { setSendWithModifierEnter } from '../sendKeyChoice'

/**
 * The settings each part of the window reads where it is, kept there as they change: the chats' message
 * boxes, and the file editor's look and what it does on saving.
 */
export function useSettingsInPlace(settings: AppState['settings'] | undefined, update: (fn: (s: AppState) => AppState) => void): void {
  // Every chat's message box reads it there.
  const followUps = followUpsOf(settings)
  useEffect(() => setFollowUps(followUps), [followUps])
  const sendWithModifier = sendsWithModifierEnter(settings)
  useEffect(() => setSendWithModifierEnter(sendWithModifier), [sendWithModifier])
  const editorFont = cleanFontFamily(settings?.editorFontFamily) ?? terminalLook(settings).fontFamily
  const editorWrap = editorWordWrap(settings)
  const editorMinimap = settings?.editorMinimap === true
  const editorFinalNewline = settings?.editorFinalNewline === true
  const editorFormatOnSave = settings?.editorFormatOnSave === true
  useEffect(() => {
    setEditorLook({ fontFamily: editorFont, wordWrap: editorWrap, minimap: editorMinimap }, () => update((s) => updateSettings(s, { editorWordWrap: !editorWordWrap(s.settings) })))
  }, [editorFont, editorWrap, editorMinimap, update])
  useEffect(() => { setEditorFinalNewline(editorFinalNewline) }, [editorFinalNewline])
  useEffect(() => { setEditorFormatter(editorFormatOnSave ? formattingChanges : null) }, [editorFormatOnSave])
  useEffect(() => {
    document.documentElement.style.setProperty('--editor-font', editorFont)
  }, [editorFont])
}
