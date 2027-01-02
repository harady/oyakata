// The cards a chat shows for what the agent asks or lays out: a question, a plan to approve, a
// permission, the model choice its terminal shows, and its list of tasks. Answered by keys typed
// into its terminal, step by step, or through its approval hook.
import { useCallback, useContext, useEffect, useRef, useState, type ReactNode } from 'react'
import {
  askAnswerKeys,
  codexModelSwitchMenu,
  DENIAL_REASON_MAX,
  isFeedbackChoice,
  screenChoices,
  selectorOpen,
  suggestionWords,
  type ApprovalAnswer,
  type ApprovalRequest,
  type AskQuestion,
  type AskSelection,
  type ChatTodo,
  type CodexModelSwitchMenu,
  type KeyStep,
  type PermissionSuggestion,
} from '@oyakata/core'
import * as approvals from './approvals'
import { useEnterAllows, type BoxOfCard } from './approveWithEnter'
import { keepOnPrompt, keptOnPrompt, useCardDraft, useKeptOnPrompt } from './cardDrafts'
import { FollowLatest } from './chatContexts'
import { exactTime } from './chatFormat'
import { MessageText } from './chatMarkdown'
import { chatTerminal, phoneCan } from './chatTerminal'
import { t } from './i18n'
import { nextTry, type KeysTried } from './keysOnce'
import { requestDetail, requestSays } from './ownWords'
import { shownAsked, shownPlan, shownWords } from '../../shared/shownText'

/** The least and the most time between the steps of an answer typed into the agent's selector. */
const STEP_MIN_MS = 250
const STEP_MAX_MS = 3000

/**
 * Answers an agent's selector (a question, a plan approval) by typing its steps one at a time,
 * each once the screen shows the one before was taken (it changed), or after a while. Sent on a
 * set beat, a busy computer could have the selector get the next key before it was ready for it
 * (a choice and the words after it as one). False when the session's terminal is not running.
 */
function typeStepByStep(sessionId: string, promptId: string, steps: readonly KeyStep[], tell: (keys: Keys | undefined) => void): boolean {
  const term = chatTerminal()
  if (!steps.length) return false
  const settle = term.settleKeys && phoneCan('keys-once') ? term.settleKeys : undefined
  if (!settle) return typeSteps(sessionId, promptId, steps, tell, 0)
  const tried = keptOnPrompt<KeysTried>(promptId, KEYS_TRIED)
  const plan = nextTry(tried, steps, Date.now())
  if (plan === 'moved') tell('partly')
  else if (plan !== 'ask') return typeSteps(sessionId, promptId, steps, tell, plan.from, plan)
  else if (tried) {
    // Another answer than the one whose first key was lost: only once the computer says that key never came.
    tell('sending')
    void settle(sessionId, tried.ids[0]!, Date.now() - tried.at).then((how) => {
      if (how === 'sent') return tell('partly')
      if (how === 'unreached') return tell('again')
      keepOnPrompt(promptId, KEYS_TRIED, undefined)
      // Not known whether the first key came: of several, the selector may be a step on.
      if (how === 'unsure') return tell(tried.ids.length > 1 ? 'partly' : 'unsure')
      const fresh = nextTry(undefined, steps, Date.now())
      if (fresh !== 'moved' && fresh !== 'ask') typeSteps(sessionId, promptId, steps, tell, 0, fresh)
    })
  }
  return true
}

/** Where a card keeps the answer it sent step by step with IDs, until all of it got there. */
const KEYS_TRIED = 'keysTried'

/** Types the steps from `from` on; `once`: with the IDs the computer takes each by once. */
function typeSteps(sessionId: string, promptId: string, steps: readonly KeyStep[], tell: (keys: Keys | undefined) => void, from: number, once?: { ids: string[]; at: number }): boolean {
  const term = chatTerminal()
  let screen = term.screenLines(sessionId).join('\n')
  let since = Date.now()
  // Keys sent over the network: the next waits for the one before, and none follows one that was lost.
  let onTheWay = false
  let stopped = false
  const kept = (taken: number) => once && keepOnPrompt(promptId, KEYS_TRIED, taken < steps.length ? { steps: JSON.stringify(steps), ids: once.ids, taken, at: once.at } satisfies KeysTried : undefined)
  kept(from)
  const type = (i: number): boolean => {
    const typed = term.typeKeys(sessionId, [steps[i]!], once?.ids[i])
    if (typeof typed === 'boolean') return typed
    onTheWay = true
    if (i === from) tell('sending')
    void typed.then((how) => {
      onTheWay = false
      since = Date.now()
      if (how === 'sent') {
        kept(i + 1)
        if (i === steps.length - 1) tell(undefined)
        return
      }
      stopped = true
      // With IDs, a key sent again is typed only if it had not come: the same answer goes on from it.
      if (once && how === 'unreached') return tell('again')
      // A first key turned down was not typed; its ID would be turned down again.
      if (once && i === 0 && how === 'not') kept(steps.length)
      // Once one may have been taken, the selector may be a step on from where the card thinks it
      // is: typed again from the first, each key would land one step off.
      tell(i > 0 || how === 'unsure' || (how === 'unreached' && steps.length > 1) ? 'partly' : how === 'unreached' ? 'unsure' : 'refused')
    })
    return true
  }
  if (!type(from)) return false
  let next = from + 1
  const look = () => {
    if (stopped || next >= steps.length) return
    if (onTheWay) return void setTimeout(look, 50)
    const now = term.screenLines(sessionId).join('\n')
    const waited = Date.now() - since
    if ((now !== screen && waited >= STEP_MIN_MS) || waited >= STEP_MAX_MS) {
      if (!type(next)) return
      screen = now
      next++
      since = Date.now()
    }
    setTimeout(look, 50)
  }
  setTimeout(look, 50)
  return true
}

