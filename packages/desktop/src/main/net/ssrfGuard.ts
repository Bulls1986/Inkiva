import dns from 'node:dns/promises'
import http from 'node:http'
import https from 'node:https'
import net from 'node:net'

export type SsrfGuardErrorCode =
  | 'INVALID_URL'
  | 'PROTOCOL_BLOCKED'
  | 'SSRF_BLOCKED'
  | 'DNS_FAILED'
  | 'REDIRECT_LIMIT'
  | 'TIMEOUT'
  | 'SIZE_EXCEEDED'
  | 'NETWORK_ERROR'

export class SsrfGuardError extends Error {
  readonly code: SsrfGuardErrorCode

  constructor(code: SsrfGuardErrorCode, message: string) {
    super(message)
    this.name = 'SsrfGuardError'
    this.code = code
  }
}

export interface DnsAddressRecord {
  address: string
  family: 4 | 6
}

export type DnsLookupFn = (hostname: string) => Promise<DnsAddressRecord[]>

export interface ValidatePublicUrlOptions {
  lookup?: DnsLookupFn
}

export interface ValidatedPublicUrl {
  parsedUrl: URL
  resolvedAddress: string
  family: 4 | 6
}

export interface SafeFetchOptions extends ValidatePublicUrlOptions {
  timeoutMs?: number
  maxBytes?: number
  maxRedirects?: number
  headers?: Record<string, string>
  /** Test-only override to direct the validated socket to a local mock server. */
  connectAddressOverride?: string
}

export interface SafeFetchResponse {
  status: number
  finalUrl: string
  contentType: string
  buffer: Buffer
}

const DEFAULT_TIMEOUT_MS = 15_000
const DEFAULT_MAX_BYTES = 15 * 1024 * 1024
const DEFAULT_MAX_REDIRECTS = 5

const stripIpv6BracketsAndZone = (raw: string): string => {
  let value = raw.trim()
  if (value.startsWith('[') && value.endsWith(']')) {
    value = value.slice(1, -1)
  }
  const zoneIdx = value.indexOf('%')
  if (zoneIdx !== -1) {
    value = value.slice(0, zoneIdx)
  }
  return value.toLowerCase()
}

const parseIpv4Parts = (ip: string): [number, number, number, number] | null => {
  if (net.isIPv4(ip)) {
    const parts = ip.split('.').map((n) => Number.parseInt(n, 10))
    if (parts.length === 4 && parts.every((n) => n >= 0 && n <= 255)) {
      return [parts[0], parts[1], parts[2], parts[3]]
    }
  }
  return null
}

const isPrivateIpv4Parts = ([a, b, c]: [number, number, number, number]): boolean => {
  if (a === 0) return true // 0.0.0.0/8 ("this" network)
  if (a === 10) return true // 10.0.0.0/8 (RFC 1918)
  if (a === 100 && b >= 64 && b <= 127) return true // 100.64.0.0/10 (CGNAT)
  if (a === 127) return true // 127.0.0.0/8 (loopback)
  if (a === 169 && b === 254) return true // 169.254.0.0/16 (link-local / cloud metadata)
  if (a === 172 && b >= 16 && b <= 31) return true // 172.16.0.0/12 (RFC 1918)
  if (a === 192 && b === 0 && c === 0) return true // 192.0.0.0/24 (IETF protocol)
  if (a === 192 && b === 0 && c === 2) return true // 192.0.2.0/24 (TEST-NET-1)
  if (a === 192 && b === 168) return true // 192.168.0.0/16 (RFC 1918)
  if (a === 198 && (b === 18 || b === 19)) return true // 198.18.0.0/15 (benchmarking)
  if (a === 198 && b === 51 && c === 100) return true // 198.51.100.0/24 (TEST-NET-2)
  if (a === 203 && b === 0 && c === 113) return true // 203.0.113.0/24 (TEST-NET-3)
  if (a >= 224) return true // 224.0.0.0/4 multicast + 240.0.0.0/4 reserved/broadcast
  return false
}

