import crypto from 'node:crypto'
import { isEncryptedDocumentContent } from '@shared/encryption/documentEncryptionFormat'
import type {
  BlogDraftPushRequest,
  BlogDraftPushResult,
  BlogPublishPlatform
} from '@shared/types/publishCopy'
import { validatePublicHttpUrl, type DnsLookupFn } from '../net/ssrfGuard'

const REQUEST_TIMEOUT_MS = 10_000
const MAX_RESPONSE_CHARS = 256 * 1024

export interface BlogDraftPublisherDeps {
  pluginEnabled: boolean
  offlineMode: boolean
  readToken: (platform: BlogPublishPlatform) => Promise<string | null>
  fetchImpl?: typeof fetch
  lookup?: DnsLookupFn
}

function redactSecretFromText(raw: string, token: string): string {
  if (!raw) return ''
  let clean = raw
  if (token) {
    clean = clean.split(token).join('[REDACTED]')
  }
  return clean.replace(/(Bearer|Ghost|api-key)\s+[A-Za-z0-9._:-]+/gi, '$1 [REDACTED]')
}

function signGhostAdminTokenIfKeyPair(rawToken: string): string {
  const parts = rawToken.split(':')
  if (parts.length !== 2) return rawToken
  const [id, hexSecret] = parts
  if (!id || !hexSecret || !/^[0-9a-f]+$/i.test(hexSecret) || hexSecret.length % 2 !== 0) {
    return rawToken
  }
  const nowSec = Math.floor(Date.now() / 1000)
  const headerB64 = Buffer.from(JSON.stringify({ alg: 'HS256', typ: 'JWT', kid: id })).toString('base64url')
  const payloadB64 = Buffer.from(
    JSON.stringify({ iat: nowSec, exp: nowSec + 300, aud: '/admin/' })
  ).toString('base64url')
  const signingInput = `${headerB64}.${payloadB64}`
  const sigB64 = crypto
    .createHmac('sha256', Buffer.from(hexSecret, 'hex'))
    .update(signingInput)
    .digest('base64url')
  return `${signingInput}.${sigB64}`
}

function buildTargetEndpointAndRequest(
  request: BlogDraftPushRequest,
  baseUrl: URL,
  token: string
): {
  url: string
  headers: Record<string, string>
  body: string
} {
  const title = request.title.trim() || 'Untitled Draft'
  const tags = (request.tags ?? []).map((t) => t.trim()).filter(Boolean).slice(0, 5)

  switch (request.platform) {
    case 'ghost': {
      const target = new URL(baseUrl.toString())
      const cleanPath = target.pathname.replace(/\/+$/, '')
      if (!cleanPath.endsWith('/ghost/api/admin/posts')) {
        target.pathname = `${cleanPath}/ghost/api/admin/posts/`.replace(/\/{2,}/g, '/')
      }
      target.searchParams.set('source', 'html')
      const jwt = signGhostAdminTokenIfKeyPair(token)
      const htmlBody = request.html?.trim() || `<p>${request.markdown.replace(/[<>&]/g, '')}</p>`
      return {
        url: target.toString(),
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Ghost ${jwt}`,
          'Accept-Version': 'v5.0'
        },
        body: JSON.stringify({
          posts: [
            {
              title,
              html: htmlBody,
              status: 'draft',
              ...(tags.length > 0 ? { tags: tags.map((name) => ({ name })) } : {})
            }
          ]
        })
      }
    }

    case 'devto': {
      return {
        url: baseUrl.toString(),
        headers: {
          'Content-Type': 'application/json',
          'api-key': token,
          Accept: 'application/vnd.forem.api-v1+json'
        },
        body: JSON.stringify({
          article: {
            title,
            body_markdown: request.markdown,
            published: false,
            ...(tags.length > 0 ? { tags } : {})
          }
        })
      }
    }

    case 'hashnode': {
      const mutation = `mutation CreateDraft($input: CreateDraftInput!) {
  createDraft(input: $input) {
    draft {
      id
      slug
      title
    }
  }
}`
      return {
        url: baseUrl.toString(),
        headers: {
          'Content-Type': 'application/json',
          Authorization: token
        },
        body: JSON.stringify({
          query: mutation,
          variables: {
            input: {
              ...(request.publicationId ? { publicationId: request.publicationId } : {}),
              title,
              contentMarkdown: request.markdown,
              ...(tags.length > 0
                ? { tags: tags.map((name) => ({ name, slug: name.toLowerCase().replace(/[^a-z0-9-]+/g, '-') })) }
                : {})
            }
          }
        })
      }
    }

    case 'github-gist': {
      const safeFileBase = title.replace(/[\\/:*?"<>|]/g, '-').slice(0, 64) || 'draft'
      const filename = safeFileBase.endsWith('.md') ? safeFileBase : `${safeFileBase}.md`
      return {
        url: baseUrl.toString(),
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${token}`,
          Accept: 'application/vnd.github+json',
          'User-Agent': 'Inkiva-Desktop'
        },
        body: JSON.stringify({
          description: title,
          public: false,
          files: {
            [filename]: {
              content: request.markdown
            }
          }
        })
      }
    }
  }
}

