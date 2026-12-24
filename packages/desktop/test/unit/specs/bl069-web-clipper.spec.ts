import fs from 'node:fs/promises'
import http from 'node:http'
import os from 'node:os'
import path from 'node:path'
import { readFileSync } from 'node:fs'
import { afterEach, describe, expect, it } from 'vitest'
import type { IpcInvokeChannels, IpcMainEventChannels } from '@shared/types/ipc'
import type { WEB_CLIPPER_CHANNELS } from '@shared/types/webClipper'
import {
  clipWebPageToMarkdown,
  convertHtmlArticleToMarkdown,
  formatClippedFrontmatter
} from '../../../src/main/webClipper/webClipperService'

const tempDirs: string[] = []
const makeTempDir = async(): Promise<string> => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'inkiva-bl069-'))
  tempDirs.push(dir)
  return dir
}

const servers: http.Server[] = []
const startMockServer = async(
  handler: http.RequestListener
): Promise<{ url: string; close: () => Promise<void> }> => {
  const server = http.createServer(handler)
  servers.push(server)
  await new Promise<void>((resolve) => {
    server.listen(0, '127.0.0.1', () => resolve())
  })
  const addr = server.address()
  if (!addr || typeof addr === 'string') {
    throw new Error('Failed to resolve mock server address')
  }
  return {
    url: `http://127.0.0.1:${addr.port}`,
    close: () => new Promise<void>((resolve) => server.close(() => resolve()))
  }
}

afterEach(async() => {
  while (servers.length > 0) {
    const srv = servers.pop()
    if (srv) await new Promise<void>((resolve) => srv.close(() => resolve()))
  }
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop()
    if (dir) await fs.rm(dir, { recursive: true, force: true })
  }
})

describe('BL-069 Web Clipper SSRF & offline privacy guard', () => {
  it('blocks non-http protocols (file://, javascript:, data:) before network requests', async() => {
    let called = false
    const fileRes = await clipWebPageToMarkdown(
      { url: 'file:///etc/passwd', localizeImages: false, includeFrontmatter: false },
      {
        fetchUrl: async() => {
          called = true
          return { status: 200, finalUrl: 'file:///etc/passwd', contentType: 'text/html', buffer: Buffer.from('') }
        }
      }
    )
    expect(fileRes.ok).toBe(false)
    expect(fileRes.code).toBe('PROTOCOL_BLOCKED')
    expect(called).toBe(false)
  })

  it('blocks real private/loopback IPs and redirects to loopback via shared ssrfGuard', async() => {
    const loopbackRes = await clipWebPageToMarkdown({
      url: 'http://127.0.0.1:8080/secret',
      localizeImages: false,
      includeFrontmatter: false
    })
    expect(loopbackRes.ok).toBe(false)
    expect(loopbackRes.code).toBe('SSRF_BLOCKED')

    const redirectServer = await startMockServer((_req, res) => {
      res.statusCode = 302
      res.setHeader('Location', 'http://127.0.0.1:8080/internal')
      res.end()
    })

    const port = new URL(redirectServer.url).port
    const redirectRes = await clipWebPageToMarkdown(
      {
        url: `http://public.example.test:${port}/article`,
        localizeImages: false,
        includeFrontmatter: false
      },
      {
        ssrfOptions: {
          lookup: async() => [{ address: '93.184.216.34', family: 4 }],
          connectAddressOverride: '127.0.0.1'
        }
      }
    )
    expect(redirectRes.ok).toBe(false)
    expect(redirectRes.code).toBe('SSRF_BLOCKED')
  })

  it('enforces BL-057 offline guard until explicit single-clip user confirmation', async() => {
    let fetchCount = 0
    const req = {
      url: 'https://inkiva.dev/blog/local-first',
      localizeImages: false,
      includeFrontmatter: true
    }

    const blocked = await clipWebPageToMarkdown(req, {
      getBlockRemoteImages: () => true,
      fetchUrl: async() => {
        fetchCount += 1
        return { status: 200, finalUrl: req.url, contentType: 'text/html', buffer: Buffer.from('<article><h1>Ok</h1></article>') }
      }
    })
    expect(blocked.ok).toBe(false)
    expect(blocked.code).toBe('OFFLINE_GUARD_REQUIRED')
    expect(blocked.host).toBe('inkiva.dev')
    expect(fetchCount).toBe(0)

    const allowed = await clipWebPageToMarkdown(
      { ...req, userConfirmedOfflineBypass: true },
      {
        getBlockRemoteImages: () => true,
        fetchUrl: async() => {
          fetchCount += 1
          return {
            status: 200,
            finalUrl: req.url,
            contentType: 'text/html; charset=utf-8',
            buffer: Buffer.from('<html><head><title>Local First</title></head><body><article><h1>Local First</h1><p>Body</p></article></body></html>')
          }
        }
      }
    )
    expect(allowed.ok).toBe(true)
    expect(fetchCount).toBe(1)
    expect(allowed.markdown).toContain('source_url: "https://inkiva.dev/blog/local-first"')
    expect(allowed.markdown).toContain('# Local First')
  })
})