const expandIpv6Hextets = (ip: string): number[] | null => {
  // Handle dotted-quad tail like `::ffff:127.0.0.1`
  const lastColon = ip.lastIndexOf(':')
  let normalized = ip
  if (lastColon !== -1 && ip.slice(lastColon + 1).includes('.')) {
    const v4 = parseIpv4Parts(ip.slice(lastColon + 1))
    if (!v4) return null
    const hi = ((v4[0] << 8) | v4[1]).toString(16)
    const lo = ((v4[2] << 8) | v4[3]).toString(16)
    normalized = `${ip.slice(0, lastColon)}:${hi}:${lo}`
  }

  const sides = normalized.split('::')
  if (sides.length > 2) return null

  const parseSide = (part: string): number[] | null => {
    if (!part) return []
    const tokens = part.split(':')
    const out: number[] = []
    for (const token of tokens) {
      if (!/^[0-9a-f]{1,4}$/i.test(token)) return null
      out.push(Number.parseInt(token, 16))
    }
    return out
  }

  const left = parseSide(sides[0])
  if (!left) return null
  if (sides.length === 1) {
    return left.length === 8 ? left : null
  }

  const right = parseSide(sides[1])
  if (!right) return null
  const missing = 8 - (left.length + right.length)
  if (missing < 1) return null
  return [...left, ...Array<number>(missing).fill(0), ...right]
}

/**
 * Returns true if the given IPv4 or IPv6 literal belongs to loopback,
 * private, link-local, CGNAT, multicast, or otherwise non-public ranges.
 */
export const isPrivateOrReservedIp = (rawIp: string): boolean => {
  const ip = stripIpv6BracketsAndZone(rawIp)
  const ipVersion = net.isIP(ip)
  if (ipVersion === 0) return true

  if (ipVersion === 4) {
    const parts = parseIpv4Parts(ip)
    return parts ? isPrivateIpv4Parts(parts) : true
  }

  const hextets = expandIpv6Hextets(ip)
  if (!hextets) return true

  const isAllZeroPrefix6 =
    hextets[0] === 0 &&
    hextets[1] === 0 &&
    hextets[2] === 0 &&
    hextets[3] === 0 &&
    hextets[4] === 0

  // Unspecified `::` and loopback `::1`
  if (isAllZeroPrefix6 && hextets[5] === 0 && hextets[6] === 0 && (hextets[7] === 0 || hextets[7] === 1)) {
    return true
  }

  // IPv4-mapped `::ffff:0:0/96` or IPv4-compatible `::0:0/96`
  if (isAllZeroPrefix6 && (hextets[5] === 0xffff || hextets[5] === 0)) {
    const v4Parts: [number, number, number, number] = [
      (hextets[6] >> 8) & 0xff,
      hextets[6] & 0xff,
      (hextets[7] >> 8) & 0xff,
      hextets[7] & 0xff
    ]
    return isPrivateIpv4Parts(v4Parts)
  }

  // NAT64 well-known prefix `64:ff9b::/96` and local-use `64:ff9b:1::/48`
  if (
    hextets[0] === 0x0064 &&
    hextets[1] === 0xff9b &&
    (hextets[2] === 0x0001 ||
      (hextets[2] === 0 && hextets[3] === 0 && hextets[4] === 0 && hextets[5] === 0))
  ) {
    return true
  }

  // 6to4 `2002::/16`
  if (hextets[0] === 0x2002) {
    return true
  }

  // Teredo `2001::/32`
  if (hextets[0] === 0x2001 && hextets[1] === 0x0000) {
    return true
  }

  // Discard `100::/64`
  if (hextets[0] === 0x0100 && hextets[1] === 0 && hextets[2] === 0 && hextets[3] === 0) {
    return true
  }

  // Unique local `fc00::/7`
  if ((hextets[0] & 0xfe00) === 0xfc00) {
    return true
  }

  // Link-local `fe80::/10` and deprecated site-local `fec0::/10`
  if ((hextets[0] & 0xffc0) === 0xfe80 || (hextets[0] & 0xffc0) === 0xfec0) {
    return true
  }

  // Multicast `ff00::/8`
  if ((hextets[0] & 0xff00) === 0xff00) {
    return true
  }

  // Documentation `2001:db8::/32`
  if (hextets[0] === 0x2001 && hextets[1] === 0x0db8) {
    return true
  }

  return false
}

const isBlockedHostname = (hostname: string): boolean => {
  const lower = stripIpv6BracketsAndZone(hostname).replace(/\.+$/, '')
  if (!lower) return true
  if (
    lower === 'localhost' ||
    lower.endsWith('.localhost') ||
    lower.endsWith('.local') ||
    lower.endsWith('.internal')
  ) {
    return true
  }
  return false
}

