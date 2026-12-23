// The part of the bridge (see ../api.ts) that is about the settings as a file.

import type { SettingsFile } from '@oyakata/core'

export type ExportedSettings = { ok: true; path: string } | { ok: false }

export type PickedSettingsFile =
  | { name: string; file: SettingsFile }
  | { problem: 'too-large' | 'unreadable' | 'not-settings' }

export interface SettingsFileApi {
  /** Asks where to save the settings and the workbenches, then saves them; null when the person cancels. */
  exportSettings(): Promise<ExportedSettings | null>
  /** Asks for a file and reads it, changing nothing; null when the person cancels. */
  pickSettingsFile(): Promise<PickedSettingsFile | null>
  /** Keeps the settings as they are now in the app's data folder, in place of the copy before. Resolves to its path, or null when it could not. */
  keepSettingsCopy(): Promise<string | null>
}
