// An editor's model holds one kind of line break, so a file with more than one would be saved with
// them all alike. Where a change is made to one part alone (a cell of a table), the file's own text
// is kept beside the model, for the version of it that change led to. Undo and redo go back to
// those versions; anything typed makes a new one, which is saved as the model has it.
import type * as Monaco from 'monaco-editor/editor/editor.api'

type Model = Monaco.editor.ITextModel
const kept = new WeakMap<Model, Map<number, string>>()

/** `text` is what the model's present version is on disk. */
export function keepOnDisk(model: Model, text: string): void {
  const version = model.getAlternativeVersionId()
  if (text === model.getValue()) {
    kept.get(model)?.delete(version)
    return
  }
  let versions = kept.get(model)
  if (!versions) kept.set(model, (versions = new Map()))
  versions.set(version, text)
}

/** The kept text of the present version; none when the model's own text is the file's. */
export function onDisk(model: Model): string | undefined {
  return kept.get(model)?.get(model.getAlternativeVersionId())
}

export function textToSave(model: Model): string {
  return onDisk(model) ?? model.getValue()
}