/**
 * What became of keys that did not all get to the computer: maybe none, only some, none taken, or not
 * known yet of keys the computer takes once (the same answer given again goes on from where it stopped).
 */
type Lost = 'unsure' | 'partly' | 'refused' | 'again'
type Keys = 'sending' | Lost

/**
 * What became of the keys a card sent over the network, kept with its prompt: shown again, the card
 * says it still, and stays shut while keys are on their way or once the selector may have moved.
 */
function useKeys(promptId: string): { shut: boolean; lost: Lost | undefined; tell: (keys: Keys | undefined) => void } {
  const keys = useKeptOnPrompt<Keys>(promptId, 'keys')
  return { shut: keys === 'sending' || keys === 'partly', lost: keys === 'sending' ? undefined : keys, tell: (next) => keepOnPrompt(promptId, 'keys', next) }
}

/** What a card says of an answer that did not get to the computer. */
function LostNote({ why }: { why: Lost }) {
  return (
    <div className="composer-note ask" role="status">
      {why === 'again' ? t('Could not reach the computer. Try again once it is connected.')
        : why === 'refused' ? t('The answer could not be sent. Answer it in the terminal.')
        : why === 'partly' ? t('Could not reach the computer. Answer it on the computer.')
        : t('Could not reach the computer. The answer may have arrived: look at the chat before answering again.')}
    </div>
  )
}

/** What a card says when its answer did not get to the computer, which the person can then give again. */
function UnreachedNote() {
  return <div className="composer-note ask" role="status">{t('Could not reach the computer. Try again once it is connected.')}</div>
}

/** The minimum time between reads while terminal output keeps arriving. */
const SELECTOR_LOOK_MS = 600

/**
 * A terminal selector read off the screen while the agent runs without an approval card.
 * Returns its choices when known, a waiting flag otherwise, and a function that looks now.
 */
export function useTerminalSelector(sessionId: string, codex: boolean, watching: boolean): [boolean | CodexModelSwitchMenu, () => boolean] {
  const [selector, setSelector] = useState<boolean | CodexModelSwitchMenu>(false)
  const terminal = chatTerminal()
  const lookNow = useCallback(() => {
    if (!watching || !terminal.onScreenChange) return false
    const lines = terminal.screenLines(sessionId)
    const menu = codex && terminal.chooseCodexModel && codexModelSwitchMenu(lines)
      ? codexModelSwitchMenu(terminal.screenLines(sessionId, 40, { currentScreen: true }))
      : null
    if (menu) {
      const key = JSON.stringify(menu)
      setSelector((previous) => typeof previous === 'object' && JSON.stringify(previous) === key ? previous : menu)
      return true
    }
    const open = selectorOpen(lines)
    setSelector(open)
    return open
  }, [codex, sessionId, terminal, watching])
  useEffect(() => {
    if (!watching || !terminal.onScreenChange) {
      setSelector(false)
      return
    }
    let timer: ReturnType<typeof setTimeout> | undefined
    let lastRead = 0
    const look = () => {
      timer = undefined
      lastRead = performance.now()
      lookNow()
    }
    const off = terminal.onScreenChange(sessionId, () => {
      timer ??= setTimeout(look, Math.max(0, SELECTOR_LOOK_MS - (performance.now() - lastRead)))
    })
    look()
    return () => {
      off()
      clearTimeout(timer)
    }
  }, [lookNow, sessionId, terminal, watching])
  return [watching ? selector : false, lookNow]
}

export function TerminalModelChoice(props: { menu: CodexModelSwitchMenu; onPick: (number: number) => boolean; onShowTerminal?: () => void }) {
  const [picked, setPicked] = useState<number | null>(null)
  const [failed, setFailed] = useState(false)
  const pick = (number: number) => {
    if (picked !== null) return
    if (props.onPick(number)) {
      setFailed(false)
      setPicked(number)
    } else setFailed(true)
  }
  return (
    <div className="question-card" role="group" aria-label={props.menu.title}>
      <span className="question-hint" dir="auto">{props.menu.title}</span>
      <div className="question-head">
        <span className="question-text" dir="auto">{props.menu.question}</span>
      </div>
      <div className="question-options">
        {props.menu.options.map((option) => (
          <button
            key={option.number}
            type="button"
            className={`question-option${picked === option.number ? ' on' : ''}`}
            disabled={picked !== null}
            onClick={() => pick(option.number)}
          >
            <span className="question-badge" aria-hidden>{picked === option.number ? '✓' : option.number}</span>
            <span className="question-option-words">
              <span className="question-option-label" dir="auto">{option.label}</span>
              {option.description && <span className="question-option-detail" dir="auto">{option.description}</span>}
            </span>
          </button>
        ))}
      </div>
      {failed && <div className="composer-note ask" role="status">{t('The answer could not be sent. Answer it in the terminal.')}</div>}
      {props.onShowTerminal && (
        <div className="approval-actions">
          <button className="link approval-terminal" onClick={props.onShowTerminal}>{t('Show terminal')}</button>
        </div>
      )}
    </div>
  )
}

