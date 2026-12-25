// A line above the message box of a Claude Code chat for each settings file with a mistake in it.
// What is wrong is in Claude Code's own words. A line closed stays away until the file is right and
// broken again.
import { useSyncExternalStore } from 'react'
import type { ClaudeSettingsProblem } from '@oyakata/core'
import { shortPath } from './chatFormat'
import { t } from './i18n'

const NONE: readonly ClaudeSettingsProblem[] = []
const known = new Map<string, readonly ClaudeSettingsProblem[]>()
const closed = new Set<string>()
const listeners = new Set<() => void>()
const changed = () => listeners.forEach((listener) => listener())
const subscribe = (listener: () => void) => {
  listeners.add(listener)
  return () => void listeners.delete(listener)
}
const idOf = ({ file, path, message }: ClaudeSettingsProblem) => JSON.stringify([file, path, message])

/** Heard from the window's start: a chat may begin before one is shown. */
export function noteSettingsProblems(sessionId: string, problems: readonly ClaudeSettingsProblem[]): void {
  const before = known.get(sessionId) ?? NONE
  if (JSON.stringify(before) === JSON.stringify(problems)) return
  known.set(sessionId, problems)
  // Another chat may not have heard yet that the file is right.
  const still = new Set([...known.values()].flat().map(idOf))
  for (const id of before.map(idOf)) if (!still.has(id)) closed.delete(id)
  changed()
}

export function ClaudeSettingsNote({ sessionId, cwd }: { sessionId: string; cwd: string }) {
  const problems = useSyncExternalStore(subscribe, () => known.get(sessionId) ?? NONE)
  return problems.filter((problem) => !closed.has(idOf(problem))).map((problem) => (
    <div key={idOf(problem)} className="composer-note ask claude-settings-note" role="status">
      <span title={`${problem.file}\n${problem.message}`}>
        {t('The settings in {file} (hooks, permissions and the rest) have no effect because of a mistake in it: {why}', {
          file: shortPath(problem.file, cwd),
          // After the dash it explains why the rest of the file goes too, which the line has said.
          why: [problem.path, problem.message.split(' \u2014 ')[0]].filter(Boolean).join(': '),
        })}
      </span>
      <button type="button" className="mini" aria-label={t('Close')} title={t('Close')} onClick={() => {
        closed.add(idOf(problem))
        // Another array, so that the chats that show it look again.
        for (const [id, list] of known) known.set(id, [...list])
        changed()
      }}>×</button>
    </div>
  ))
}
