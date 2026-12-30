import type { IpcMain } from 'electron'
import { parseTask } from '@oyakata/core'
import { farTaskAsksAbout, taskAsksAbout } from '../folderTrust'
import { answerScheduleHere, openScheduleAsks } from '../scheduleHere'
import { heldTaskPrompts } from '../sessionMail'
import { cancelWaitingPrompt, removeScheduledTask, runScheduledTaskNow, saveScheduledTask, scheduledTasks } from '../scheduledTasks'

/** The scheduled tasks themselves (see scheduledTasks.ts). Starting their runs, through a window's page, stays with the windows in index.ts. */
export function registerScheduledIpc(ipcMain: IpcMain): void {
  ipcMain.handle('schedule-here:list', () => openScheduleAsks())
  ipcMain.handle('schedule-here:answer', (_e, id: unknown, yes: unknown) => answerScheduleHere(id, yes))
  ipcMain.handle('scheduled:list', () => scheduledTasks())
  ipcMain.handle('scheduled:save', (_e, task: unknown, editing?: unknown) =>
    saveScheduledTask(task, editing === 'patch' || editing === 'enabled' ? editing : editing === true))
  ipcMain.handle('scheduled:trust', (_e, value: unknown) => {
    const task = parseTask(value)
    return task && (farTaskAsksAbout(task) ?? taskAsksAbout(task))
  })
  ipcMain.handle('scheduled:remove', (_e, id: unknown) => removeScheduledTask(id))
  ipcMain.handle('scheduled:waiting', () => heldTaskPrompts())
  ipcMain.handle('scheduled:cancel-waiting', (_e, id: unknown) => cancelWaitingPrompt(id))
  ipcMain.handle('scheduled:run-now', (_e, id: unknown) => runScheduledTaskNow(id))
}