const TODO_MARK: Record<ChatTodo['status'], string> = { completed: '✓', in_progress: '◐', pending: '○' }

/**
 * The latest plan and the agent's task list, above the message box.
 * Both use the same read-only disclosure.
 */
export function TaskPanel(props: { plan?: string; todos: readonly ChatTodo[]; latest: boolean }) {
  const { plan, todos, latest } = props
  const done = todos.filter((t) => t.status === 'completed').length
  const now = todos.find((t) => t.status === 'in_progress')
  return (
    <details className="task-panel">
      <summary>
        <span className="task-panel-title">{t(latest ? 'Latest plan' : 'Tasks')}</span>
        {todos.length > 0 && <span className="task-panel-count">{t('{done} of {all} done', { done, all: todos.length })}</span>}
        {now && <span className="task-panel-now">◐ {now.text}</span>}
      </summary>
      <div className="task-panel-body">
        {plan && <MessageText text={plan} />}
        {todos.length > 0 && (
          <ul className="task-list">
            {todos.map((todo, i) => (
              <li key={i} className={`task ${todo.status}`}>
                <span className="task-mark" aria-hidden>
                  {TODO_MARK[todo.status]}
                </span>
                <span className="task-text">{todo.text}</span>
              </li>
            ))}
          </ul>
        )}
      </div>
    </details>
  )
}

/**
 * The agent's questions, answered from the chat by pressing the keys a person would in
 * the terminal's selector. The selector stays in the terminal; whichever is answered first
 * counts, and the card goes once the agent moves on.
 */
/** How long a picked answer shows as chosen before the card goes on: long enough to see, short enough to read as one motion. */
const PICK_SHOWN_MS = 200

function PromptSource({ name }: { name?: string }) {
  const shown = name && shownWords(name)
  return shown ? <div className="prompt-source" dir="auto" title={shown}>{shown}</div> : null
}