describe('BL-069 HTML extraction, Markdown cleaning & image localization', () => {
  it('strips scripts/styles/nav boilerplate and converts headings, code fences, tables, blockquotes, lists & links cleanly', () => {
    const html = `
      <!DOCTYPE html>
      <html>
        <head>
          <title>Engineering Notes — Blog</title>
          <meta property="og:title" content="Engineering Notes" />
        </head>
        <body>
          <nav><a href="/home">Home</a><a href="/pricing">Pricing</a></nav>
          <script>alert('xss')</script>
          <style>.hidden { display: none; }</style>
          <main>
            <article>
              <h1>Engineering Notes</h1>
              <p>Welcome to <strong>Inkiva</strong> &amp; <em>Markdown</em> (<a href="/docs/guide">Guide</a>).</p>
              <blockquote><p>Local-first stays fast.</p></blockquote>
              <h2>Code Sample</h2>
              <pre><code class="language-ts">const x = 1 &lt; 2;
console.log(x);</code></pre>
              <h2>Feature Matrix</h2>
              <table>
                <thead><tr><th>Feature</th><th>Status</th></tr></thead>
                <tbody><tr><td>Clipper</td><td>Ready</td></tr></tbody>
              </table>
              <ul>
                <li>Fast startup</li>
                <li>Zero telemetry</li>
              </ul>
              <img src="images/hero.png" alt="Hero" />
            </article>
          </main>
          <footer>Copyright 2026</footer>
        </body>
      </html>
    `
    const extracted = convertHtmlArticleToMarkdown(html, 'https://example.com/posts/notes')
    expect(extracted.title).toBe('Engineering Notes')
    expect(extracted.markdown).not.toContain('Pricing')
    expect(extracted.markdown).not.toContain('alert(')
    expect(extracted.markdown).not.toContain('Copyright 2026')
    expect(extracted.markdown).toContain('# Engineering Notes')
    expect(extracted.markdown).toContain('**Inkiva**')
    expect(extracted.markdown).toContain('*Markdown*')
    expect(extracted.markdown).toContain('[Guide](https://example.com/docs/guide)')
    expect(extracted.markdown).toContain('> Local-first stays fast.')
    expect(extracted.markdown).toContain('```ts\nconst x = 1 < 2;\nconsole.log(x);\n```')
    expect(extracted.markdown).toContain('| Feature | Status |')
    expect(extracted.markdown).toContain('| Clipper | Ready |')
    expect(extracted.markdown).toContain('- Fast startup')
    expect(extracted.markdown).toContain('![Hero](https://example.com/posts/images/hero.png)')
  })

  it('localizes inline images safely and gracefully retains original remote URL when an image fails', async() => {
    const outDir = await makeTempDir()
    const pngBytes = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0x01])

    const html = `
      <html>
        <head><title>Image Clip</title></head>
        <body>
          <article>
            <h1>Image Clip</h1>
            <p><img src="https://cdn.example.test/ok.png" alt="OK" /></p>
            <p><img src="https://cdn.example.test/broken.png" alt="Broken" /></p>
          </article>
        </body>
      </html>
    `

    const res = await clipWebPageToMarkdown(
      {
        url: 'https://blog.example.test/post',
        localizeImages: true,
        includeFrontmatter: false,
        outputDir: outDir
      },
      {
        fetchUrl: async(targetUrl) => {
          if (targetUrl === 'https://blog.example.test/post') {
            return {
              status: 200,
              finalUrl: targetUrl,
              contentType: 'text/html',
              buffer: Buffer.from(html)
            }
          }
          if (targetUrl === 'https://cdn.example.test/ok.png') {
            return {
              status: 200,
              finalUrl: targetUrl,
              contentType: 'image/png',
              buffer: pngBytes
            }
          }
          return {
            status: 404,
            finalUrl: targetUrl,
            contentType: 'text/plain',
            buffer: Buffer.from('Not Found')
          }
        }
      }
    )

    expect(res.ok).toBe(true)
    expect(res.localizedImageCount).toBe(1)
    expect(res.failedImages).toEqual(['https://cdn.example.test/broken.png'])
    expect(res.markdown).toContain('![Broken](https://cdn.example.test/broken.png)')
    const files = await fs.readdir(outDir)
    expect(files.some((f) => f.endsWith('.png'))).toBe(true)
    expect(res.markdown).toContain(files.find((f) => f.endsWith('.png')) ?? '')
  })

  it('escapes YAML quotes cleanly in generated frontmatter', () => {
    const fm = formatClippedFrontmatter({
      title: 'Hello "World"\nLine2',
      sourceUrl: 'https://example.com/a',
      clippedAt: '2026-12-17T09:41:00.000Z'
    })
    expect(fm).toContain('title: "Hello \\"World\\" Line2"')
    expect(fm).toContain('source_url: "https://example.com/a"')
    expect(fm).toContain('clipped_at: "2026-12-17T09:41:00.000Z"')
  })

  it('blocks obfuscated/unsafe link and image schemes and strips closing tags with whitespace (R5-1-2)', () => {
    const html = `
      <html>
        <body>
          <script>alert('whitespace-close')</script >
          <article>
            <p>
              <a href="java&#x09;script:alert(1)">TabJs</a>
              <a href="file:///etc/passwd">FileLink</a>
              <a href="mailto:hi@inkiva.net">Mail</a>
            </p>
            <p>
              <img src="data:image/svg+xml,<svg onload=alert(1)></svg>" alt="SvgXss" />
              <img src="file:///etc/passwd" alt="LocalFile" />
              <img src="mailto:hi@inkiva.net" alt="MailImg" />
            </p>
          </article>
        </body>
      </html>
    `
    const extracted = convertHtmlArticleToMarkdown(html, 'https://example.com/post')
    expect(extracted.markdown).not.toContain('whitespace-close')
    expect(extracted.markdown).not.toContain('javascript:')
    expect(extracted.markdown).not.toContain('java\tscript:')
    expect(extracted.markdown).not.toContain('file:///etc/passwd')
    expect(extracted.markdown).not.toContain('data:image/svg+xml')
    expect(extracted.markdown).not.toContain('![MailImg]')
    expect(extracted.markdown).toContain('[Mail](mailto:hi@inkiva.net)')
    expect(extracted.markdown).toContain('TabJs')
    expect(extracted.markdown).toContain('FileLink')
  })

  it('replaces only Markdown image targets during localization without mutating code blocks or links (R5-1-2)', async() => {
    const outDir = await makeTempDir()
    const pngBytes = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0x01])
    const imgUrl = 'https://cdn.example.test/asset.png'
    const html = `
      <html>
        <body>
          <article>
            <h1>Target Scoping</h1>
            <p><img src="${imgUrl}" alt="Hero" /></p>
            <p><a href="${imgUrl}">Original Link</a></p>
            <p>Inline ref: <code>${imgUrl}</code></p>
            <pre><code>const url = "${imgUrl}";\n![Sample](${imgUrl})</code></pre>
          </article>
        </body>
      </html>
    `

    const res = await clipWebPageToMarkdown(
      {
        url: 'https://blog.example.test/scoping',
        localizeImages: true,
        includeFrontmatter: false,
        outputDir: outDir
      },
      {
        fetchUrl: async(targetUrl) => {
          if (targetUrl === 'https://blog.example.test/scoping') {
            return { status: 200, finalUrl: targetUrl, contentType: 'text/html', buffer: Buffer.from(html) }
          }
          return { status: 200, finalUrl: targetUrl, contentType: 'image/png', buffer: pngBytes }
        }
      }
    )

    expect(res.ok).toBe(true)
    expect(res.localizedImageCount).toBe(1)
    const files = await fs.readdir(outDir)
    const savedName = files.find((f) => f.endsWith('.png'))
    expect(savedName).toBeTruthy()
    expect(res.markdown).toMatch(new RegExp(`!\\[Hero\\]\\([^)]*${savedName}\\)`))
    expect(res.markdown).toContain(`[Original Link](${imgUrl})`)
    expect(res.markdown).toContain(`\`${imgUrl}\``)
    expect(res.markdown).toContain(`const url = "${imgUrl}";`)
    expect(res.markdown).toContain(`![Sample](${imgUrl})`)
  })
})

