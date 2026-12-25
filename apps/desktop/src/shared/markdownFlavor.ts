import remarkGfm from 'remark-gfm'

/**
 * GitHub's Markdown, as every place that draws or searches it reads it: tables, task lists, bare
 * links, and text struck through between two tildes on each side.
 *
 * One tilde strikes nothing through. It is how ranges are written in Japanese, Chinese and Korean
 * ("1~3月", "10:00~12:00"), so two ranges in a sentence would lose their tildes and have all the
 * words between them struck through.
 */
export const githubMarkdown: [typeof remarkGfm, { singleTilde: boolean }] = [remarkGfm, { singleTilde: false }]