export function QuestionCard(props: {
  sessionId: string
  /** The id of the prompt that asks: what is picked and written is kept under it. */
  promptId: string
  questions: readonly AskQuestion[]
  subagent?: string
  label: string
  /** The approval, when the stream asked it: answered through it, not by keys in a terminal. */
  streamApproval?: ApprovalRequest
  onShowTerminal?: () => void
}) {
  const { questions } = props
  const [selections, setSelections] = useCardDraft<AskSelection[]>(props.promptId, 'selections', questions.map(() => ({ indices: [] })))
  const [sent, setSent] = useState(false)
  const [failed, setFailed] = useState(false)
  const unreached = approvals.useUnreached(props.streamApproval?.id)
  const keys = useKeys(props.promptId)
  const { lost } = keys
  const shut = sent || keys.shut
  /** Keys that did not get there: the card takes another try, unless the selector may have moved. */
  const tell = (next: Keys | undefined) => {
    keys.tell(next)
    if (next === 'unsure' || next === 'refused' || next === 'again') setSent(false)
  }
  const choose = (qi: number, oi: number) =>
    setSelections((now) =>
      now.map((sel, i) => {
        if (i !== qi) return sel
        if (!questions[qi]?.multiSelect) return { ...sel, indices: [oi] }
        return { ...sel, indices: sel.indices.includes(oi) ? sel.indices.filter((x) => x !== oi) : [...sel.indices, oi].sort((a, b) => a - b) }
      }),
    )
  const setOther = (qi: number, other: string) => setSelections((now) => now.map((sel, i) => (i === qi ? { ...sel, other } : sel)))
  const followLatest = useContext(FollowLatest)
  const submit = (chosen: AskSelection[] = selections) => {
    followLatest()
    if (props.streamApproval) {
      setSent(true)
      void approvals.answer(props.streamApproval, { behavior: 'answer', selections: chosen }).then((ok) => {
        if (!ok) {
          setSent(false)
          setFailed(true)
        }
      })
      return
    }
    keys.tell(undefined)
    if (typeStepByStep(props.sessionId, props.promptId, askAnswerKeys(questions, chosen), tell)) setSent(true)
    else setFailed(true)
  }
  // One question at a time, with the way to the others at its top.
  const [index, setIndex] = useCardDraft(props.promptId, 'index', 0)
  const answeredAt = (sel: readonly AskSelection[], i: number) => (sel[i]?.indices.length ?? 0) > 0 || Boolean(sel[i]?.other?.trim())
  /** On from this question: the next one, or the first left unanswered, or the answers sent. */
  const goOn = (sel: AskSelection[]) => {
    if (index < questions.length - 1) return setIndex(index + 1)
    const open = questions.findIndex((_, i) => !answeredAt(sel, i))
    if (open === -1) submit(sel)
    else setIndex(open)
  }
  // An answer to pick, not marks to make: picking it shows it chosen, then goes on, with no button
  // to press after. Picked again meanwhile, it is taken back.
  const goingOn = useRef<{ timer: ReturnType<typeof setTimeout>; qi: number; oi: number } | null>(null)
  const stopGoingOn = () => {
    if (goingOn.current) clearTimeout(goingOn.current.timer)
    goingOn.current = null
  }
  useEffect(() => stopGoingOn, [])
  const pick = (qi: number, oi: number) => {
    if (questions[qi]?.multiSelect) return choose(qi, oi)
    const takenBack = goingOn.current?.qi === qi && goingOn.current.oi === oi
    stopGoingOn()
    const next = selections.map((s, i) => (i === qi ? { ...s, indices: takenBack ? [] : [oi] } : s))
    setSelections(next)
    if (takenBack) return
    const timer = setTimeout(() => {
      goingOn.current = null
      goOn(next)
    }, PICK_SHOWN_MS)
    goingOn.current = { timer, qi, oi }
  }
  // 1 to 9 pick the option with that number, as the menus do, but only when no one is typing: not in a
  // box (the message box, the answer's own box, a terminal), not while an input method composes, and
  // not while the message box holds a draft that the keyboard could be meant for.
  const card = useRef<HTMLDivElement>(null)
  const numberKeys = useRef<(e: KeyboardEvent) => void>(() => {})
  numberKeys.current = (e) => {
    if (shut || e.defaultPrevented || e.repeat || e.ctrlKey || e.altKey || e.metaKey || e.shiftKey || e.isComposing || e.keyCode === 229) return
    if (!/^[1-9]$/.test(e.key) || !card.current) return
    // A card out of sight (its pane is behind a maximized one) takes no key and does not count as one.
    const shown = (el: Element) => el.getClientRects().length > 0
    if (!shown(card.current)) return
    const target = e.target instanceof HTMLElement ? e.target : null
    if (target?.closest('input, textarea, select, [contenteditable=""], [contenteditable="true"]')) return
    const root = card.current.closest<HTMLElement>('.chat, .turn-answer') ?? card.current.parentElement
    // Whose keys these are: the card's own chat has the keyboard, or no chat does and this is the only card.
    const focus = document.activeElement
    const inside = !!root && focus instanceof Node && root.contains(focus)
    const nowhere = !focus || focus === document.body
    if (!inside && !(nowhere && [...document.querySelectorAll('.question-card')].filter(shown).length === 1)) return
    for (const box of root?.querySelectorAll('textarea') ?? []) if (box.value.trim()) return
    const oi = Number(e.key) - 1
    const options = questions[index]?.options ?? []
    if (oi >= options.length) return
    e.preventDefault()
    pick(index, oi)
  }
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => numberKeys.current(e)
    document.addEventListener('keydown', onKey)
    return () => document.removeEventListener('keydown', onKey)
  }, [])
  // The question set aside, as Esc does in the terminal.
  const dismiss = () => {
    stopGoingOn()
    followLatest()
    setSent(true)
    if (props.streamApproval) void approvals.answer(props.streamApproval, { behavior: 'deny' }).then((ok) => !ok && setSent(false))
    else {
      keys.tell(undefined)
      void chatTerminal().sendEscape(props.sessionId)?.then((how) => how !== 'sent' && tell(how === 'unreached' ? 'unsure' : 'refused'))
    }
  }
  const q = questions[index]!
  const qi = index
  const last = index === questions.length - 1
  // Marks to make, or words typed: a button goes on (on the last question, sends).
  const needsButton = q.multiSelect || Boolean(selections[qi]?.other?.trim())
  return (
    <div ref={card} className="question-card" role="group" aria-label={t('{agent} asks you', { agent: props.label })}>
      <PromptSource name={props.subagent} />
      <div className="question-head">
        <span className="question-text" dir="auto">{q.question}</span>
        {questions.length > 1 && (
          <span className="question-steps">
            <button className="question-step" aria-label={t('Previous question')} title={t('Previous question')} disabled={index === 0} onClick={() => setIndex(index - 1)}>
              ‹
            </button>
            {t('{n} of {all}', { n: index + 1, all: questions.length })}
            <button className="question-step" aria-label={t('Next question')} title={t('Next question')} disabled={last} onClick={() => setIndex(index + 1)}>
              ›
            </button>
          </span>
        )}
        <button className="question-dismiss" aria-label={t('Dismiss')} title={t('Dismiss')} disabled={shut} onClick={dismiss}>
          ×
        </button>
      </div>
      {q.multiSelect && <div className="question-hint">{t('Choose any')}</div>}
      <div className="question-options">
        {q.options.map((o, oi) => {
          const on = selections[qi]?.indices.includes(oi) ?? false
          return (
            <button key={oi} type="button" className={`question-option${on ? ' on' : ''}`} aria-pressed={on} aria-keyshortcuts={oi < 9 ? String(oi + 1) : undefined} disabled={shut} onClick={() => pick(qi, oi)}>
              <span className="question-badge" aria-hidden>
                {on ? '✓' : oi + 1}
              </span>
              <span className="question-option-words">
                <span className="question-option-label" dir="auto">{o.label}</span>
                {o.description && <span className="question-option-detail" dir="auto">{o.description}</span>}
              </span>
            </button>
          )
        })}
      </div>
      {/* Several lines, as an answer typed in the terminal can have: Shift+Enter starts one. */}
      <textarea
        className="question-other"
        dir="auto"
        rows={Math.min(6, (selections[qi]?.other ?? '').split('\n').length)}
        aria-label={t('Something else…')} placeholder={t('Something else…')}
        value={selections[qi]?.other ?? ''}
        disabled={shut}
        onChange={(e) => setOther(qi, e.target.value)}
        onKeyDown={(e) => {
          if (e.key !== 'Enter' || e.shiftKey || e.nativeEvent.isComposing) return
          e.preventDefault()
          if (answeredAt(selections, qi)) goOn(selections)
        }}
      />
      {unreached ? <UnreachedNote />
        : lost ? <LostNote why={lost} />
        : failed && <div className="composer-note ask">{props.streamApproval ? t('The answer could not be sent.') : t('The answer could not be sent. Answer it in the terminal.')}</div>}
      <div className="approval-actions">
        {(needsButton || sent) && (
          <button className="primary" disabled={shut || !answeredAt(selections, qi)} onClick={() => goOn(selections)}>
            {sent && !lost ? t('Sent') : last ? t('Submit') : t('Next')}
          </button>
        )}
        {props.onShowTerminal && (
          <button className="link approval-terminal" onClick={props.onShowTerminal}>
            {t('Show terminal')}
          </button>
        )}
      </div>
    </div>
  )
}