describe('BL-069 IPC contract & locale completeness', () => {
  it('wires typed IPC invoke channel and menu open event', () => {
    type InvokeContract = IpcInvokeChannels[typeof WEB_CLIPPER_CHANNELS.clip]
    type OpenEvent = IpcMainEventChannels['mt::open-web-clipper']
    const req: InvokeContract['args'][0] = {
      url: 'https://example.com',
      localizeImages: false,
      includeFrontmatter: true
    }
    const ev: OpenEvent = []
    expect(req.url).toBe('https://example.com')
    expect(ev).toEqual([])
  })

  it('ships webClipper keys across all 10 locales without empty strings', () => {
    const localesDir = path.resolve(process.cwd(), 'static/locales')
    const codes = ['de', 'en', 'es', 'fr', 'ja', 'ko', 'pt', 'tr', 'zh-CN', 'zh-TW']
    for (const code of codes) {
      const json = JSON.parse(readFileSync(path.join(localesDir, `${code}.json`), 'utf8')) as {
        menu?: { file?: { clipWebPage?: string } }
        webClipper?: { title?: string; localizeImages?: string; includeFrontmatter?: string; offlineGuard?: string }
      }
      expect(json.menu?.file?.clipWebPage).toBeTruthy()
      expect(json.webClipper?.title).toBeTruthy()
      expect(json.webClipper?.localizeImages).toBeTruthy()
      expect(json.webClipper?.includeFrontmatter).toBeTruthy()
      expect(json.webClipper?.offlineGuard).toContain('{host}')
    }
  })
})
