import { mkdtempSync, rmSync } from 'node:fs'
import { createServer } from 'node:net'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { expect, it } from 'vitest'
import { sendRequest } from './transport'

it.skipIf(process.platform === 'win32')(
  'an aborted local request leaves at once and closes its connection',
  async () => {
    const directory = mkdtempSync(join(tmpdir(), 'orca-abort-'))
    const endpoint = join(directory, 's')
    const controller = new AbortController()
    const closed = Promise.withResolvers<void>()
    const server = createServer((socket) => {
      socket.once('data', () => controller.abort())
      socket.once('close', () => closed.resolve())
    })
    await new Promise<void>((resolve) => server.listen(endpoint, resolve))
    try {
      const metadata = {
        runtimeId: 'r',
        pid: process.pid,
        transports: [{ kind: 'unix' as const, endpoint }],
        authToken: 't',
        startedAt: 1
      }
      await expect(
        sendRequest(metadata, 'agent.changes', {}, 60_000, undefined, undefined, {
          signal: controller.signal
        })
      ).rejects.toMatchObject({ code: 'runtime_unavailable' })
      await closed.promise
    } finally {
      server.close()
      rmSync(directory, { recursive: true, force: true })
    }
  }
)
