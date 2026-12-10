import {
  isLoopbackHttpUrl,
  normalizeLocalhostHostname
} from '../../../../src/shared/workspace/ports/localhost-worktree-labels'

// Name suffixes that only the host's network can resolve: mDNS, split-horizon and home-router zones, tailnet names.
const HOST_ONLY_SUFFIXES = [
  '.localhost',
  '.local',
  '.localdomain',
  '.internal',
  '.lan',
  '.home.arpa',
  '.ts.net'
]

function ipv4Octets(hostname: string): number[] | null {
  const parts = hostname.split('.')
  if (parts.length !== 4) {
    return null
  }
  const octets = parts.map((part) => (/^\d{1,3}$/.test(part) ? Number(part) : Number.NaN))
  return octets.every((octet) => octet <= 255) ? octets : null
}

function isHostOnlyIpv4(octets: readonly number[]): boolean {
  // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: the value was narrowed by the surrounding guard; the cast only widens it to a record for key reads.
  const [a, b] = octets as [number, number, number, number]
  return (
    a === 0 || // 0.0.0.0/8, "this network"
    a === 10 ||
    a === 127 ||
    (a === 100 && b >= 64 && b <= 127) || // CGNAT, including Tailscale's 100.64/10
    (a === 169 && b === 254) ||
    (a === 172 && b >= 16 && b <= 31) ||
    (a === 192 && b === 168)
  )
}

function isHostOnlyIpv6(hostname: string): boolean {
  if (hostname === '::' || hostname === '::1') {
    return true
  }
  // An IPv4-mapped address: URL parsers print it as hex (::ffff:7f00:1) or keep it dotted.
  const dotted = /^::ffff:(\d+\.\d+\.\d+\.\d+)$/.exec(hostname)
  if (dotted) {
    const octets = ipv4Octets(dotted[1]!)
    return octets !== null && isHostOnlyIpv4(octets)
  }
  const hex = /^::ffff:([0-9a-f]{1,4}):([0-9a-f]{1,4})$/.exec(hostname)
  if (hex) {
    const high = Number.parseInt(hex[1]!, 16)
    const low = Number.parseInt(hex[2]!, 16)
    return isHostOnlyIpv4([high >> 8, high & 0xff, low >> 8, low & 0xff])
  }
  const firstGroup = /^([0-9a-f]{1,4}):/.exec(hostname)
  if (!firstGroup) {
    return false
  }
  const first = Number.parseInt(firstGroup[1]!, 16)
  // fe80::/10 link-local and fc00::/7 unique-local.
  return (first & 0xffc0) === 0xfe80 || (first & 0xfe00) === 0xfc00
}

/**
 * True for an http(s) URL whose address names a machine the phone cannot be expected to reach by
 * the same name: loopback, private and link-local ranges, CGNAT/tailnet, and local-only names.
 * Rule-based on purpose: nothing is resolved, so a public name that happens to point at a private
 * address still counts as public.
 */
export function isHostOnlyUrl(rawUrl: string): boolean {
  if (isLoopbackHttpUrl(rawUrl)) {
    return true
  }
  let url: URL
  try {
    url = new URL(rawUrl)
  } catch {
    return false
  }
  if (url.protocol !== 'http:' && url.protocol !== 'https:') {
    return false
  }
  const hostname = normalizeLocalhostHostname(url.hostname).replace(/\.$/, '')
  if (hostname === '') {
    return false
  }
  if (hostname === 'localhost') {
    return true
  }
  if (hostname.includes(':')) {
    return isHostOnlyIpv6(hostname)
  }
  const octets = ipv4Octets(hostname)
  if (octets) {
    return isHostOnlyIpv4(octets)
  }
  if (HOST_ONLY_SUFFIXES.some((suffix) => hostname.endsWith(suffix))) {
    return true
  }
  // A one-label name ("devbox", "nas") only resolves through a search domain on the host's network.
  return !hostname.includes('.')
}

/** The links that get a chooser; mailto:, tel: and app schemes keep going straight to the system. */
export function isWebLinkUrl(rawUrl: string): boolean {
  return /^https?:\/\//i.test(rawUrl)
}
