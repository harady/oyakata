import { t } from './i18n'

/** Files named in a question or a note: the first ones, and how many more there are. */
export function someNames(paths: readonly string[], most: number, between: string): string {
  const files = paths.slice(0, most).map((path) => JSON.stringify(path)).join(between)
  return paths.length > most ? t('{files} and {count} more', { files, count: paths.length - most }) : files
}
