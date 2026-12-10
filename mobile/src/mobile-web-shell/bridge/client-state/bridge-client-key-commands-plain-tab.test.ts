import { describe, expect, it } from 'vitest'
import {
  BRIDGE_KEY_COMMANDS_GRANT,
  BRIDGE_KEY_COMMANDS_PLAIN_TAB_GRANT,
  BridgeKeyCommandSchema,
  type BridgeKeyCommands
} from '../native-capabilities/bridge-key-commands'
import { createBridgeClientNotifications } from './bridge-client-notifications'

// iPadOS's focus system keeps Tab from the page (12-24 iPad trace: no Tab keydown at all), so the
// terminal claims Tab as a shell chord. Only a shell granting plain Tab may receive it.
const claim: BridgeKeyCommands = [
  { id: 'terminal.tab', input: 'tab', modifiers: [], title: 'Tab' },
  { id: 'terminal.backTab', input: 'tab', modifiers: ['shift'], title: 'Shift-Tab' }
]

function sentClaims(grants: readonly string[]): unknown[] {
  const frames: unknown[] = []
  const notifications = createBridgeClientNotifications({
    send: (frame) => {
      frames.push(frame)
      return true
    },
    requireSession: () => {},
    isClosed: () => false,
    hasGrant: (name) => grants.includes(name)
  })
  notifications.notifyKeyCommandsClaim(claim)
  return frames.map((frame) =>
    typeof frame === 'object' && frame !== null && 'commands' in frame ? frame.commands : undefined
  )
}

describe('plain Tab as a shell chord', () => {
  it('passes the schema for Tab only; other keys still need a modifier', () => {
    expect(BridgeKeyCommandSchema.safeParse(claim[0]).success).toBe(true)
    expect(
      BridgeKeyCommandSchema.safeParse({ id: 'x', input: 'a', modifiers: [], title: 'A' }).success
    ).toBe(false)
    expect(
      BridgeKeyCommandSchema.safeParse({ id: 'x', input: 'escape', modifiers: [], title: 'Esc' })
        .success
    ).toBe(false)
  })

  it('reaches a shell that grants plain Tab', () => {
    expect(sentClaims([BRIDGE_KEY_COMMANDS_GRANT, BRIDGE_KEY_COMMANDS_PLAIN_TAB_GRANT])).toEqual([
      claim
    ])
  })

  it('keeps plain Tab from an older shell, which would refuse the whole claim', () => {
    expect(sentClaims([BRIDGE_KEY_COMMANDS_GRANT])).toEqual([[claim[1]]])
  })
})
