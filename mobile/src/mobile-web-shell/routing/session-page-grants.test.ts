import { expect, it } from 'vitest'
import { MOBILE_WEB_PAGE_ROUTES } from '../../../../config/scripts/build/mobile-web-app/mobile-web-page-routes.mjs'
import { MOBILE_WEB_BUNDLE_MAX_ROUTE_GRANTS } from '../../../../src/shared/mobile-web-bundle/manifest-contract'
import { grantsForRoute } from './page-route-policy'

// The declared routes, not hand-written ones: plain Tab once shipped with no route that granted it.
it('grants the shipped session page key commands with plain Tab', () => {
  expect(grantsForRoute(MOBILE_WEB_PAGE_ROUTES, '/h/host/session/worktree')).toEqual(
    expect.arrayContaining(['keyCommands', 'keyCommandsPlainTab'])
  )
  expect(grantsForRoute(MOBILE_WEB_PAGE_ROUTES, '/h/host/accounts')).not.toContain(
    'keyCommandsPlainTab'
  )
})

it('keeps every page inside the grant count a phone accepts', () => {
  for (const { grants, optionalGrants } of MOBILE_WEB_PAGE_ROUTES) {
    expect(grants.length).toBeLessThanOrEqual(MOBILE_WEB_BUNDLE_MAX_ROUTE_GRANTS)
    expect(optionalGrants.length).toBeLessThanOrEqual(MOBILE_WEB_BUNDLE_MAX_ROUTE_GRANTS)
  }
})
