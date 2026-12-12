import type * as Monaco from 'monaco-editor'
import { registerDictationEditorResolver } from '@/components/dictation/dictation-editor-target'
import { dictationSeparators } from '../../../../../shared/speech/dictation/dictation-transcript-spacing'

let installed = false

/**
 * Dictation into a code editor. Monaco takes input through EditContext, which is neither a text field nor
 * contenteditable, so without this the words went to the clipboard. Install once.
 */
export function installMonacoDictationTarget(
  monaco: Pick<typeof Monaco, 'editor' | 'Selection'>
): void {
  if (installed) {
    return
  }
  installed = true
  registerDictationEditorResolver((focused) => {
    if (!focused.closest('.monaco-editor')) {
      return null
    }
    const editor = monaco.editor
      .getEditors()
      .find((candidate) => candidate.getDomNode()?.contains(focused))
    return editor ? (text) => insertDictatedText(monaco, editor, text) : null
  })
}

/** Inserts at every cursor, spaced from the text beside it on its line, as one undo step; the cursors end after it. */
export function insertDictatedText(
  monaco: Pick<typeof Monaco, 'editor' | 'Selection'>,
  editor: Monaco.editor.ICodeEditor,
  text: string
): boolean {
  const model = editor.getModel()
  const selections = editor.getSelections()
  if (!model || !selections?.length || editor.getOption(monaco.editor.EditorOption.readOnly)) {
    return false
  }
  const edits = selections.map((selection) => {
    const before = model.getValueInRange({
      startLineNumber: selection.startLineNumber,
      startColumn: 1,
      endLineNumber: selection.startLineNumber,
      endColumn: selection.startColumn
    })
    const after = model.getValueInRange({
      startLineNumber: selection.endLineNumber,
      startColumn: selection.endColumn,
      endLineNumber: selection.endLineNumber,
      endColumn: model.getLineMaxColumn(selection.endLineNumber)
    })
    const { leading, trailing } = dictationSeparators(before, text, after)
    return { range: selection, text: `${leading}${text}${trailing}`, forceMoveMarkers: true }
  })
  editor.pushUndoStop()
  const applied = editor.executeEdits('dictation', edits, (inverse) =>
    inverse.map(
      ({ range }) =>
        new monaco.Selection(
          range.endLineNumber,
          range.endColumn,
          range.endLineNumber,
          range.endColumn
        )
    )
  )
  editor.pushUndoStop()
  return applied
}
