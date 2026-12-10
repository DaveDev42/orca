import { describe, expect, it } from 'vitest'
import { DEFAULT_ON_DEVICE_SPEECH_SWITCHES, readStoredSwitch } from './on-device-speech-switches'

describe('on-device speech switches', () => {
  it('defaults timing switches on and native hints off', () => {
    expect(DEFAULT_ON_DEVICE_SPEECH_SWITCHES).toEqual({
      prewarm: true,
      push: true,
      fastFinish: true,
      hints: false
    })
  })

  it('reads only on and off, keeping the default for anything else', () => {
    expect(readStoredSwitch('on', false)).toBe(true)
    expect(readStoredSwitch('off', true)).toBe(false)
    expect(readStoredSwitch(null, true)).toBe(true)
    expect(readStoredSwitch('yes', false)).toBe(false)
  })
})