const defaultDnsLookup: DnsLookupFn = async(hostname) => {
  const records = await dns.lookup(hostname, { all: true, verbatim: true })
  return records.map((r) => ({
    address: r.address,
    family: r.family === 6 ? 6 : 4
  }))
}

/**
 * Validates that `rawUrl` uses http/https and resolves exclusively to public
 * (non-loopback, non-private, non-link-local) IP addresses.
 */
export const validatePublicHttpUrl = async(
  rawUrl: string,
  options?: ValidatePublicUrlOptions
): Promise<ValidatedPublicUrl> => {
  let parsedUrl: URL
  try {
    parsedUrl = new URL(rawUrl)
  } catch {
    throw new SsrfGuardError('INVALID_URL', 'Invalid URL')
  }

  const protocol = parsedUrl.protocol.toLowerCase()
  if (protocol !== 'http:' && protocol !== 'https:') {
    throw new SsrfGuardError('PROTOCOL_BLOCKED', `Unsupported protocol: ${parsedUrl.protocol}`)
  }

  const host = stripIpv6BracketsAndZone(parsedUrl.hostname)
  if (!host || isBlockedHostname(host)) {
    throw new SsrfGuardError('SSRF_BLOCKED', `Blocked target host: ${parsedUrl.hostname}`)
  }

  const literalFamily = net.isIP(host)
  if (literalFamily === 4 || literalFamily === 6) {
    if (isPrivateOrReservedIp(host)) {
      throw new SsrfGuardError('SSRF_BLOCKED', `Blocked private or reserved IP: ${host}`)
    }
    return {
      parsedUrl,
      resolvedAddress: host,
      family: literalFamily
    }
  }

  const lookupFn = options?.lookup ?? defaultDnsLookup
  let records: DnsAddressRecord[]
  try {
    records = await lookupFn(host)
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err)
    throw new SsrfGuardError('DNS_FAILED', `DNS lookup failed for ${host}: ${msg}`)
  }

  if (!Array.isArray(records) || records.length === 0) {
    throw new SsrfGuardError('DNS_FAILED', `DNS lookup returned no addresses for ${host}`)
  }

  for (const record of records) {
    if (isPrivateOrReservedIp(record.address)) {
      throw new SsrfGuardError(
        'SSRF_BLOCKED',
        `Blocked private or reserved resolved IP (${record.address}) for ${host}`
      )
    }
  }

  const preferred = records.find((r) => r.family === 4) ?? records[0]
  return {
    parsedUrl,
    resolvedAddress: preferred.address,
    family: preferred.family
  }
}

const REDIRECT_STATUS_CODES = new Set([301, 302, 303, 307, 308])

export const createPinnedLookup = (
  connectIp: string,
  connectFamily: 4 | 6
): http.ClientRequestArgs['lookup'] => (_hostname, opts, cb) => {
  const callback = typeof opts === 'function' ? opts : cb
  if (!callback) return
  if (typeof opts === 'object' && opts !== null && opts.all) {
    ;(
      callback as unknown as (
        err: NodeJS.ErrnoException | null,
        addresses: Array<{ address: string; family: number }>
      ) => void
    )(null, [{ address: connectIp, family: connectFamily }])
    return
  }
  ;(
    callback as unknown as (
      err: NodeJS.ErrnoException | null,
      address: string,
      family: number
    ) => void
  )(null, connectIp, connectFamily)
}

