import { afterEach, describe, expect, it } from 'vitest'
import http from 'node:http'
import {
  isPrivateOrReservedIp,
  safeFetchWithSsrfGuard,
  SsrfGuardError,
  validatePublicHttpUrl,
  type DnsLookupFn
} from '../../../src/main/net/ssrfGuard'

const createMockLookup = (records: Array<{ address: string; family: 4 | 6 }>): DnsLookupFn =>
  async() => records

describe('BL-061 shared ssrfGuard', () => {
  const servers: http.Server[] = []

  afterEach(async() => {
    while (servers.length > 0) {
      const server = servers.pop()!
      await new Promise<void>((resolve) => server.close(() => resolve()))
    }
  })

  it('detects private, loopback, link-local, CGNAT, and IPv4-mapped IPv6 addresses', () => {
    const blocked = [
      '127.0.0.1',
      '127.255.0.1',
      '10.0.0.1',
      '172.16.0.1',
      '172.31.255.254',
      '192.168.1.10',
      '169.254.169.254',
      '0.0.0.0',
      '100.64.0.1',
      '224.0.0.1',
      '255.255.255.255',
      '::1',
      '::',
      'fc00::1',
      'fd12:3456::1',
      'fe80::1',
      '::ffff:127.0.0.1',
      '::ffff:10.0.0.5',
      '::ffff:169.254.169.254',
      '::ffff:7f00:1',
      '64:ff9b::127.0.0.1',
      '64:ff9b::93.184.216.34',
      '2002:7f00:0001::1',
      '2001:0000:4136:e378:8000:63bf:3fff:fdd2'
    ]
    for (const ip of blocked) {
      expect(isPrivateOrReservedIp(ip), `expected ${ip} to be blocked`).toBe(true)
    }

    const allowed = ['8.8.8.8', '1.1.1.1', '93.184.216.34', '172.32.0.1', '2606:4700:4700::1111']
    for (const ip of allowed) {
      expect(isPrivateOrReservedIp(ip), `expected ${ip} to be public`).toBe(false)
    }
  })

  it('rejects non-http(s) protocols and literal private/loopback URLs', async() => {
    const lookup = createMockLookup([{ address: '93.184.216.34', family: 4 }])

    await expect(validatePublicHttpUrl('file:///etc/passwd', { lookup })).rejects.toThrow(SsrfGuardError)
    await expect(validatePublicHttpUrl('ftp://example.com/a.png', { lookup })).rejects.toThrow(SsrfGuardError)
    await expect(validatePublicHttpUrl('data:image/png;base64,AAAA', { lookup })).rejects.toThrow(SsrfGuardError)
    await expect(validatePublicHttpUrl('http://127.0.0.1/a.png', { lookup })).rejects.toThrow(SsrfGuardError)
    await expect(validatePublicHttpUrl('http://localhost/a.png', { lookup })).rejects.toThrow(SsrfGuardError)
    await expect(validatePublicHttpUrl('http://[::1]/a.png', { lookup })).rejects.toThrow(SsrfGuardError)
    await expect(validatePublicHttpUrl('http://169.254.169.254/latest/meta-data', { lookup })).rejects.toThrow(SsrfGuardError)
  })

  it('rejects hostnames whose DNS resolves to any private/loopback IP', async() => {
    const dnsRebindLookup = createMockLookup([
      { address: '93.184.216.34', family: 4 },
      { address: '10.0.0.8', family: 4 }
    ])

    await expect(
      validatePublicHttpUrl('https://cdn.example.com/pic.png', { lookup: dnsRebindLookup })
    ).rejects.toThrow(SsrfGuardError)
  })

  it('blocks HTTP redirects targeting private/loopback IPs or file://', async() => {
    const server = http.createServer((req, res) => {
      if (req.url === '/to-loopback') {
        res.writeHead(302, { Location: 'http://127.0.0.1:9999/secret.png' })
        res.end()
        return
      }
      if (req.url === '/to-file') {
        res.writeHead(302, { Location: 'file:///etc/passwd' })
        res.end()
        return
      }
      res.writeHead(200, { 'Content-Type': 'image/png' })
      res.end(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))
    })
    servers.push(server)
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', () => resolve()))
    const addr = server.address() as { port: number }

    // Mock DNS so public.example.test pins to our local test server, while
    // 127.0.0.1 / file:// redirect targets still undergo full SSRF validation.
    const lookup: DnsLookupFn = async(hostname) => {
      if (hostname === 'public.example.test') {
        return [{ address: '93.184.216.34', family: 4 }]
      }
      return [{ address: '127.0.0.1', family: 4 }]
    }

    await expect(
      safeFetchWithSsrfGuard(`http://public.example.test:${addr.port}/to-loopback`, {
        lookup,
        connectAddressOverride: '127.0.0.1'
      })
    ).rejects.toThrow(SsrfGuardError)

    await expect(
      safeFetchWithSsrfGuard(`http://public.example.test:${addr.port}/to-file`, {
        lookup,
        connectAddressOverride: '127.0.0.1'
      })
    ).rejects.toThrow(SsrfGuardError)
  })

  it('throws SsrfGuardError(INVALID_URL) when a redirect Location header is malformed (R5-1-5)', async() => {
    const server = http.createServer((_req, res) => {
      res.writeHead(302, { Location: 'http://[::1' })
      res.end()
    })
    servers.push(server)
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', () => resolve()))
    const addr = server.address() as { port: number }
    const lookup = createMockLookup([{ address: '93.184.216.34', family: 4 }])

    await expect(
      safeFetchWithSsrfGuard(`http://public.example.test:${addr.port}/bad-redirect`, {
        lookup,
        connectAddressOverride: '127.0.0.1'
      })
    ).rejects.toMatchObject({ code: 'INVALID_URL' })
  })

  it('enforces maxBytes and timeout limits and returns validated bytes for safe responses', async() => {
    const pngBytes = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 1, 2, 3])
    const server = http.createServer((req, res) => {
      if (req.url === '/ok.png') {
        res.writeHead(200, { 'Content-Type': 'image/png' })
        res.end(pngBytes)
        return
      }
      if (req.url === '/huge.png') {
        res.writeHead(200, { 'Content-Type': 'image/png' })
        res.end(Buffer.alloc(2048, 0x41))
        return
      }
      if (req.url === '/slow.png') {
        // Leave open to trigger timeout
      }
    })
    servers.push(server)
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', () => resolve()))
    const addr = server.address() as { port: number }
    const lookup = createMockLookup([{ address: '93.184.216.34', family: 4 }])

    const okRes = await safeFetchWithSsrfGuard(`http://public.example.test:${addr.port}/ok.png`, {
      lookup,
      connectAddressOverride: '127.0.0.1',
      maxBytes: 1024,
      timeoutMs: 2000
    })
    expect(okRes.status).toBe(200)
    expect(okRes.buffer.equals(pngBytes)).toBe(true)

    await expect(
      safeFetchWithSsrfGuard(`http://public.example.test:${addr.port}/huge.png`, {
        lookup,
        connectAddressOverride: '127.0.0.1',
        maxBytes: 512,
        timeoutMs: 2000
      })
    ).rejects.toMatchObject({ code: 'SIZE_EXCEEDED' })

    await expect(
      safeFetchWithSsrfGuard(`http://public.example.test:${addr.port}/slow.png`, {
        lookup,
        connectAddressOverride: '127.0.0.1',
        timeoutMs: 80
      })
    ).rejects.toMatchObject({ code: 'TIMEOUT' })
  })
})
