/** The longest question a side chat takes, with its quote. */
export const SIDE_QUESTION_MAX = 8000

/** Whether a side chat takes a question of this length: the page asks this before it sends one, and the main process before it asks the agent. */
export const sideQuestionFits = (question: string): boolean => question.trim().length <= SIDE_QUESTION_MAX
