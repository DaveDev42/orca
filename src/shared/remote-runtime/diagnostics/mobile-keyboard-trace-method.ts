// The method name alone, with no schema import: the phone page imports it, and a zod value import in the
// page's graph pulls every zod locale table into the web bundle (the page build refuses that).
export const APPEND_MOBILE_KEYBOARD_TRACE_METHOD = 'diagnostics.appendMobileKeyboardTrace' as const
