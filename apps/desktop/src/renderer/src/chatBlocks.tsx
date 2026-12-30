// The blocks of a chat's conversation as shown: a message, a run of tool calls, the files a turn
// changed, or a finished turn's work folded into one row, which shows its blocks again.
import { memo, useContext } from 'react'
import { summarizeToolRun, toolsIn, type ChatShown, type ChatTurnSteps } from '@oyakata/core'
import { ChatFindTarget } from './chatContexts'
import { runSentence } from './chatFormat'
import { ChatMessage } from './chatMessage'
import { useRememberedOpen } from './chatOpenRows'
import { RowImages, ToolRunRow, TurnChangesCard } from './chatToolRows'
import { currentLanguage, t } from './i18n'

/** One thing in the conversation as shown: a message, a tool call, a run of calls, or a folded turn's work. */
// Older blocks keep the same object as the conversation grows. The language can change independently.
export const ShownBlock = memo(function ShownBlock(props: { block: ChatShown; language: ReturnType<typeof currentLanguage> }) {
  const { block } = props
  // Nothing in it: not read (see chatGlimpses.ts).
  if (block.kind === 'turn-steps' && !block.blocks.length) return <div className="turn-steps unread" />
  if (block.kind === 'turn-steps') return <TurnStepsRow steps={block} />
  if (block.kind === 'turn-changes') return <TurnChangesCard id={block.id} files={block.files} toolIds={block.toolIds} cut={block.cut} />
  if (block.kind === 'tool-run') return <ToolRunRow run={block} />
  return <ChatMessage item={block} />
})

/**
 * The work of a finished turn before its answer (the agent's notes and its tool calls), as
 * one row: how many steps, and what the calls did. It opens to show them.
 */
function TurnStepsRow(props: { steps: ChatTurnSteps }) {
  const { blocks } = props.steps
  const found = useContext(ChatFindTarget)
  const showsMatch = !!found && blocks.some((block) => block.id === found)
  const tools = toolsIn(blocks)
  const { kinds, failed, blocked } = summarizeToolRun(tools)
  const count = blocks.reduce((n, b) => n + (b.kind === 'tool-run' ? b.tools.length : 1), 0)
  const { drawn, ...remembered } = useRememberedOpen(`turn-steps:${props.steps.id}`)
  return (
    <>
      <details className="turn-steps" {...remembered} open={remembered.open || showsMatch}>
        <summary>
          <span className="turn-steps-count">{t(count === 1 ? '1 step' : '{n} steps', { n: count })}</span>
          {kinds.length > 0 && <span className="turn-steps-sentence">· {runSentence(kinds)}</span>}
          {failed > 0 && <span className="tool-run-failed">· {t('{n} failed', { n: failed })}</span>}
          {blocked > 0 && <span className="tool-run-blocked">· {t('{n} blocked', { n: blocked })}</span>}
          <RowImages tools={tools} />
        </summary>
        <div className="turn-steps-body">
          {(drawn || showsMatch) && blocks.map((block) => (
            <ShownBlock key={`${block.kind}:${block.id}`} block={block} language={currentLanguage()} />
          ))}
        </div>
      </details>
    </>
  )
}
