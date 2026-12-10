import type { CustomKey } from '../key-input/terminal-custom-keys'
import type { TerminalLiveAccessoryLocalEdit } from './terminal-live-text-commit'

/**
 * Encodings a key takes in place of `bytes` when the pane calls for xterm's native form: a
 * negotiated kitty keyboard, a Windows host's ConPTY, or a non-agent full-screen program. Only the
 * send path knows the pane, so the key carries every form and the send path picks.
 */
export type TerminalKeyEncodingVariants = {
  readonly kitty?: string
  readonly windowsHost?: string
  readonly altScreen?: string
}

export type TerminalLiveAccessoryInput = {
  readonly bytes: string
  readonly localEdit?: TerminalLiveAccessoryLocalEdit
  /** See TerminalInputEnqueueOptions. */
  readonly requireInteractivePrompt?: string
  /** Literal text shortcuts bypass mode-dependent key re-encoding and modified-Enter line-end detection. */
  readonly verbatim?: boolean
  readonly variants?: TerminalKeyEncodingVariants
  /**
   * The key leaves the field's text behind: what the terminal already echoed stays there, and the
   * field starts empty so its next edit cannot diff against a line the key changed.
   */
  readonly endsFieldSession?: boolean
}

type TerminalLiveAccessoryKey = {
  readonly bytes: string
  readonly id: string
}

export function createTerminalLiveAccessoryInput(
  key: TerminalLiveAccessoryKey
): TerminalLiveAccessoryInput {
  if (key.id === 'backspace' || key.id === 'delete') {
    return { bytes: key.bytes, localEdit: key.id }
  }

  return { bytes: key.bytes }
}

export function createTerminalLiveCustomKeyInput(
  key: Pick<CustomKey, 'bytes' | 'kind'>
): TerminalLiveAccessoryInput {
  return key.kind === 'text' ? { bytes: key.bytes, verbatim: true } : { bytes: key.bytes }
}
