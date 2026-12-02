import { useState } from 'react'
import { prewarmMobileDictation } from '../../../../dictation/mobile-dictation-prewarm'

// Focus state of the composer plus the dictation hooks on it: a focused composer asks for the recognizer status
// (audio stays off until a dictation starts).
export function useDictationFocus(): { focused: boolean; onFocus: () => void; onBlur: () => void } {
  const [focused, setFocused] = useState(false)
  return {
    focused,
    onFocus: () => {
      setFocused(true)
      prewarmMobileDictation()
    },
    onBlur: () => setFocused(false)
  }
}
