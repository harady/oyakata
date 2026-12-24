import { claudeSideAnswer, claudeSideQuestionArgs, claudeUserMessageLine, JsonLineSplitter } from '@oyakata/core'
import type { StartPiped } from '../shared/pipedProgram'
import { sideCopy, type SideCopy } from './sideChats'

/**
 * A copy of a Claude Code conversation that has no tools and is never saved: the main conversation, its
 * files and its status do not change. It takes one question after another on its input.
 */
export function openClaudeSideCopy(conversationId: string, model: string | undefined, start: StartPiped): SideCopy {
  return sideCopy((on) => {
    const lines = new JsonLineSplitter()
    const program = start(claudeSideQuestionArgs(conversationId, model), {
      output: (data) => {
        for (const line of lines.push(data)) {
          const said = claudeSideAnswer(line)
          if (said) said.ok ? on.answered(said.answer) : on.failed()
        }
      },
      ended: () => on.failed(),
    })
    return {
      ask: (question) => program.write(claudeUserMessageLine(`Answer only the following side question using the conversation so far as context. Do not continue the main task.\n\n${question}`) + '\n'),
      close: () => program.stop(),
    }
  })
}
