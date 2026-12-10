import { useEffect } from 'react'

/**
 * Moves the keyboard's height and whether a hardware keyboard is connected to the mounted host, on
 * the insets' lane. Keyed on the publishers too, so a rebuilt host hears the readings it missed.
 */
export function usePublishedKeyboardReadings(
  publishers: {
    readonly publishKeyboardInset: (height: number) => void
    readonly publishHardwareKeyboard: (attached: boolean | null) => void
  },
  keyboardInset: number,
  hardwareKeyboard: boolean | null
): void {
  const { publishKeyboardInset, publishHardwareKeyboard } = publishers
  useEffect(() => {
    publishKeyboardInset(keyboardInset)
  }, [publishKeyboardInset, keyboardInset])
  useEffect(() => {
    publishHardwareKeyboard(hardwareKeyboard)
  }, [publishHardwareKeyboard, hardwareKeyboard])
}
