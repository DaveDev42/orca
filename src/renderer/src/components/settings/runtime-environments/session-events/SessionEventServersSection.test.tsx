// @vitest-environment happy-dom
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, expect, it, vi } from 'vitest'
import type { SessionEventServer } from '#shared/remote-runtime/host-store/session-event-server'
import { SessionEventServersSection } from './SessionEventServersSection'

afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
})

function bridge(sessionEvents: unknown): void {
  vi.stubGlobal('api', { runtimeEnvironments: { sessionEvents } })
}

it('shows every saved server off by default, and saves the one a person turns on', async () => {
  const servers = [
    { environmentId: 'e1', name: 'Build server', on: false },
    { environmentId: 'wsl:ubuntu', name: 'Ubuntu (WSL)', on: false }
  ]
  const set = vi.fn(async ({ environmentId, on }: { environmentId: string; on: boolean }) =>
    servers.map((server): SessionEventServer =>
      server.environmentId === environmentId ? { ...server, on } : server
    )
  )
  bridge({ list: async () => servers, set })
  render(<SessionEventServersSection serversKey="e1" />)
  const build = await screen.findByRole('switch', { name: /Build server/ })
  const states = (): (string | null)[] =>
    screen.getAllByRole('switch').map((entry) => entry.getAttribute('aria-checked'))
  expect(states()).toEqual(['false', 'false'])
  fireEvent.click(build)
  await waitFor(() => expect(states()).toEqual(['true', 'false']))
  expect(set).toHaveBeenCalledExactlyOnceWith({ environmentId: 'e1', on: true })
})

it('shows nothing where the setting cannot be changed', () => {
  bridge(undefined)
  const { container } = render(<SessionEventServersSection serversKey="" />)
  expect(container.childElementCount).toBe(0)
})