/**
 * The agent's plan, approved from the chat. The choices are read off the terminal's
 * selector, as their wording follows the user's settings; the one that sends the agent
 * back to planning takes the user's words.
 */
export function PlanCard(props: {
  sessionId: string
  /** The id of the prompt that asks: what is written about the plan is kept under it. */
  promptId: string
  plan: string
  subagent?: string
  label: string
  /** The approval, when the stream asked it: its choices are the app's, answered through it. */
  streamApproval?: ApprovalRequest
  onShowTerminal?: () => void
}) {
  const plan = shownPlan(props.plan)
  if (props.streamApproval) return <StreamPlanCard {...props} plan={plan} streamApproval={props.streamApproval} />
  return <TerminalPlanCard {...props} plan={plan} />
}

/** A plan asked in the stream mode: the choices Claude Code's own prompt offers, answered from here. */
function StreamPlanCard(props: { plan: string; label: string; streamApproval: ApprovalRequest; subagent?: string }) {
  const [feedback, setFeedback] = useCardDraft(props.streamApproval.id, 'feedback', false)
  const [words, setWords] = useCardDraft(props.streamApproval.id, 'words', '')
  const openedNow = useRef(false)
  const [sent, setSent] = useState(false)
  const unreached = approvals.useUnreached(props.streamApproval.id)
  const followLatest = useContext(FollowLatest)
  const { planMode } = props.streamApproval
  const answer = (a: Extract<ApprovalAnswer, { behavior: 'plan' }>) => {
    followLatest()
    setSent(true)
    void approvals.answer(props.streamApproval, a).then((ok) => !ok && setSent(false))
  }
  return (
    <div className="approval plan-card" role="group" aria-label={t('{agent} asks to go ahead with its plan', { agent: props.label })}>
      <PromptSource name={props.subagent} />
      <div className="approval-head">
        <span className="approval-mark" aria-hidden>
          ?
        </span>
        <span>{t('{agent} has a plan and asks to go ahead', { agent: props.label })}</span>
      </div>
      <div className="plan-text">
        <MessageText text={props.plan} />
      </div>
      {feedback ? (
        <div className="plan-feedback">
          <textarea value={words} rows={2} aria-label={t('What should change?')} placeholder={t('What should change?')} onChange={(e) => setWords(e.target.value)} autoFocus={openedNow.current} />
          <div className="approval-actions">
            <button className="primary" disabled={sent || !words.trim()} onClick={() => answer({ behavior: 'plan', approve: false, feedback: words })}>
              {t('Send')}
            </button>
            <button className="mini" disabled={sent} onClick={() => setFeedback(false)}>
              {t('Back')}
            </button>
          </div>
        </div>
      ) : (
        <div className="approval-actions">
          <button className="primary" disabled={sent} onClick={() => answer({ behavior: 'plan', approve: true, mode: planMode ?? 'acceptEdits' })}>
            {planMode === 'bypassPermissions' ? t('Yes, and switch to Bypass permissions (no further prompts)') : planMode === 'auto' ? t('Yes, and use auto mode') : t('Yes, and auto-accept edits')}
          </button>
          <button className="mini" disabled={sent} onClick={() => answer({ behavior: 'plan', approve: true, mode: 'default' })}>
            {t('Yes, and manually approve edits')}
          </button>
          <button className="mini" disabled={sent} onClick={() => {
            openedNow.current = true
            setFeedback(true)
          }}>
            {t('No, keep planning')}
          </button>
        </div>
      )}
      {unreached && <UnreachedNote />}
    </div>
  )
}

