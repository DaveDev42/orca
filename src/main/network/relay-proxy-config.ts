const RELAY_PROXY_ENV = 'ORCA_RELAY_PROXY'

/**
 * The fork-only relay proxy (e.g. socks5h://127.0.0.1:1080) for Orca account and relay calls, or
 * undefined when unset or blank. Read here only, never exported as a proxy variable, so child
 * processes (agents, CLIs) never inherit a proxy URL they cannot speak.
 */
export function relayProxyUrl(env: NodeJS.ProcessEnv = process.env): string | undefined {
  return env[RELAY_PROXY_ENV]?.trim() || undefined
}