const requestOncePinned = (
  validated: ValidatedPublicUrl,
  remainingTimeoutMs: number,
  maxBytes: number,
  headers: Record<string, string>,
  connectAddressOverride?: string
): Promise<{
  status: number
  location?: string
  contentType: string
  buffer: Buffer
}> =>
  new Promise((resolve, reject) => {
    const { parsedUrl, resolvedAddress, family } = validated
    const isHttps = parsedUrl.protocol === 'https:'
    const client = isHttps ? https : http

    const connectIp = connectAddressOverride ?? resolvedAddress
    const connectFamily: 4 | 6 = net.isIPv6(connectIp) ? 6 : net.isIPv4(connectIp) ? 4 : family

    let settled = false
    let req: http.ClientRequest | null = null
    let timer: ReturnType<typeof setTimeout> | null = null

    const finishError = (err: SsrfGuardError): void => {
      if (settled) return
      settled = true
      if (timer) clearTimeout(timer)
      req?.destroy()
      reject(err)
    }

    const finishSuccess = (result: {
      status: number
      location?: string
      contentType: string
      buffer: Buffer
    }): void => {
      if (settled) return
      settled = true
      if (timer) clearTimeout(timer)
      resolve(result)
    }

    timer = setTimeout(() => {
      finishError(new SsrfGuardError('TIMEOUT', 'Request timed out'))
    }, Math.max(1, remainingTimeoutMs))

    req = client.request(
      parsedUrl,
      {
        method: 'GET',
        lookup: createPinnedLookup(connectIp, connectFamily),
        ...(isHttps ? { servername: parsedUrl.hostname } : {}),
        headers: {
          'User-Agent': 'Inkiva/0.17',
          Accept: 'image/*,*/*;q=0.8',
          ...headers
        }
      },
      (res) => {
        const status = res.statusCode ?? 0
        if (REDIRECT_STATUS_CODES.has(status) && typeof res.headers.location === 'string') {
          const location = res.headers.location
          res.resume()
          finishSuccess({
            status,
            location,
            contentType: String(res.headers['content-type'] ?? ''),
            buffer: Buffer.alloc(0)
          })
          return
        }

        const contentLengthHeader = res.headers['content-length']
        if (typeof contentLengthHeader === 'string') {
          const declaredLen = Number.parseInt(contentLengthHeader, 10)
          if (Number.isFinite(declaredLen) && declaredLen > maxBytes) {
            res.destroy()
            finishError(
              new SsrfGuardError(
                'SIZE_EXCEEDED',
                `Response Content-Length (${declaredLen} bytes) exceeds limit (${maxBytes} bytes)`
              )
            )
            return
          }
        }

        const chunks: Buffer[] = []
        let received = 0

        res.on('data', (chunk: Buffer | string) => {
          const buf = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk)
          received += buf.byteLength
          if (received > maxBytes) {
            res.destroy()
            finishError(
              new SsrfGuardError(
                'SIZE_EXCEEDED',
                `Response body exceeds maximum limit (${maxBytes} bytes)`
              )
            )
            return
          }
          chunks.push(buf)
        })

        res.on('end', () => {
          finishSuccess({
            status,
            contentType: String(res.headers['content-type'] ?? ''),
            buffer: Buffer.concat(chunks, received)
          })
        })

        res.on('error', (err) => {
          finishError(new SsrfGuardError('NETWORK_ERROR', err.message || 'Response stream failed'))
        })
      }
    )

    req.on('error', (err) => {
      if (!settled) {
        finishError(new SsrfGuardError('NETWORK_ERROR', err.message || 'Network request failed'))
      }
    })

    req.end()
  })

/**
 * Fetches an http(s) resource while defending against SSRF, DNS rebinding,
 * unsafe redirects, unbounded payloads, and hung sockets.
 */
export const safeFetchWithSsrfGuard = async(
  rawUrl: string,
  options: SafeFetchOptions = {}
): Promise<SafeFetchResponse> => {
  const timeoutMs = options.timeoutMs ?? DEFAULT_TIMEOUT_MS
  const maxBytes = options.maxBytes ?? DEFAULT_MAX_BYTES
  const maxRedirects = options.maxRedirects ?? DEFAULT_MAX_REDIRECTS
  const deadline = Date.now() + timeoutMs

  let currentUrl = rawUrl
  for (let hop = 0; hop <= maxRedirects; hop += 1) {
    const validated = await validatePublicHttpUrl(currentUrl, { lookup: options.lookup })
    const remaining = deadline - Date.now()
    if (remaining <= 0) {
      throw new SsrfGuardError('TIMEOUT', 'Request timed out')
    }

    const response = await requestOncePinned(
      validated,
      remaining,
      maxBytes,
      options.headers ?? {},
      options.connectAddressOverride
    )

    if (response.location && REDIRECT_STATUS_CODES.has(response.status)) {
      if (hop >= maxRedirects) {
        throw new SsrfGuardError('REDIRECT_LIMIT', `Exceeded maximum redirects (${maxRedirects})`)
      }
      try {
        currentUrl = new URL(response.location, validated.parsedUrl).toString()
      } catch {
        throw new SsrfGuardError('INVALID_URL', `Invalid redirect URL: ${response.location}`)
      }
      continue
    }

    return {
      status: response.status,
      finalUrl: validated.parsedUrl.toString(),
      contentType: response.contentType,
      buffer: response.buffer
    }
  }

  throw new SsrfGuardError('REDIRECT_LIMIT', `Exceeded maximum redirects (${maxRedirects})`)
}
