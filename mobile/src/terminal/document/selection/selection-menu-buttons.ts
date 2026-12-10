import type { TerminalDocumentScope } from '../document-scope'
import { notify } from '../host-bridge/host-notify'
import { cancelSelect } from './selection-mode'
import { repositionOverlay } from './selection-overlay'
import { applyXtermSelection, selectionColumnsChanged } from './selection-range'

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
  const text = scope.term.getSelection ? scope.term.getSelection() : ''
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
      scope.term.selectAll()
      const b = scope.term.buffer.active
      scope.sel = {
        anchor: { col: 0, row: 0 },
        focus: { col: scope.term.cols - 1, row: b.length - 1 },
        activeHandle: null
      }
      repositionOverlay(scope)
    } catch {}
  })
}
