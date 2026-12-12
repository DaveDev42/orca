// A code editor takes dictation through its own API; Monaco's EditContext is neither a text field nor
// contenteditable, so the generic paths would send its words to the clipboard.

/** Spaces and inserts at the editor's cursors; false when it can't take text now (read-only, disposed). */
export type DictationEditorInsert = (text: string) => boolean
type EditorResolver = (focused: Element) => DictationEditorInsert | null

let editorResolver: EditorResolver | null = null

/** The code editor installs this once it loads, so a dictation started in it lands through its API. */
export function registerDictationEditorResolver(resolve: EditorResolver): () => void {
  editorResolver = resolve
  return () => {
    if (editorResolver === resolve) {
      editorResolver = null
    }
  }
}

export function readFocusedDictationEditor(
  focused: Element
): { kind: 'editor'; insert: DictationEditorInsert; element: HTMLElement } | null {
  const insert = editorResolver?.(focused)
  return insert && focused instanceof HTMLElement
    ? { kind: 'editor', insert, element: focused }
    : null
}
