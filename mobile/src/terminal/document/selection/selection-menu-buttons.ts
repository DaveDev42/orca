import type { TerminalDocumentScope, TerminalDocumentSelection } from '../document-scope'
import { notify } from '../host-bridge/host-notify'
import { cancelSelect } from './selection-mode'
import { repositionOverlay } from './selection-overlay'
import { applyXtermSelection, selectionColumnsChanged } from './selection-range'

// Drags replace an end; moved rows edit it in place. Same two objects: still Select all.
const selectAllEndsByScope = new WeakMap<
  TerminalDocumentScope,
  Pick<TerminalDocumentSelection, 'anchor' | 'focus'>
>()

/** The menu's Select all, and Cmd+A on a hardware keyboard: the whole buffer, copied without its empty end. */
export function selectAllTerminal(scope: TerminalDocumentScope) {
  const { term } = scope
  if (!term) {
    return
  }
  term.selectAll()
  scope.sel = {
    anchor: { col: 0, row: 0 },
    focus: { col: term.cols - 1, row: term.buffer.active.length - 1 },
    activeHandle: null
  }
  selectAllEndsByScope.set(scope, { anchor: scope.sel.anchor, focus: scope.sel.focus })
  repositionOverlay(scope)
}

/** The menu's Copy, and Cmd+C on a hardware keyboard: hand the selection to the host, or end an empty one. */
export function copyTerminalSelection(scope: TerminalDocumentScope) {
  if (!scope.term) {
    return
  }
  // Copy can arrive between a row overwrite and the next observer frame.
  if (selectionColumnsChanged(scope)) {
    applyXtermSelection(scope)
    repositionOverlay(scope)
  }
  let text = scope.term.getSelection ? scope.term.getSelection() : ''
  const selectAllEnds = selectAllEndsByScope.get(scope)
  if (
    selectAllEnds &&
    scope.sel?.anchor === selectAllEnds.anchor &&
    scope.sel.focus === selectAllEnds.focus
  ) {
    // xterm adds a line break for every empty row below the output.
    let end = text.length
    while (text[end - 1] === '\n') {
      end -= text[end - 2] === '\r' ? 2 : 1
    }
    text = text.slice(0, end)
  }
  if (text && text.length > 0) {
    notify(scope, { type: 'selection', text })
  } else {
    cancelSelect(scope)
  }
}

export function startSelectionMenuButtons(scope: TerminalDocumentScope) {
  scope.btnCopy!.addEventListener('click', function (e) {
    e.preventDefault()
    e.stopPropagation()
    copyTerminalSelection(scope)
  })
  scope.btnSelAll!.addEventListener('click', function (e) {
    e.preventDefault()
    e.stopPropagation()
    if (!scope.term) {
      return
    }
    try {
      selectAllTerminal(scope)
    } catch {}
  })
}