function TerminalPlanCard(props: { sessionId: string; promptId: string; plan: string; label: string; subagent?: string; onShowTerminal?: () => void }) {
  const [choices, setChoices] = useState<{ number: number; label: string }[]>([])
  const [feedback, setFeedback] = useCardDraft<number | null>(props.promptId, 'feedback', null)
  const [words, setWords] = useCardDraft(props.promptId, 'words', '')
  const openedNow = useRef(false)
  const [sent, setSent] = useState(false)
  useEffect(() => {
    // The selector appears a moment after the request; look for it for a few seconds.
    let tries = 0
    const timer = setInterval(() => {
      const found = screenChoices(chatTerminal().screenLines(props.sessionId))
      if (found.length || ++tries > 30) {
        setChoices(found)
        clearInterval(timer)
      }
    }, 200)
    return () => clearInterval(timer)
  }, [props.sessionId])
  const followLatest = useContext(FollowLatest)
  const keys = useKeys(props.promptId)
  const { lost } = keys
  const shut = sent || keys.shut
  const press = (steps: KeyStep[]) => {
    followLatest()
    keys.tell(undefined)
    const tell = (next: Keys | undefined) => {
      keys.tell(next)
      if (next === 'unsure' || next === 'refused' || next === 'again') setSent(false)
    }
    if (typeStepByStep(props.sessionId, props.promptId, steps, tell)) setSent(true)
  }
  return (
    <div className="approval plan-card" role="group" aria-label={t('{agent} asks to go ahead with its plan', { agent: props.label })}>
      <PromptSource name={props.subagent} />
      <div className="approval-head">
        <span className="approval-mark" aria-hidden>
          ?
        </span>
        <span>{t('{agent} has a plan and asks to go ahead', { agent: props.label })}</span>
      </div>
      <div className="plan-text">
        <MessageText text={props.plan} />
      </div>
      {feedback !== null ? (
        <div className="plan-feedback">
          <textarea value={words} rows={2} aria-label={t('What should change?')} placeholder={t('What should change?')} onChange={(e) => setWords(e.target.value)} autoFocus={openedNow.current} />
          <div className="approval-actions">
            <button className="primary" disabled={shut || !words.trim()} onClick={() => press([{ raw: String(feedback) }, { text: words.trim() }, { raw: '\r' }])}>
              {t('Send')}
            </button>
            <button className="mini" disabled={shut} onClick={() => setFeedback(null)}>
              {t('Back')}
            </button>
          </div>
        </div>
      ) : (
        <div className="approval-actions">
          {choices.length === 0 && <span className="composer-note">{t('Answer it in the terminal.')}</span>}
          {choices.map((c) => (
            <button
              key={c.number}
              className={c.number === 1 ? 'primary' : 'mini'}
              disabled={shut}
              onClick={() => {
                if (!isFeedbackChoice(c.label)) return press([{ raw: String(c.number) }])
                openedNow.current = true
                setFeedback(c.number)
              }}
            >
              {c.label}
            </button>
          ))}
          {props.onShowTerminal && (
            <button className="link approval-terminal" onClick={props.onShowTerminal}>
              {t('Show terminal')}
            </button>
          )}
        </div>
      )}
      {lost && <LostNote why={lost} />}
    </div>
  )
}

// Keep command prefixes separate from the translated text of the button.
function suggestionText(s: PermissionSuggestion): string {
  const words = suggestionWords(s.update)
  if (words) return t(words.text, words.values)
  if (typeof s.update.codexPrefix === 'string') return t("Yes, and don't ask again for commands that start with “{prefix}” (saved in Codex settings across chats and folders)", { prefix: s.update.codexPrefix })
  return t(s.label)
}

function approvalSummary(request: ApprovalRequest): string {
  const files = request.inFolder ?? requestSays(request, 'summary', t)
  return request.moreFiles ? t('{files} and {count} more', { files, count: request.moreFiles }) : files
}

