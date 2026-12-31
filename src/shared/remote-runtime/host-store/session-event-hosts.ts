import { readFile } from 'node:fs/promises'
import { join } from 'node:path'
import * as z from 'zod'
import { lazyZodSchema } from '../../schema/lazy-zod-schema'
import {
  getPreferredPairingOffer,
  type KnownRuntimeEnvironment
} from '../host-catalog/runtime-environments'

/** Each saved server a person lets this computer take session events from, by its ID, with the key
 *  that server proved then: pairing the entry with another computer turns it off. */
export type SessionEventHosts = Readonly<Record<string, string>>

const SavedHosts = lazyZodSchema(() =>
  z.object({ version: z.literal(1), servers: z.record(z.string(), z.string()) })
)

export function sessionEventHostsFile(userDataPath: string): string {
  return join(userDataPath, 'orca-session-event-servers.json')
}

/** Every server is off when the file is missing or unreadable. */
export async function readSessionEventHosts(userDataPath: string): Promise<SessionEventHosts> {
  try {
    const saved: unknown = JSON.parse(await readFile(sessionEventHostsFile(userDataPath), 'utf8'))
    return SavedHosts.safeParse(saved).data?.servers ?? {}
  } catch {
    return {}
  }
}

export function sendsSessionEvents(
  hosts: SessionEventHosts,
  environment: KnownRuntimeEnvironment
): boolean {
  return (
    Object.hasOwn(hosts, environment.id) &&
    hosts[environment.id] === sessionEventHostKey(environment)
  )
}

export function sessionEventHostKey(environment: KnownRuntimeEnvironment): string {
  return getPreferredPairingOffer(environment).publicKeyB64
}
