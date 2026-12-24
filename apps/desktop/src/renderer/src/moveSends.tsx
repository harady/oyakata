// What goes to another machine with a conversation, or comes back with it, shown before it does (see workLocation.tsx).

import type { ReactNode } from 'react'
import { folderName, parsePlace, type Machine, type VendorId } from '@oyakata/core'
import type { MoveProblem, MoveSends, WorkLocationPlan } from '../../shared/api'
import { t } from './i18n'

/** A machine's name, and how it is reached. */
export const machineLabel = (machine: Machine): string => `${machine.name} (${machine.kind === 'wsl' ? 'WSL' : 'SSH'})`

/** The other machine a folder is on, by its name and how it is reached; null for one of this computer. */
export function machineOf(folder: string): { name: string; label: string } | null {
  const machine = parsePlace(folder)?.machine
  return machine ? { name: machine.name, label: machineLabel(machine) } : null
}

/** A project there as the list of destinations names it. */
export const placeName = (folder: string): string => `${folderName(folder)} · ${machineOf(folder)?.label ?? folder}`

const size = (bytes: number): string => (bytes < 1024 * 1024 ? `${Math.max(1, Math.round(bytes / 1024))} KB` : `${(bytes / 1024 / 1024).toFixed(1)} MB`)

/** A line with the names behind it, opened to read them. */
function Names({ label, names, count = names.length }: { label: string; names: readonly string[]; count?: number }): ReactNode {
  if (!count) return null
  return (
    <li>
      <details>
        <summary>{label}</summary>
        <ul>
          {names.slice(0, 200).map((name, i) => <li key={i}>{name}</li>)}
          {count > Math.min(names.length, 200) && <li>{t('{n} more not shown', { n: count - Math.min(names.length, 200) })}</li>}
        </ul>
      </details>
    </li>
  )
}

const FilesChanged = ({ of }: { of: Pick<MoveSends, 'changed' | 'deleted'> }): ReactNode => (
  <Names label={t('Files with uncommitted changes: {n}', { n: of.changed.length })} names={of.changed.map((name) => (of.deleted.includes(name) ? t('{name} (deleted)', { name }) : name))} />
)
const FilesLeft = ({ names }: { names: readonly string[] }): ReactNode => (
  <Names label={t('Files Git ignores, such as .env, and repositories inside this one: {n}', { n: names.length })} names={names} />
)

/** What a new worktree on this computer gets of the changes not committed, and what it does not. */
export function CopiesList({ copies }: { copies: NonNullable<WorkLocationPlan['copies']> }) {
  return (
    <section className="move-sends">
      <h2>{t('What is copied')}</h2>
      <ul><FilesChanged of={copies} /></ul>
      {copies.stays.length > 0 && (
        <>
          <h2>{t('What is not copied')}</h2>
          <ul><FilesLeft names={copies.stays} /></ul>
        </>
      )}
    </section>
  )
}

/** `first`: no conversation was sent to this machine yet. */
export function MoveSendsList({ sends, vendor, machine, first }: { sends: MoveSends; vendor: VendorId; machine: string; first: boolean }) {
  const codex = vendor === 'codex'
  return (
    <>
      <section className="move-sends">
        <h2>{t(sends.back ? 'What is fetched' : 'What is sent')}</h2>
        <ul>
          <li>{t(codex ? 'What was said and run in this conversation ({size})' : 'The record of this conversation ({size})', { size: size(sends.recordBytes) })}</li>
          <Names label={t(sends.back ? 'Commits not here yet: {n}' : 'Commits not there yet: {n}', { n: sends.commits.count })} names={sends.commits.subjects} count={sends.commits.count} />
          <FilesChanged of={sends} />
        </ul>
        {sends.stays.length > 0 && (
          <>
            <h2>{t(sends.back ? 'What is not fetched' : 'What is not sent')}</h2>
            <ul>
              <FilesLeft names={sends.stays} />
            </ul>
          </>
        )}
      </section>
      <p>{sends.back
        ? t('The same conversation goes on here in a new worktree. The folder on {machine} and the one the chat left here both stay as they are.', { machine })
        : t(codex
          ? 'Codex there goes on with this conversation in one of its own, with its own sign-in. The files and the conversation here stay as they are.'
          : 'Claude Code there goes on with the same conversation, with its own sign-in. The files and the record here stay as they are.')}</p>
      {sends.compacted && <p>{t(sends.compacted === 'cut'
        ? 'This conversation was compacted. From before that, only the latest messages go along, without the commands and their output.'
        : 'This conversation was compacted. From before that, only the messages go along, without the commands and their output.')}</p>}
      {first && !sends.back && (
        <p className="composer-note ask" role="note">
          {t(codex ? 'This also holds what the agent read in files and what commands printed. Send it only if you trust {machine}.' : 'The record also holds what the agent read in files and what commands printed. Send it only if you trust {machine}.', { machine })}
        </p>
      )}
    </>
  )
}