function approvalDetail(request: ApprovalRequest): string {
  // A connection: the command that asked for it first, as that is what runs, then where to and the agent's reason.
  const { connection } = request
  const folder = request.runsIn ? [t('In the folder {folder}', { folder: request.runsIn })] : []
  if (connection) return [...folder, ...(connection.command ? [connection.command] : []), connection.address, ...(request.detail ? [t('Reason: {reason}', { reason: request.detail })] : [])].join('\n\n')
  const permissions = request.turnPermissions
  // A command to run somewhere else than the conversation's folder says where, first.
  if (request.runsIn) return [...folder, requestDetail(request, t)].join('\n\n')
  if (!permissions) return requestDetail(request, t)
  return [
    [
      ...(permissions.network ? [t('Network access')] : []),
      ...permissions.read.map((path) => t('Read access to {path}', { path })),
      ...permissions.write.map((path) => t('Write access to {path}', { path })),
    ].join('\n'),
    ...(request.detail ? [t('Reason: {reason}', { reason: request.detail })] : []),
  ].join('\n\n')
}

/**
 * The detail of an edit, its removed and added lines colored as in the chat's diffs. The text is
 * the same to the character, as it is what is read before allowing; every other detail, and what
 * the agent says over the lines of an edit, stays plain.
 */
function detailLines(request: ApprovalRequest, detail: string): ReactNode {
  const from = request.diffFrom ?? (request.toolName === 'Edit' ? 0 : undefined)
  if (from === undefined || request.diffUnavailable) return detail
  const lines = detail.split('\n')
  // The card may have put lines of its own over those of the request.
  const first = from + lines.length - request.detail.split('\n').length
  return lines.flatMap((line, i) => {
    const kind = i < first ? null : line.startsWith('- ') ? 'del' : line.startsWith('+ ') ? 'add' : null
    return [i ? '\n' : '', kind ? <span key={i} className={`diff-line ${kind}`}>{line}</span> : line]
  })
}

/**
 * A permission prompt, answered from the chat through the agent's hook. Claude Code shows
 * the same prompt in its terminal, and whichever is answered first counts; Codex shows
 * its own only once the chat lets the question go (see main/approvals.ts). `box`: the message box
 * under it, from which Enter answers Yes (see approveWithEnter.ts).
 */
/** What a card's heading says and what its frame holds: the same on its own and in a list of requests. */
function approvalShown(request: ApprovalRequest, label: string): { asks: string; heading: ReactNode; body: ReactNode } {
  const { connection, outsideSandbox, inFolder } = request
  const oneLine = request.detail === request.summary || !!connection
  // A letter that cannot be seen shows as its code.
  const shown = (text: string) => shownAsked(request.toolName, text)
  const tool = shown(requestSays(request, 'toolName', t))
  const host = connection && shown(connection.host)
  const plan = request.planText !== undefined
  // The bold tool name, or the host, sits inside the sentence, so the translated sentence is split at it.
  const [wantsBefore, wantsAfter] = (connection ? t('{agent} wants to connect to {host}', { agent: label, host: '{tool}' })
    : outsideSandbox ? t('{agent} wants to use {tool} outside the sandbox', { agent: label, tool: '{tool}' })
    : t('{agent} wants to use {tool}', { agent: label, tool: '{tool}' })).split('{tool}')
  const asks = plan ? t('{agent} asks to go ahead with its plan', { agent: label })
    : connection ? t('{agent} asks to connect to {host}', { agent: label, host: host! })
    : outsideSandbox ? t('{agent} asks to use {tool} outside the sandbox', { agent: label, tool })
    : t('{agent} asks to use {tool}', { agent: label, tool })
  const heading = plan ? <span>{t('{agent} has a plan and asks to go ahead', { agent: label })}</span> : <span>
    {wantsBefore}
    <b>{host ?? tool}</b>
    {wantsAfter}
    {request.summary && !oneLine && <span className="approval-summary" title={inFolder && shown(request.summary)}> — {shown(approvalSummary(request))}</span>}
  </span>
  // The file by its path in the session's folder, where it is surely there; the whole path on hover.
  const detail = shown(oneLine && inFolder ? inFolder : approvalDetail(request))
  const runs = [...(request.inBackground ? [t('Runs in the background')] : []), ...(request.timeoutMs ? [t('Timeout: {time}', { time: exactTime(request.timeoutMs) })] : [])]
  const body = <>
    {/* Apart from the frame, which holds what runs and nothing else. */}
    {request.reason && <div className="approval-summary approval-why">{t('Reason: {reason}', { reason: shownWords(request.reason) })}</div>}
    {runs.length > 0 && <div className="approval-summary">{runs.join(' · ')}</div>}
    {plan && <div className="plan-text"><MessageText text={shownPlan(request.planText!)} /></div>}
    {detail && <pre className="approval-detail" title={oneLine && inFolder ? shown(request.summary) : undefined}>{detailLines(request, detail)}</pre>}
  </>
  return { asks, heading, body }
}

