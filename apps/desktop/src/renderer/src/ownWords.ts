// Words the app itself writes where an agent's words usually go: when a request or a failure
// comes with nothing of its own to show. Only these exact texts are translated; anything else
// is the agent's and stays as the agent said it.
//
// This module imports nothing, so the test for missing translations can read the list.

type Translate = (text: string, values?: Record<string, string | number>) => string

export const STAND_INS: readonly string[] = ['A tool', 'Tool', 'A command', 'File changes', 'Apply the changes it made', 'The turn failed']

export function standIn(text: string, t: Translate): string {
  return STAND_INS.includes(text) ? t(text) : text
}

type Request = { toolName: string; summary: string; detail: string; appWords?: readonly string[]; diffUnavailable?: true; grantRoot?: string }

/** What a request says in one of its places: the agent's words as they are, and only the app's own translated. */
export const requestSays = (request: Request, place: 'toolName' | 'summary' | 'detail', t: Translate): string => (request.appWords?.includes(place) ? standIn(request[place], t) : request[place])

/** A request's detail. A request to change files may add a line of the app's own naming the folder asked for. */
export function requestDetail(request: Request, t: Translate): string {
  const path = request.grantRoot ?? request.summary
  const grant = `Write access to ${path}`
  const detail = request.toolName === 'Edit' && request.detail.includes(grant)
    ? request.detail.split('\n').map((line) => (line === grant ? t('Write access to {path}', { path }) : line)).join('\n')
    : requestSays(request, 'detail', t)
  return request.diffUnavailable ? t('Diff') + ': ' + t('Unknown') + '\n' + detail : detail
}

/**
 * The forms of the lines the app keeps in a history, in English, as the words of a text with places
 * in it: `{name}` stands for what a person, an agent or the system said, which stays as it is.
 */
type Form = readonly [RegExp, string]

const formOf = (forms: readonly Form[], line: string, t: Translate): string | null => {
  for (const [form, text] of forms) {
    const found = form.exec(line)
    if (found) return t(text, found.groups)
  }
  return null
}

