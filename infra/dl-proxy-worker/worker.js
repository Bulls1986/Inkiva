/**
 * Source backup for the deployed Cloudflare Worker `inkiva-dl-proxy`
 * bound to `https://dl.inkiva.net`.
 *
 * Streams GitHub Releases static assets without requiring R2 storage.
 * Contains no secrets or account identifiers.
 */

const GITHUB_RELEASES_ORIGIN = 'https://github.com/Bulls1986/Inkiva/releases'
const LATEST_ROUTE_RE = /^\/releases\/latest\/([A-Za-z0-9][A-Za-z0-9._-]*)$/
const VERSIONED_ROUTE_RE = /^\/releases\/(v\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?)\/([A-Za-z0-9][A-Za-z0-9._-]*)$/
const ENCODED_TRAVERSAL_RE = /%2e|%2f|%5c/i

const FORWARD_REQUEST_HEADERS = ['Range', 'If-None-Match', 'If-Modified-Since']
const FORWARD_RESPONSE_HEADERS = [
  'Content-Type',
  'Content-Length',
  'Content-Range',
  'Accept-Ranges',
  'ETag',
  'Last-Modified',
  'Content-Disposition',
  'Cache-Control',
]

function resolveUpstreamTarget (pathname) {
  if (pathname.includes('..') || ENCODED_TRAVERSAL_RE.test(pathname)) {
    return null
  }

  const latestMatch = LATEST_ROUTE_RE.exec(pathname)
  if (latestMatch) {
    const filename = latestMatch[1]
    return {
      upstreamUrl: `${GITHUB_RELEASES_ORIGIN}/latest/download/${filename}`,
      filename,
      isLatest: true,
    }
  }

  const versionedMatch = VERSIONED_ROUTE_RE.exec(pathname)
  if (versionedMatch) {
    const [, tag, filename] = versionedMatch
    return {
      upstreamUrl: `${GITHUB_RELEASES_ORIGIN}/download/${tag}/${filename}`,
      filename,
      isLatest: false,
    }
  }

  return null
}

function isYamlFile (filename) {
  const lower = filename.toLowerCase()
  return lower.endsWith('.yml') || lower.endsWith('.yaml')
}

export default {
  async fetch (request) {
    const method = request.method.toUpperCase()
    if (method !== 'GET' && method !== 'HEAD') {
      return new Response('Method Not Allowed', {
        status: 405,
        headers: { Allow: 'GET, HEAD' },
      })
    }

    const url = new URL(request.url)
    if (url.pathname === '/healthz') {
      return new Response(method === 'HEAD' ? null : 'ok', {
        status: 200,
        headers: {
          'Content-Type': 'text/plain; charset=utf-8',
          'Cache-Control': 'no-store',
        },
      })
    }

    const target = resolveUpstreamTarget(url.pathname)
    if (!target) {
      return new Response('Not Found', {
        status: 404,
        headers: { 'Content-Type': 'text/plain; charset=utf-8' },
      })
    }

    const upstreamHeaders = new Headers()
    for (const header of FORWARD_REQUEST_HEADERS) {
      const value = request.headers.get(header)
      if (value) {
        upstreamHeaders.set(header, value)
      }
    }

    const upstreamResponse = await fetch(target.upstreamUrl, {
      method,
      headers: upstreamHeaders,
      redirect: 'follow',
    })

    const responseHeaders = new Headers()
    for (const header of FORWARD_RESPONSE_HEADERS) {
      const value = upstreamResponse.headers.get(header)
      if (value) {
        responseHeaders.set(header, value)
      }
    }

    if (upstreamResponse.ok || upstreamResponse.status === 304) {
      const yaml = isYamlFile(target.filename)
      if (yaml) {
        responseHeaders.set('Content-Type', 'text/yaml; charset=utf-8')
      }

      if (target.isLatest && yaml) {
        responseHeaders.set('Cache-Control', 'no-cache, max-age=0, must-revalidate')
      } else if (!target.isLatest) {
        responseHeaders.set('Cache-Control', 'public, max-age=31536000, immutable')
      }
    }

    return new Response(method === 'HEAD' ? null : upstreamResponse.body, {
      status: upstreamResponse.status,
      statusText: upstreamResponse.statusText,
      headers: responseHeaders,
    })
  },
}
