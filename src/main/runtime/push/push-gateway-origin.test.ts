import { describe, expect, it } from 'vitest'
import { resolvePushGatewayOrigin, resolvePushGatewayRouting } from './push-gateway-origin'

const OFFICIAL = 'https://push.onorca.dev'
const OURS = 'https://push.example.ts.net:8444'

describe('resolvePushGatewayRouting', () => {
  it('defaults to the official gateway', () => {
    expect(resolvePushGatewayRouting({}, true)).toEqual({
      officialOrigin: OFFICIAL,
      selfHosted: null
    })
  })

  it('keeps the original override-everything behavior without app ids', () => {
    const routing = resolvePushGatewayRouting({ ORCA_PUSH_GATEWAY_URL: OURS }, true)
    expect(routing).toEqual({ officialOrigin: OURS, selfHosted: null })
  })

  it('adds a second gateway when app ids are listed', () => {
    const routing = resolvePushGatewayRouting(
      { ORCA_PUSH_GATEWAY_URL: OURS, ORCA_PUSH_GATEWAY_APP_IDS: 'com.a.b, com.c.d' },
      true
    )
    expect(routing.officialOrigin).toBe(OFFICIAL)
    expect(routing.selfHosted?.origin).toBe(OURS)
    expect([...(routing.selfHosted?.appIds ?? [])]).toEqual(['com.a.b', 'com.c.d'])
  })

  it('ignores app ids without a usable URL', () => {
    expect(
      resolvePushGatewayRouting({ ORCA_PUSH_GATEWAY_APP_IDS: 'com.a.b' }, true).selfHosted
    ).toBe(null)
    expect(
      resolvePushGatewayRouting(
        { ORCA_PUSH_GATEWAY_URL: 'http://insecure.example', ORCA_PUSH_GATEWAY_APP_IDS: 'com.a.b' },
        true
      )
    ).toEqual({ officialOrigin: OFFICIAL, selfHosted: null })
  })

  it('reports the official origin for host sign-in when routing is additive', () => {
    expect(
      resolvePushGatewayOrigin(
        { ORCA_PUSH_GATEWAY_URL: OURS, ORCA_PUSH_GATEWAY_APP_IDS: 'com.a.b' },
        true
      )
    ).toBe(OFFICIAL)
  })
})