function extractDraftLocation(
  platform: BlogPublishPlatform,
  payload: unknown
): { draftUrl?: string; draftId?: string } {
  if (!payload || typeof payload !== 'object') return {}
  const rec = payload as Record<string, unknown>

  if (platform === 'devto') {
    return {
      ...(typeof rec.url === 'string' ? { draftUrl: rec.url } : {}),
      ...(rec.id !== undefined ? { draftId: String(rec.id) } : {})
    }
  }
  if (platform === 'github-gist') {
    return {
      ...(typeof rec.html_url === 'string' ? { draftUrl: rec.html_url } : {}),
      ...(rec.id !== undefined ? { draftId: String(rec.id) } : {})
    }
  }
  if (platform === 'ghost') {
    const posts = Array.isArray(rec.posts) ? rec.posts : []
    const first = posts[0] as Record<string, unknown> | undefined
    return {
      ...(typeof first?.url === 'string' ? { draftUrl: first.url } : {}),
      ...(first?.id !== undefined ? { draftId: String(first.id) } : {})
    }
  }
  if (platform === 'hashnode') {
    const data = rec.data as { createDraft?: { draft?: { id?: string; slug?: string } } } | undefined
    const draft = data?.createDraft?.draft
    return {
      ...(draft?.id ? { draftId: String(draft.id) } : {})
    }
  }
  return {}
}

export async function pushBlogDraft(
  request: BlogDraftPushRequest,
  deps: BlogDraftPublisherDeps
): Promise<BlogDraftPushResult> {
  if (!deps.pluginEnabled) {
    return {
      ok: false,
      platform: request.platform,
      draftOnly: true,
      code: 'PLUGIN_DISABLED',
      error: 'Blog draft publisher plugin is disabled.'
    }
  }

  if (deps.offlineMode) {
    return {
      ok: false,
      platform: request.platform,
      draftOnly: true,
      code: 'OFFLINE_BLOCKED',
      error: 'Strict offline mode (BL-057) blocked blog draft publishing.'
    }
  }

  if (request.visibilityConfirmDraftOnly !== true) {
    return {
      ok: false,
      platform: request.platform,
      draftOnly: true,
      code: 'DRAFT_CONFIRM_REQUIRED',
      error: 'Draft-only confirmation is required before pushing.'
    }
  }

  if (!request.markdown || !request.markdown.trim()) {
    return {
      ok: false,
      platform: request.platform,
      draftOnly: true,
      code: 'INVALID_INPUT',
      error: 'Document content is empty.'
    }
  }

  if (isEncryptedDocumentContent(request.markdown)) {
    return {
      ok: false,
      platform: request.platform,
      draftOnly: true,
      code: 'INVALID_INPUT',
      error: 'Encrypted documents cannot be pushed as blog drafts.'
    }
  }

  let validatedUrl: URL
  try {
    const checked = await validatePublicHttpUrl(request.endpoint, { lookup: deps.lookup })
    if (checked.parsedUrl.protocol !== 'https:') {
      return {
        ok: false,
        platform: request.platform,
        draftOnly: true,
        code: 'INVALID_URL',
        error: 'Blog draft endpoint must use https://'
      }
    }
    validatedUrl = checked.parsedUrl
  } catch (err) {
    return {
      ok: false,
      platform: request.platform,
      draftOnly: true,
      code: 'INVALID_URL',
      error: err instanceof Error ? err.message : 'Invalid blog endpoint URL'
    }
  }

  const token = await deps.readToken(request.platform)
  if (!token) {
    return {
      ok: false,
      platform: request.platform,
      draftOnly: true,
      code: 'TOKEN_MISSING',
      error: 'Encrypted blog publishing token is not configured for this platform.'
    }
  }

  const fetchImpl = deps.fetchImpl ?? fetch
  const outbound = buildTargetEndpointAndRequest(request, validatedUrl, token)
  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), REQUEST_TIMEOUT_MS)

  try {
    const response = await fetchImpl(outbound.url, {
      method: 'POST',
      headers: outbound.headers,
      body: outbound.body,
      redirect: 'error',
      signal: controller.signal
    })

    const rawBody = (await response.text()).slice(0, MAX_RESPONSE_CHARS)
    if (!response.ok) {
      return {
        ok: false,
        platform: request.platform,
        draftOnly: true,
        code: 'HTTP_ERROR',
        error: redactSecretFromText(`HTTP ${response.status}: ${rawBody.slice(0, 240)}`, token)
      }
    }

    let parsed: unknown = null
    try {
      parsed = rawBody ? JSON.parse(rawBody) : null
    } catch {
      parsed = null
    }

    if (request.platform === 'hashnode' && parsed && typeof parsed === 'object') {
      const gqlErrors = (parsed as { errors?: Array<{ message?: string }> }).errors
      if (Array.isArray(gqlErrors) && gqlErrors.length > 0) {
        return {
          ok: false,
          platform: request.platform,
          draftOnly: true,
          code: 'HTTP_ERROR',
          error: redactSecretFromText(gqlErrors[0]?.message || 'GraphQL draft error', token)
        }
      }
    }

    const location = extractDraftLocation(request.platform, parsed)
    return {
      ok: true,
      platform: request.platform,
      draftOnly: true,
      ...location
    }
  } catch (err) {
    const isAbort = err instanceof Error && err.name === 'AbortError'
    const message = err instanceof Error ? err.message : String(err)
    return {
      ok: false,
      platform: request.platform,
      draftOnly: true,
      code: isAbort ? 'TIMEOUT' : 'NETWORK_ERROR',
      error: redactSecretFromText(message, token)
    }
  } finally {
    clearTimeout(timer)
  }
}
