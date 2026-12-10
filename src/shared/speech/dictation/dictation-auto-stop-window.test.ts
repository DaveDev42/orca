import { describe, expect, it } from 'vitest'
import {
  DEFAULT_AUTO_STOP_SILENCE_MS,
  autoStopSilenceMs,
  desktopAutoStopSilenceMs,
  desktopAutoStopSwitches
} from './dictation-auto-stop-window'

describe('auto-stop window and switches', () => {
  it('reads each device its own window, held to the range', () => {
    expect(desktopAutoStopSilenceMs(undefined)).toBe(DEFAULT_AUTO_STOP_SILENCE_MS)
    expect(desktopAutoStopSilenceMs({ desktopAutoStopSilenceMs: 1240 })).toBe(1200)
    expect(desktopAutoStopSilenceMs({ desktopAutoStopSilenceMs: 50 })).toBe(600)
    expect(desktopAutoStopSilenceMs({ desktopAutoStopSilenceMs: 9000 })).toBe(3000)
    expect(autoStopSilenceMs({ mobileAutoStopSilenceMs: 800 })).toBe(800)
  })

  it('uses the phone defaults: stop on, send off, terminal Enter off', () => {
    expect(desktopAutoStopSwitches(undefined)).toEqual({
      autoStop: true,
      autoSend: false,
      terminalEnter: false
    })
    expect(desktopAutoStopSwitches({ desktopAutoSend: true })).toEqual({
      autoStop: true,
      autoSend: true,
      terminalEnter: false
    })
    expect(
      desktopAutoStopSwitches({ desktopAutoStop: false, desktopTerminalAutoEnter: true })
    ).toEqual({ autoStop: false, autoSend: false, terminalEnter: true })
  })
})
