import { describe, expect, it } from 'vitest'
import {
  AUDIO_TUNING_ROWS,
  audioTuningRowDisabled,
  audioTuningValues,
  microphoneModeNeedsHint
} from './voice-audio-tuning-model'

describe('voice audio tuning model', () => {
  it('defaults are build 1035: voice processing off on hands-free, on elsewhere, everything else off', () => {
    expect(audioTuningValues(null)).toEqual({
      vpOnHandsFree: false,
      vpBeforeActivation: false,
      vpOnOtherInputs: true,
      phoneMicWithHandsFree: false,
      zeroInputFallback: false
    })
  })

  it('lists the five native switches once each', () => {
    expect(AUDIO_TUNING_ROWS.map((row) => row.name).sort()).toEqual([
      'phoneMicWithHandsFree',
      'vpBeforeActivation',
      'vpOnHandsFree',
      'vpOnOtherInputs',
      'zeroInputFallback'
    ])
  })

  it('saved values win and missing ones keep their default', () => {
    const values = audioTuningValues({ vpOnHandsFree: true, vpOnOtherInputs: false })
    expect(values.vpOnHandsFree).toBe(true)
    expect(values.vpOnOtherInputs).toBe(false)
    expect(values.zeroInputFallback).toBe(false)
  })

  it('the activation order only changes while voice processing on hands-free is on', () => {
    const order = AUDIO_TUNING_ROWS.find((row) => row.name === 'vpBeforeActivation')!
    expect(audioTuningRowDisabled(order, audioTuningValues(null))).toBe(true)
    expect(audioTuningRowDisabled(order, audioTuningValues({ vpOnHandsFree: true }))).toBe(false)
    const other = AUDIO_TUNING_ROWS.find((row) => row.name === 'vpOnOtherInputs')!
    expect(audioTuningRowDisabled(other, audioTuningValues(null))).toBe(false)
  })

  it('hints at the mic mode only when it is known and not Voice Isolation', () => {
    expect(microphoneModeNeedsHint(null)).toBe(false)
    expect(microphoneModeNeedsHint({ preferred: 'voiceIsolation' })).toBe(false)
    expect(microphoneModeNeedsHint({ preferred: 'standard' })).toBe(true)
  })
})
