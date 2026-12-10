import { beforeEach, describe, expect, it, vi } from 'vitest'
import { EventEmitter } from 'node:events'
import { rmSync } from 'node:fs'
import type net from 'node:net'

const { spawnMock, connectMock } = vi.hoisted(() => ({
  spawnMock: vi.fn(),
  connectMock: vi.fn()
}))

vi.mock('node:child_process', () => ({ spawn: spawnMock }))
vi.mock('./macos-native-provider-socket', () => ({
  connectMacOSProviderSocket: connectMock
}))

import { startMacOSNativeProviderSocket } from './macos-native-provider-transport'

describe('startMacOSNativeProviderSocket', () => {
  beforeEach(() => {
    spawnMock.mockReset()
    connectMock.mockReset()
    spawnMock.mockImplementation(() => Object.assign(new EventEmitter(), { unref: vi.fn() }))
    // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: test fixture typed for the call under test.
    connectMock.mockResolvedValue({} as net.Socket)
  })

  it.each(['0', '1', undefined])(
    'always asks the helper to be its own TCC responsible process (dev build env %s)',
    async (devBuild) => {
      const previous = process.env.ORCA_COMPUTER_SIDECAR_DEV_BUILD
      if (devBuild === undefined) {
        delete process.env.ORCA_COMPUTER_SIDECAR_DEV_BUILD
      } else {
        process.env.ORCA_COMPUTER_SIDECAR_DEV_BUILD = devBuild
      }
      try {
        const started = await startMacOSNativeProviderSocket({
          helperExecutablePath: '/helper',
          isCurrent: () => true,
          // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: test stub only implements the members the unit under test touches.
          providerProcess: { adopt: vi.fn() } as never
        })
        const [command, args, options] = spawnMock.mock.calls[0]
        expect(command).toBe('/helper')
        expect(args.slice(0, 1)).toEqual(['--agent'])
        expect(args).toContain('--token-file')
        expect(args).toContain('--self-responsible')
        expect(options).toMatchObject({ detached: true, stdio: 'ignore' })
        rmSync(started.socketDirectory, { recursive: true, force: true })
      } finally {
        if (previous === undefined) {
          delete process.env.ORCA_COMPUTER_SIDECAR_DEV_BUILD
        } else {
          process.env.ORCA_COMPUTER_SIDECAR_DEV_BUILD = previous
        }
      }
    }
  )
})