const PROBLEMS: Record<MoveProblem, string> = {
  'no-repository': 'This folder is not in a Git repository, so it cannot be moved to another machine.',
  'not-trusted': 'Trust this folder first.',
  'no-commits': 'This repository has no commits yet. Make a first commit, then try again.',
  'under-way': 'A merge, rebase or similar is under way here. Finish it, then try again.',
  submodule: 'A submodule here has changes. Commit and push them, or undo them, then try again.',
  lfs: 'Files kept with Git LFS have changes that are not there yet. Push them and get them there first, then try again.',
  large: 'The conversation or the changes are larger than 100 MB, which is too much to send.',
  apart: 'That machine cannot be reached now.',
  'no-repository-there': 'The folder there is not in a Git repository.',
  'other-repository': 'The folder there is another repository. Clone this one there, start a session in it, then try again.',
  ahead: 'The branch of the same name there has commits that are not here. Bring them together first, then try again.',
  'no-agent': 'Claude Code is not installed there.',
  'old-agent': 'Codex there is too old to go on with this conversation. Update it there, then try again.',
  'signed-out': 'Claude Code is not signed in there.',
  'no-record': 'The record of this conversation was not found there.',
}
/** Those said another way of a chat that would come back. */
const PROBLEMS_BACK: Partial<Record<MoveProblem, string>> = {
  'no-repository': 'The folder this chat is in there is not in a Git repository, so it cannot be moved.',
  'under-way': 'A merge, rebase or similar is under way there. Finish it, then try again.',
  submodule: 'A submodule there has changes. Commit and push them, or undo them, then try again.',
  lfs: 'Files kept with Git LFS have changes that are not here yet. Push them there and get them here first, then try again.',
  'no-repository-there': 'The chosen folder is not in a Git repository.',
  'other-repository': 'The chosen folder is another repository. Clone this one here, then choose its folder.',
}
/** Those said another way of a Codex chat. */
const PROBLEMS_CODEX: Partial<Record<MoveProblem, string>> = {
  'no-agent': 'Codex is not installed there.',
  'signed-out': 'Codex is not signed in there.',
}
const PROBLEMS_CODEX_BACK: Partial<Record<MoveProblem, string>> = {
  'no-agent': 'Codex did not start on this computer.',
  'old-agent': 'Codex on this computer is too old to go on with this conversation. Update it, then try again.',
}
/** Those said another way of a new worktree on this computer, where the conversation can go without the changes. */
const PROBLEMS_FRESH: Partial<Record<MoveProblem, string>> = {
  'under-way': 'A merge, rebase or similar is under way here, so the changes cannot be copied. Finish it first, or move only the conversation.',
  submodule: 'A submodule here has changes, which cannot be copied. Commit or undo them first, or move only the conversation.',
  lfs: 'Files kept with Git LFS have changes, which cannot be copied. Commit them first, or move only the conversation.',
}
export const freshProblem = (problem: MoveProblem): string => t(PROBLEMS_FRESH[problem] ?? PROBLEMS[problem])
/** `back`: it would come back from another machine. */
export const moveProblem = (problem: MoveProblem, vendor: VendorId, back = false): string => t((back && ((vendor === 'codex' && PROBLEMS_CODEX_BACK[problem]) || PROBLEMS_BACK[problem])) || (vendor === 'codex' && PROBLEMS_CODEX[problem]) || PROBLEMS[problem])
