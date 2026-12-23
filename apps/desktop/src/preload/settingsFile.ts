// The part of the bridge (see index.ts) that is about the settings as a file.

import { ipcRenderer } from 'electron'
import type { SettingsFileApi } from '../shared/api'

export const settingsFileApi: SettingsFileApi = {
  exportSettings: () => ipcRenderer.invoke('settings-file:export'),
  pickSettingsFile: () => ipcRenderer.invoke('settings-file:pick'),
  keepSettingsCopy: () => ipcRenderer.invoke('settings-file:keep-copy'),
}
