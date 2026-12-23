// Why a session on another machine did not start, where the page says it in the person's language.

/** What its start answers when the program of its agent is not on that machine. */
export const notFoundThere = (command: string, machine: string): string => `${command} was not found on ${machine}. Install it there, then restart this session.`

/** The program and the machine that such an answer names; null for any other. */
export function programNotThere(error: string): { command: string; machine: string } | null {
  const named = /^(.+) was not found on (.+)\. Install it there, then restart this session\.$/.exec(error)
  return named && { command: named[1]!, machine: named[2]! }
}