export function ApprovalCard(props: { request: ApprovalRequest; label: string; box?: BoxOfCard; onShowTerminal?: () => void }) {
  const { request, label } = props
  const [busy, setBusy] = useState(false)
  const [reviewIds, setReviewIds] = useState<Set<string> | null>(null)
  // This draft belongs to this request alone, never to the session's message queue.
  const [reason, setReason] = useCardDraft<string | null>(request.id, 'reason', null)
  // Its box takes the keyboard as it is opened, not when the card is shown again with it open.
  const openedNow = useRef(false)
  const explainButton = useRef<HTMLButtonElement>(null)
  const back = () => {
    setReason(null)
    requestAnimationFrame(() => explainButton.current?.focus())
  }
  const followLatest = useContext(FollowLatest)
  const unreached = approvals.useUnreached(request.id)
  const reply = (a: Parameters<typeof approvals.answer>[1]) => {
    followLatest()
    setBusy(true)
    void approvals.answer(request, a).finally(() => setBusy(false))
  }
  const card = useRef<HTMLDivElement>(null)
  const yes = useRef<HTMLButtonElement>(null)
  const byEnter = useEnterAllows(card, yes, request, busy, props.box, () => reply({ behavior: 'allow' }))
  const permissions = request.turnPermissions
  const permissionTitle = t('{agent} requests additional permissions', { agent: label })
  const group = [request, ...(request.followingApprovals ?? [])]
  if (reviewIds) {
    const reviewed = group.filter((item) => reviewIds.has(item.id))
    const allowReviewed = async () => {
      followLatest()
      setBusy(true)
      try {
        for (const item of reviewed) {
          await approvals.answer(item, { behavior: 'allow' })
          if (approvals.isUnreached(item.id)) break
        }
      } finally {
        setBusy(false)
        setReviewIds(null)
      }
    }
    return (
      <div ref={card} className="approval" role="alertdialog" aria-label={t('Review pending requests')}>
        <b>{t('Review pending requests')}</b>
        <ol className="approval-review">
          {reviewed.map((item) => <li key={item.id}>
            <PromptSource name={item.subagent} />
            {(() => { const shown = approvalShown(item, label); return <>{shown.heading}{shown.body}</> })()}
          </li>)}
        </ol>
        <div className="approval-actions">
          <button className="primary" disabled={busy} onClick={() => void allowReviewed()}>{t('Allow listed requests ({count})', { count: String(reviewed.length) })}</button>
          <button className="mini" disabled={busy} onClick={() => setReviewIds(null)}>{t('Back')}</button>
        </div>
      </div>
    )
  }
  const { asks, heading, body } = approvalShown(request, label)
  return (
    <div ref={card} className="approval" role="alertdialog" aria-label={permissions ? permissionTitle : asks}>
      <PromptSource name={request.subagent} />
      <div className="approval-head">
        <span className="approval-mark" aria-hidden>
          !
        </span>
        {permissions ? <b>{permissionTitle}</b> : heading}
      </div>
      {body}
      {unreached && <UnreachedNote />}
      {reason !== null ? (
        <div className="approval-reason" onKeyDown={(event) => {
          if (event.key !== 'Escape' || event.nativeEvent.isComposing || event.keyCode === 229) return
          event.stopPropagation()
          back()
        }}>
          <textarea autoFocus={openedNow.current} rows={2} maxLength={DENIAL_REASON_MAX} disabled={busy}
            aria-label={t('What should change?')} placeholder={t('What should change?')}
            value={reason} onChange={(e) => setReason(e.target.value)} />
          <div className="approval-actions">
            <button className="primary" disabled={busy || !reason.trim()} onClick={() => reply({ behavior: 'deny', reason: reason.trim() })}>
              {t('Decline with reason')}
            </button>
            <button className="mini" disabled={busy} onClick={back}>{t('Back')}</button>
          </div>
        </div>
      ) : <div className="approval-actions">
        <button ref={yes} className={`primary${props.box && !permissions ? ' approval-yes' : ''}`} disabled={busy} aria-keyshortcuts={byEnter ? 'Enter' : undefined} onClick={() => reply({ behavior: 'allow' })}>
          {permissions ? t('Allow for this turn') : request.yesLabel ? shownWords(request.yesLabel) : t('Yes')}
          {byEnter && <kbd aria-hidden>↵</kbd>}
        </button>
        {request.suggestions.map((s, i) => {
          const save = typeof s.update.codexPrefix === 'string'
          return (
            <button key={i} className="mini" data-prefix={save || undefined} disabled={busy}
              onClick={() => reply(save ? { behavior: 'allow', suggestion: i, saveCodexRule: true } : { behavior: 'allow', suggestion: i })}>
              {shownAsked(request.toolName, suggestionText(s))}
            </button>
          )
        })}
        <span className="approval-no">
          <button className="mini" disabled={busy} onClick={() => reply({ behavior: 'deny' })}>
            {t('No')}
          </button>
          {request.canExplainDenial && (
            <button ref={explainButton} className="mini" disabled={busy}
              aria-label={t('Decline with reason')} title={t('Decline with reason')} onClick={() => {
                openedNow.current = true
                setReason('')
              }}>▾</button>
          )}
        </span>
        {group.length > 1 && <button className="mini" disabled={busy} onClick={() => setReviewIds(new Set(group.map((item) => item.id)))}>
          {t('Review pending requests')}
        </button>}
        {props.onShowTerminal && (
          <button className="link approval-terminal" onClick={props.onShowTerminal}>
            {t('Show terminal')}
          </button>
        )}
      </div>}
    </div>
  )
}
