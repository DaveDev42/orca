// @vitest-environment happy-dom
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { MobileRelayStatusDetail } from '../../../../shared/remote-runtime/relay/mobile-relay-status'
import { useAppStore } from '@/store/index'
import { RelaySignInWaitNotice } from './relay-sign-in-wait-notice'

vi.mock('@/i18n/use-translate', () => ({
  useTranslate: () => (_key: string, fallback: string) => fallback
}))

describe('RelaySignInWaitNotice', () => {
  const originalApi = window.api
  let current: MobileRelayStatusDetail
  let emit: (detail: MobileRelayStatusDetail) => void
  const connect = vi.fn(async () => null)

  beforeEach(() => {
    current = { status: 'offline', waitsForSignIn: true }
    emit = () => {}
    connect.mockClear()
    useAppStore.setState({ orcaProfileSignInProgress: null, connectCurrentOrcaProfile: connect })
    // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: test stub only supplies the relay status fields the notice reads.
    window.api = {
      ...originalApi,
      mobile: {
        ...originalApi?.mobile,
        getRelayStatus: async () => current,
        onRelayStatusChanged: (callback: (detail: MobileRelayStatusDetail) => void) => {
          emit = callback
          return () => {}
        }
      }
    } as typeof window.api
  })

  afterEach(() => {
    cleanup()
    window.api = originalApi
  })

  it('says phones cannot reach this computer and offers the account sign-in', async () => {
    render(<RelaySignInWaitNotice />)
    const notice = await screen.findByTestId('relay-sign-in-wait-notice')
    expect(notice.textContent).toContain('Phones can’t reach this computer over Relay.')
    fireEvent.click(screen.getByRole('button', { name: 'Sign in again' }))
    expect(connect).toHaveBeenCalledTimes(1)
  })

  it('stays hidden while the relay does not wait for a sign-in', async () => {
    current = { status: 'offline' }
    render(<RelaySignInWaitNotice />)
    await act(async () => {})
    expect(screen.queryByTestId('relay-sign-in-wait-notice')).toBeNull()
  })

  it('stays dismissed until the relay recovers, then shows on the next sign-out', async () => {
    render(<RelaySignInWaitNotice />)
    fireEvent.click(await screen.findByRole('button', { name: 'Dismiss' }))
    expect(screen.queryByTestId('relay-sign-in-wait-notice')).toBeNull()

    cleanup()
    render(<RelaySignInWaitNotice />)
    await act(async () => {})
    expect(screen.queryByTestId('relay-sign-in-wait-notice')).toBeNull()

    act(() => emit({ status: 'registered' }))
    act(() => emit({ status: 'offline', waitsForSignIn: true }))
    expect(screen.getByTestId('relay-sign-in-wait-notice')).toBeTruthy()
  })
})
