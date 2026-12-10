import AsyncStorage from '@react-native-async-storage/async-storage'
import { persistMirrored, subscribeMirroredKey } from '../storage/mirrored-storage-keys'

// Fork: iOS 16+ hands apps only "iPhone" without a special entitlement, so the owner names the
// phone here. Paired computers show it next to the app name; empty uses the system's name.
const DEVICE_NAME_KEY = 'orca:deviceName'
export const MOBILE_DEVICE_NAME_MAX_CHARS = 80

// Undefined until storage has been read once.
let cachedName: string | null | undefined

/** Trimmed and cut to the identity contract's limit; null for nothing. */
export function normalizeMobileDeviceName(raw: unknown): string | null {
  if (typeof raw !== 'string') {
    return null
  }
  const name = raw.trim().slice(0, MOBILE_DEVICE_NAME_MAX_CHARS).trim()
  return name.length > 0 ? name : null
}

/** The name as last read or saved; null before the first read or when unset. */
export function cachedMobileDeviceName(): string | null {
  return cachedName ?? null
}

export async function loadMobileDeviceName(): Promise<string | null> {
  if (cachedName !== undefined) {
    return cachedName
  }
  try {
    const stored = normalizeMobileDeviceName(await AsyncStorage.getItem(DEVICE_NAME_KEY))
    // A save that landed while reading wins.
    cachedName ??= stored
  } catch {
    return null
  }
  return cachedName
}

export async function saveMobileDeviceName(raw: string): Promise<string | null> {
  const name = normalizeMobileDeviceName(raw)
  cachedName = name
  await persistMirrored(DEVICE_NAME_KEY, name)
  return name
}

/** Fires after a saved change, so a connected host can be told the new name. */
export function subscribeMobileDeviceName(listener: (name: string | null) => void): () => void {
  return subscribeMirroredKey(DEVICE_NAME_KEY, (value) => {
    const name = normalizeMobileDeviceName(value)
    cachedName = name
    listener(name)
  })
}
