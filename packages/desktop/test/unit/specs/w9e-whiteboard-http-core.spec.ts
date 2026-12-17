import { describe, expect, it, vi } from 'vitest'
import { Context } from '@inkiva/kernel'
import { formatEncryptedEnvelope } from '@shared/encryption/documentEncryptionFormat'
import {
  createWhiteboardDocument,
  createWhiteboardLiveLinkAdapter,
  parseWhiteboardFromSvg,
  sanitizeSvgMarkup,
  serializeWhiteboardToSvg,
  snapToGrid,
  WhiteboardCommandStack
} from '@shared/whiteboardHttp/svgWhiteboard'
import {
  executeHttpLiveBlock,
  formatHttpResponseExampleBlock,
  parseHttpLiveBlock,
  redactHttpSecrets,
  validateHttpRequestUrl
} from '@shared/whiteboardHttp/httpLiveBlock'
import {
  createWhiteboardHttpPlugin,
  WHITEBOARD_HTTP_SERVICE_NAME,
  type WhiteboardHttpService
} from '@shared/plugins/whiteboardHttp'

describe('Wave 9E Engine 2 Extended Core (BL-117 SVG Whiteboard + BL-118 HTTP Live Block + @inkiva/kernel)', () => {
  it('BL-117: supports 5 primitives, grid snap, deterministic Undo/Redo, lossless SVG round-trip, and LiveLink adapter', () => {
    expect(snapToGrid(27, 16, true)).toBe(32)
    expect(snapToGrid(27, 16, false)).toBe(27)

    const initialDoc = createWhiteboardDocument({ width: 800, height: 600, gridSize: 16, snapToGrid: true })
    const stack = new WhiteboardCommandStack(initialDoc)

    stack.execute({
      type: 'add',
      element: { id: 'el-rect', kind: 'rect', x: 18, y: 18, width: 120, height: 60, text: 'Box & <1>' }
    })
    stack.execute({
      type: 'add',
      element: { id: 'el-rrect', kind: 'rounded-rect', x: 200, y: 20, width: 120, height: 60, rx: 12 }
    })
    stack.execute({
      type: 'add',
      element: { id: 'el-ellipse', kind: 'ellipse', x: 400, y: 40, width: 80, height: 50 }
    })
    stack.execute({
      type: 'add',
      element: { id: 'el-text', kind: 'text', x: 50, y: 200, width: 140, height: 32, text: 'Note <script>safe</script>' }
    })
    stack.execute({
      type: 'add',
      element: { id: 'el-arrow', kind: 'arrow', x: 140, y: 50, width: 60, height: 0, x2: 200, y2: 50 }
    })

    const snap5 = stack.getSnapshot()
    expect(snap5.elements).toHaveLength(5)
    expect(snap5.elements[0].x).toBe(16)
    expect(stack.canUndo()).toBe(true)

    // Deterministic Undo & Redo
    expect(stack.undo()).toBe(true)
    expect(stack.getSnapshot().elements).toHaveLength(4)
    expect(stack.canRedo()).toBe(true)
    expect(stack.redo()).toBe(true)
    expect(stack.getSnapshot().elements).toHaveLength(5)

    // Serialize to valid SVG with strict XML escaping & round-trip cleanly
    const svg = serializeWhiteboardToSvg(stack.getSnapshot())
    expect(svg).toContain('<svg ')
    expect(svg).toContain('inkiva-whiteboard')
    expect(svg).toContain('Box &amp; &lt;1&gt;')
    expect(svg).not.toContain('Note <script>safe</script>')

    const parsed = parseWhiteboardFromSvg(svg)
    expect(parsed.ok).toBe(true)
    if (!parsed.ok) throw new Error('Expected valid SVG parse')
    expect(parsed.recoveredFromMetadata).toBe(true)
    expect(parsed.strippedVectors).toHaveLength(0)
    expect(parsed.document.elements).toHaveLength(5)
    expect(parsed.document.elements[3].text).toBe('Note <script>safe</script>')

    const adapter = createWhiteboardLiveLinkAdapter()
    expect(adapter.matchesHref('./arch.assets/diagram.svg')).toBe(true)
    const info = adapter.inspectSvgSource(svg)
    expect(info.isWhiteboard).toBe(true)
    expect(info.elementCount).toBe(5)
    expect(info.securityViolations).toHaveLength(0)
  })

  it('BL-117: strips dangerous SVG XSS vectors (<script>, foreignObject, on*, javascript:, data:) on parse and sanitize', () => {
    const hostileSvg = [
      '<svg xmlns="http://www.w3.org/2000/svg" width="400" height="300" onload="alert(1)">',
      '<script>fetch("https://evil.example")</script>',
      '<foreignObject><body xmlns="http://www.w3.org/1999/xhtml"><img src="x" onerror="alert(2)"/></body></foreignObject>',
      '<a href="javascript:alert(3)"><rect x="10" y="10" width="80" height="40" onclick="steal()" /></a>',
      '<image href="data:image/svg+xml;base64,PHNjcmlwdD4=" width="50" height="50" />',
      '</svg>'
    ].join('\n')

    const sanitized = sanitizeSvgMarkup(hostileSvg)
    expect(sanitized.sanitizedSvg).not.toContain('<script')
    expect(sanitized.sanitizedSvg).not.toContain('<foreignObject')
    expect(sanitized.sanitizedSvg).not.toContain('onload=')
    expect(sanitized.sanitizedSvg).not.toContain('onclick=')
    expect(sanitized.sanitizedSvg).not.toContain('javascript:')
    expect(sanitized.sanitizedSvg).not.toContain('data:')
    expect(sanitized.strippedVectors.length).toBeGreaterThanOrEqual(5)

    const parsedHostile = parseWhiteboardFromSvg(hostileSvg)
    expect(parsedHostile.ok).toBe(true)
    if (parsedHostile.ok) {
      expect(parsedHostile.strippedVectors.length).toBeGreaterThanOrEqual(5)
    }
  })

  it('BL-118: parses ```http blocks, enforces explicit trigger, BL-057 offline guard, SSRF private-IP guard, BL-075 encryption block, and redacts secrets', async() => {
    const rawBlock = [
      'POST https://api.example.com/v1/notes?token={{API_TOKEN}}',
      'Authorization: Bearer {{API_TOKEN}}',
      'Content-Type: application/json',
      '',
      '{"hello":"world"}'
    ].join('\n')

    const parsed = parseHttpLiveBlock(rawBlock)
    expect(parsed.ok).toBe(true)
    if (!parsed.ok) throw new Error('Expected valid http block')
    expect(parsed.value.method).toBe('POST')
    expect(parsed.value.placeholders).toEqual(['API_TOKEN'])

    const sendSpy = vi.fn(async() => ({
      status: 200,
      statusText: 'OK',
      headers: {
        'content-type': 'application/json',
        'x-api-key': 'secret-token-xyz'
      },
      body: '{"echo":"secret-token-xyz","bearer":"Bearer secret-token-xyz"}',
      durationMs: 12
    }))

    // Default disabled plugin blocks execution
    const disabledRes = await executeHttpLiveBlock({
      source: rawBlock,
      pluginEnabled: false,
      userExplicitTrigger: true,
      transport: { send: sendSpy }
    })
    expect(disabledRes).toMatchObject({ ok: false, code: 'PLUGIN_DISABLED' })

    // Missing explicit trigger blocks execution
    const autoRes = await executeHttpLiveBlock({
      source: rawBlock,
      pluginEnabled: true,
      userExplicitTrigger: false,
      transport: { send: sendSpy }
    })
    expect(autoRes).toMatchObject({ ok: false, code: 'EXPLICIT_TRIGGER_REQUIRED' })

    // BL-057 offline guard blocks execution
    const offlineRes = await executeHttpLiveBlock({
      source: rawBlock,
      pluginEnabled: true,
      userExplicitTrigger: true,
      offlineMode: true,
      transport: { send: sendSpy }
    })
    expect(offlineRes).toMatchObject({ ok: false, code: 'OFFLINE_BLOCKED' })

    // BL-075 encrypted doc blocks execution
    const encDoc = formatEncryptedEnvelope({
      salt: Buffer.alloc(16, 1),
      iv: Buffer.alloc(12, 2),
      tag: Buffer.alloc(16, 3),
      ciphertext: Buffer.from('secret')
    })
    const encRes = await executeHttpLiveBlock({
      source: rawBlock,
      pluginEnabled: true,
      userExplicitTrigger: true,
      documentContent: encDoc,
      transport: { send: sendSpy }
    })
    expect(encRes).toMatchObject({ ok: false, code: 'ENCRYPTED_BLOCKED' })

    // SSRF guard blocks loopback, private LAN, and cloud metadata IPs unless explicitly allowlisted
    expect(validateHttpRequestUrl('http://127.0.0.1:8080/health')).toMatchObject({ ok: false, code: 'SSRF_BLOCKED' })
    expect(validateHttpRequestUrl('http://[::1]:3000/api')).toMatchObject({ ok: false, code: 'SSRF_BLOCKED' })
    expect(validateHttpRequestUrl('http://[::ffff:127.0.0.1]/secret')).toMatchObject({ ok: false, code: 'SSRF_BLOCKED' })
    expect(validateHttpRequestUrl('http://[::ffff:169.254.169.254]/latest/meta-data/')).toMatchObject({
      ok: false,
      code: 'SSRF_BLOCKED'
    })
    expect(validateHttpRequestUrl('http://[::ffff:10.0.0.1]/')).toMatchObject({ ok: false, code: 'SSRF_BLOCKED' })
    expect(validateHttpRequestUrl('https://fc2.com/api')).toMatchObject({ ok: true })
    expect(validateHttpRequestUrl('https://fdroid.org/repo')).toMatchObject({ ok: true })
    expect(validateHttpRequestUrl('http://169.254.169.254/latest/meta-data')).toMatchObject({ ok: false, code: 'SSRF_BLOCKED' })
    expect(validateHttpRequestUrl('http://10.0.0.5/internal')).toMatchObject({ ok: false, code: 'SSRF_BLOCKED' })
    expect(validateHttpRequestUrl('http://172.16.5.4/internal')).toMatchObject({ ok: false, code: 'SSRF_BLOCKED' })
    expect(validateHttpRequestUrl('http://192.168.1.10/admin')).toMatchObject({ ok: false, code: 'SSRF_BLOCKED' })
    expect(validateHttpRequestUrl('file:///etc/passwd')).toMatchObject({ ok: false, code: 'BLOCKED_PROTOCOL' })
    expect(validateHttpRequestUrl('http://127.0.0.1:8080/health', { allowLocalhost: true })).toMatchObject({ ok: true })
    expect(validateHttpRequestUrl('http://169.254.169.254/latest/meta-data', { allowLocalhost: true })).toMatchObject({
      ok: false,
      code: 'SSRF_BLOCKED'
    })

    // Transport still never called yet
    expect(sendSpy).not.toHaveBeenCalled()

    // Explicit trigger with valid HTTPS & env injects in-memory and redacts response/example output
    const okRes = await executeHttpLiveBlock({
      source: rawBlock,
      env: { API_TOKEN: 'secret-token-xyz' },
      pluginEnabled: true,
      userExplicitTrigger: true,
      transport: { send: sendSpy }
    })
    expect(okRes.ok).toBe(true)
    if (!okRes.ok) throw new Error('Expected http success')
    expect(sendSpy).toHaveBeenCalledTimes(1)
    expect(okRes.request.redactedUrl).not.toContain('secret-token-xyz')
    expect(okRes.request.redactedHeaders.Authorization).toBe('[REDACTED]')
    expect(okRes.response.headers['x-api-key']).toBe('[REDACTED]')
    expect(okRes.response.body).not.toContain('secret-token-xyz')
    expect(redactHttpSecrets('Authorization: Bearer abcdefghij', [])).not.toContain('abcdefghij')

    const exampleMd = formatHttpResponseExampleBlock(okRes.response)
    expect(exampleMd).toContain('```json')
    expect(exampleMd).not.toContain('secret-token-xyz')
  })

  it('@inkiva/kernel plugin defaults to disabled (zero eager side effects) and disposes cleanly', () => {
    const ctx = new Context()
    const handle = ctx.plugin(createWhiteboardHttpPlugin())
    expect(ctx.has(WHITEBOARD_HTTP_SERVICE_NAME)).toBe(true)
    const svc = ctx.get<WhiteboardHttpService>(WHITEBOARD_HTTP_SERVICE_NAME)
    expect(svc?.isEnabled()).toBe(false)
    svc?.setEnabled(true)
    expect(svc?.isEnabled()).toBe(true)
    handle.dispose()
    expect(ctx.has(WHITEBOARD_HTTP_SERVICE_NAME)).toBe(false)
  })
})