/** What a scheduled run's history says of how it went (see main/scheduledTasks.ts and useScheduledStarts.ts). A command's last line may follow how it ended. */
export const RUN_FORMS: readonly Form[] = [
  [/^(?<count>\d+) times missed up to this one$/, '{count} times missed up to this one'],
  [/^The folder is not there: (?<folder>[^]+)$/, 'The folder is not there: {folder}'],
  [/^The bot's folder is not there: (?<folder>[^]+)$/, "The bot's folder is not there: {folder}"],
  [/^Given to the bot$/, 'Given to the bot'],
  [/^Given to the bot: (?<what>[^]+)$/, 'Given to the bot: {what}'],
  [/^The bot is not there any more$/, 'The bot is not there any more'],
  [/^The bot is gone$/, 'The bot is gone'],
  [/^The session stopped before the prompt could be sent$/, 'The session stopped before the prompt could be sent'],
  [/^The app is still loading$/, 'The app is still loading'],
  [/^It was not started in time$/, 'It was not started in time'],
  [/^Its last work conversation is in use$/, 'Its last work conversation is in use'],
  // Of a folder on another machine (see main/farSessionFolder.ts).
  [/^could not connect to (?<name>.+?), so nothing was started: (?<error>[^]+)$/, 'Could not connect to {name}: {error}'],
  [/^(?<name>.+?) was reached, but did not say whether the folder is there, so nothing was started: (?<error>[^]+)$/, '{name} did not answer about the folder: {error}'],
  [/^the folder is not trusted on (?<name>.+?), so nothing was started: (?<folder>[^]+)$/, 'The folder is not trusted on {name}: {folder}. Save the task to be asked whether to trust the folder.'],
  [/^the folder is not there on (?<name>.+?): (?<folder>[^]+)$/, 'The folder is not there on {name}: {folder}'],
  [/^the folder cannot be opened on (?<name>.+?): (?<folder>[^]+)$/, 'The folder cannot be opened on {name}: {folder}'],
  [/^(?<agent>.+?) was not found on (?<name>.+?), so nothing was started$/, '{agent} was not found on {name}'],
  [/^(?<name>.+?) has nothing of the app's yet; .+$/, 'Oyakata’s parts are not on {name}. Connect to it once from the New session page.'],
  [/^an earlier Oyakata still runs sessions on (?<name>.+?); .+$/, 'An earlier Oyakata still runs sessions on {name}. Close them, then connect again.'],
  [/^Paused: its session may do more now than this task starts with$/, 'Paused: the session it continues in now has more permissions than this task starts with'],
]
const RUN_ENDINGS: readonly Form[] = [
  [/^did not end in (?<n>\d+) minutes$/, 'did not end in {n} minutes'],
  [/^did not end in (?<n>\d+) seconds$/, 'did not end in {n} seconds'],
  [/^could not start$/, 'could not start'],
  [/^exit code (?<code>-?\d+)$/, 'exit code {code}'],
]

/** What a scheduled run's history says about it, in the app's own words where they are the app's, else as recorded. */
export function runDetail(detail: string, t: Translate): string {
  const whole = formOf(RUN_FORMS, detail, t)
  if (whole !== null) return whole
  const colon = detail.indexOf(': ')
  const ending = formOf(RUN_ENDINGS, colon < 0 ? detail : detail.slice(0, colon), t)
  return ending === null ? detail : colon < 0 ? ending : `${ending}${detail.slice(colon)}`
}

/** What an item's log says (see core's items.ts and main/items.ts). A note in an agent's own words is in none of these forms. */
export const ITEM_LOG_FORMS: readonly Form[] = [
  [/^Added$/, 'Added'],
  [/^Suggested$/, 'Suggested'],
  [/^Taken up by the person$/, 'Taken up'],
  [/^Canceled: Dismissed$/, 'Passed on'],
  [/^Canceled: the person canceled it$/, 'Canceled by you'],
  [/^Canceled: the bot was removed$/, 'Canceled: the bot was removed'],
  [/^Canceled: (?<why>[^]+)$/, 'Canceled: {why}'],
  [/^In progress$/, 'In progress'],
  [/^In progress: a session it links to started work$/, 'In progress: a session it links to started work'],
  [/^Planned$/, 'Planned'],
  [/^Opened again$/, 'Opened again'],
  [/^Renamed$/, 'Renamed'],
  [/^Changed the goal$/, 'Changed the goal'],
  [/^Waiting: (?<what>[^]+)$/, 'Waiting: {what}'],
  [/^Asked: (?<question>[^]+)$/, 'Asked: {question}'],
  [/^Answered: (?<answer>[^]+)$/, 'Answered: {answer}'],
  [/^The open question was dropped: (?<question>[^]+)$/, 'The open question was dropped: {question}'],
  [/^Moved to the person$/, 'Moved to the person'],
  [/^Moved to (?<name>[^]+)$/, 'Moved to {name}'],
  [/^Linked (?<links>[^]+)$/, 'Linked {links}'],
  [/^Comes after #(?<n>\d+)$/, 'Comes after #{n}'],
  [/^Comes after no other item$/, 'Comes after no other item'],
  [/^Done$/, 'Done'],
  [/^Done \(forced: (?<why>[^]+?)\): (?<result>[^]+)$/, 'Done (forced: {why}): {result}'],
  [/^Done \(forced: (?<why>[^]+?)\)$/, 'Done (forced: {why})'],
  [/^Done: (?<result>[^]+)$/, 'Done: {result}'],
  [/^The answer was sent to the session that asked$/, 'The answer was sent to the session that asked'],
  [/^The answer could not be sent to the session that asked; it is kept here$/, 'The answer could not be sent to the session that asked; it is kept here'],
  [/^The session that asked was not running; it was started to take the answer$/, 'The session that asked was not running; it was started to take the answer'],
]

const PHONE_PAGE_FORMS: readonly Form[] = [[/^Port (?<port>\d+) is in use \(another Oyakata\?\)$/, 'Port {port} is in use (another Oyakata?)']]

/** Why the phone's page is not open (see main/mobile.ts), else as the system said it. */
export const phonePageProblem = (error: string, t: Translate): string => formOf(PHONE_PAGE_FORMS, error, t) ?? error

/** Why a worktree was not made, where that names something (see main/worktrees.ts, moveTarget.ts and startOnMachine.ts). */
export const WORKTREE_FORMS: readonly Form[] = [
  [/^The name (?<name>[^]+) is taken in (?<repo>[^]+)\. Please choose another\.$/, 'The name {name} is taken in {repo}. Please choose another.'],
  [/^The name (?<name>[^]+) is taken\. Please choose another\.$/, 'The name {name} is taken. Please choose another.'],
  [/^The name (?<name>[^]+) is taken\. Please try again\.$/, 'The name {name} is taken. Please try again.'],
  [/^The folder for worktrees is not there: (?<folder>[^]+)$/, 'The folder for worktrees is not there: {folder}'],
  [/^There is no branch (?<branch>[^]+) to start from\.$/, 'There is no branch {branch} to start from.'],
  [/^There is no branch (?<branch>[^]+)\.$/, 'There is no branch {branch}.'],
  [/^Its branch (?<branch>[^]+) is not there either\.$/, 'Its branch {branch} is not there either.'],
  [/^The branch (?<branch>[^]+) is checked out in another worktree\.$/, 'The branch {branch} is checked out in another worktree.'],
  [/^The branch (?<branch>[^]+) here and the pull request have gone separate ways\. Rename or delete that branch, then try again\.$/, 'The branch {branch} here and the pull request have gone separate ways. Rename or delete that branch, then try again.'],
  [/^The branch (?<branch>[^:]+) could not be fetched: it is not on the remote\.$/, 'The branch {branch} could not be fetched: it is not on the remote.'],
  [/^The branch (?<branch>[^:]+) could not be fetched: (?<error>[^]+)$/, 'The branch {branch} could not be fetched: {error}'],
  [/^The pull request could not be fetched: (?<error>[^]*)$/, 'The pull request could not be fetched: {error}'],
  [/^The branch (?<branch>[^]+) there has commits of its own\.$/, 'The branch {branch} there has commits of its own.'],
  [/^The branch (?<branch>[^]+) there changed\. Look at it again before moving\.$/, 'The branch {branch} there changed. Look at it again before moving.'],
  [/^The repository (?<folder>[^]+) is not there\.$/, 'The repository {folder} is not there.'],
]

/** Why a worktree was not made, in the app's own words where they are the app's; git's own stay as they are. In one of several repositories, that one is named first. */
export function worktreeProblem(error: string, t: Translate): string {
  const whole = formOf(WORKTREE_FORMS, error, t)
  if (whole !== null) return whole
  const own = t(error)
  if (own !== error) return own
  const of = /^(?<repo>[^:\n]+): (?<said>[^]+)$/.exec(error)?.groups
  return of ? `${of.repo}: ${formOf(WORKTREE_FORMS, of.said!, t) ?? t(of.said!)}` : error
}

const START_FORMS: readonly Form[] = [
  [/^The agent did not open a conversation within (?<seconds>\d+) seconds\. Check that its command runs in a terminal, then start it again\.$/, 'The agent did not open a conversation within {seconds} seconds. Check that its command runs in a terminal, then start it again.'],
  [/^The folder is not there: (?<folder>[^]+)$/, 'The folder is not there: {folder}'],
  [/^(?<machine>[^]+): another machine answers to this name now, so the setup command was not run\.$/, '{machine}: another machine answers to this name now, so the setup command was not run.'],
  [/^(?<machine>[^]+): another machine answers to this name now, so nothing was started\.$/, '{machine}: another machine answers to this name now, so nothing was started.'],
  [/^The session host on (?<machine>[^]+) must be replaced first, which ends its (?<count>\d+) sessions: its sessions cannot go on with this version \((?<versions>[^)]+)\)$/, 'The session host on {machine} must be replaced first, which ends its {count} sessions: its sessions cannot go on with this version ({versions})'],
  // A project's preview whose port is taken (see main/previewStart.ts).
  [/^Port (?<port>\d+) is not free, and \.claude\/launch\.json allows no other \("autoPort" is false\)\. Close the program that uses the port, or change "port" there\.$/, 'Port {port} is not free, and .claude/launch.json allows no other ("autoPort" is false). Close the program that uses the port, or change "port" there.'],
  [/^Port (?<port>\d+) is not free, and the script "(?<script>[^]+)" in package\.json has it written in, so the server was not started\. Close the program that uses the port, or change the port in both the script and \.claude\/launch\.json\.$/, 'Port {port} is not free, and the script "{script}" in package.json has it written in, so the server was not started. Close the program that uses the port, or change the port in both the script and .claude/launch.json.'],
  [/^Port (?<port>\d+) is not free, and Oyakata could not tell whether the server can use another, so it was not started\. Close the program that uses the port\. Or, if the server reads its port from PORT, set "autoPort" to true in \.claude\/launch\.json\.$/, 'Port {port} is not free, and Oyakata could not tell whether the server can use another, so it was not started. Close the program that uses the port. Or, if the server reads its port from PORT, set "autoPort" to true in .claude/launch.json.'],
  [/^(?<command>[^]+) was not found on (?<machine>[^]+)\. Install it there, then restart this session\.$/, '{command} was not found on {machine}. Install it there, then restart this session.'],
]

/** Why a session did not start (see main/sessionRuntime.ts, startOnMachine.ts and machineReady.ts), else as the system said it. On another machine, that one is named first. */
export function whyNotStarted(error: string, t: Translate): string {
  const whole = formOf(START_FORMS, error, t)
  if (whole !== null) return whole
  const own = t(error)
  if (own !== error) return own
  const on = /^(?<machine>[^:\n]+): (?<said>[^]+)$/.exec(error)?.groups
  return on ? `${on.machine}: ${t(on.said!)}` : error
}

const BOT_FORMS: readonly Form[] = [[/^Its agent stopped \((?<code>[^)]+)\)\.$/, 'Its agent stopped ({code}).']]

/** Why a bot could not wake or look around (see main/botWakes.ts and lookAround.ts), else as its agent said it. */
export const botProblem = (why: string, t: Translate): string => formOf([...BOT_FORMS, ...START_FORMS], why, t) ?? worktreeProblem(why, t)

/** Whether an answer was sent: said in the answer's own line, after it. */
export const ITEM_ANSWER_ENDS: Readonly<Record<string, string>> = {
  'The answer was sent to the session that asked': '(sent to the session that asked)',
  'The answer could not be sent to the session that asked; it is kept here': '(it could not be sent to the session that asked)',
  'The session that asked was not running; it was started to take the answer': '(the session that asked was started to take it)',
}

/** An item's log as shown, newest first: the app's own words translated, an answer and whether it was sent in one line. */
export function itemLogLines(log: readonly { at: number; by: string; what: string }[], t: Translate): { at: number; by: string; what: string }[] {
  const lines: { at: number; by: string; what: string }[] = []
  let answer = false
  for (const entry of log) {
    const last = lines.at(-1)
    if (last && answer && Object.hasOwn(ITEM_ANSWER_ENDS, entry.what)) {
      last.what += ` ${t(ITEM_ANSWER_ENDS[entry.what]!)}`
      continue
    }
    answer = entry.what.startsWith('Answered: ')
    lines.push({ ...entry, what: formOf(ITEM_LOG_FORMS, entry.what, t) ?? entry.what })
  }
  return lines.reverse()
}

/** Every text the forms above are shown as, for the test for missing translations. */
export const HISTORY_TEXTS: readonly string[] = [...[...RUN_FORMS, ...RUN_ENDINGS, ...ITEM_LOG_FORMS, ...PHONE_PAGE_FORMS, ...WORKTREE_FORMS, ...START_FORMS, ...BOT_FORMS].map(([, text]) => text), ...Object.values(ITEM_ANSWER_ENDS)]
