import {
  AppendMobileAudioTraceParamsSchema,
  type AppendMobileAudioTraceParams,
  type AppendMobileAudioTraceResult
} from './mobile-audio-trace-contract'

// A phone page's hardware-keyboard trace (key classes, named control sequences, lengths, mode and
// layout readings; never typed text), so an iPad keyboard session leaves a readable file on the host.
// Same line shape as the audio trace; hosts from before the method refuse it and the page stops sending.
export const APPEND_MOBILE_KEYBOARD_TRACE_METHOD = 'diagnostics.appendMobileKeyboardTrace' as const

export const AppendMobileKeyboardTraceParamsSchema = AppendMobileAudioTraceParamsSchema
export type AppendMobileKeyboardTraceParams = AppendMobileAudioTraceParams
export type AppendMobileKeyboardTraceResult = AppendMobileAudioTraceResult
