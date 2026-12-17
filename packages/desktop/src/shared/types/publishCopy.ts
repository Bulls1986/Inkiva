export type RichTextCopyPlatform = 'wechat' | 'zhihu' | 'juejin' | 'medium' | 'substack'

export type BlogPublishPlatform = 'ghost' | 'devto' | 'hashnode' | 'github-gist'

/**
 * Engine 4 (Outline-as-Manuscript / Unified Delivery Center) adapter contract
 * reserved by Wave 7C BL-081 so Wave 10 can orchestrate article, book, and slides
 * delivery targets behind one unified registry.
 */
export type DeliveryTargetCategory = 'article' | 'book' | 'slides'

export interface DeliveryExecutionContext {
  documentId?: string | null
  filePath?: string | null
  title: string
  markdown: string
  html?: string
  tags?: readonly string[]
  metadata?: Readonly<Record<string, unknown>>
  offlineMode?: boolean
}

export interface DeliveryExecutionResult {
  ok: boolean
  targetId: string
  mode: 'clipboard' | 'draft' | 'export'
  message?: string
  url?: string
  code?: string
  error?: string
}

export interface DeliveryTargetAdapter<TOptions = unknown> {
  readonly id: string
  readonly label?: string
  readonly category: DeliveryTargetCategory
  readonly requiresPreflight: boolean
  execute(ctx: DeliveryExecutionContext, options?: TOptions): Promise<DeliveryExecutionResult>
}

export interface RichTextPlatformPreset {
  id: RichTextCopyPlatform
  name: string
  accentColor: string
  fontFamily: string
  containerStyle: string
  tagStyles: Record<string, string>
  inlineCodeStyle: string
  preCodeStyle: string
}

export interface RichTextStyledPayload {
  platform: RichTextCopyPlatform
  title: string
  html: string
  plainText: string
}

export interface RichClipboardWriteRequest {
  html: string
  text: string
}

export interface RichClipboardWriteResult {
  ok: boolean
  error?: string
}

export interface BlogTokenSaveRequest {
  platform: BlogPublishPlatform
  token: string
}

export interface BlogTokenStatusRequest {
  platform: BlogPublishPlatform
}

export interface BlogTokenStatus {
  configured: boolean
  encryptedWithSafeStorage: boolean
  storageBackend: string
  maskedHint?: string
}

export interface BlogTokenSaveResult {
  ok: boolean
  encryptedWithSafeStorage: boolean
  storageBackend: string
  maskedHint?: string
  code?: 'INVALID_TOKEN' | 'SAFE_STORAGE_UNAVAILABLE' | 'WRITE_FAILED'
  error?: string
}

export interface BlogDraftPushRequest {
  platform: BlogPublishPlatform
  endpoint: string
  title: string
  markdown: string
  html?: string
  tags?: string[]
  publicationId?: string
  /** Hard guard: BL-081 only creates remote drafts, never publishes publicly. */
  visibilityConfirmDraftOnly: true
}

export type BlogDraftPushErrorCode =
  | 'PLUGIN_DISABLED'
  | 'OFFLINE_BLOCKED'
  | 'DRAFT_CONFIRM_REQUIRED'
  | 'TOKEN_MISSING'
  | 'INVALID_URL'
  | 'INVALID_INPUT'
  | 'TIMEOUT'
  | 'HTTP_ERROR'
  | 'NETWORK_ERROR'

export interface BlogDraftPushResult {
  ok: boolean
  platform: BlogPublishPlatform
  draftOnly: true
  draftUrl?: string
  draftId?: string
  code?: BlogDraftPushErrorCode
  error?: string
}

export const BLOG_PUBLISH_PLUGIN_ID = 'blog-draft-publisher'
export const BLOG_PUBLISH_SERVICE_NAME = 'blog-draft-publisher'

export const BLOG_PUBLISH_DEFAULT_ENDPOINTS: Record<BlogPublishPlatform, string> = {
  ghost: 'https://your-blog.ghost.io',
  devto: 'https://dev.to/api/articles',
  hashnode: 'https://gql.hashnode.com',
  'github-gist': 'https://api.github.com/gists'
}

export const PUBLISH_COPY_CHANNELS = {
  writeRichClipboard: 'mt::publish-copy::write-rich-clipboard',
  saveDraftToken: 'mt::blog-publish::save-token',
  clearDraftToken: 'mt::blog-publish::clear-token',
  getDraftTokenStatus: 'mt::blog-publish::get-token-status',
  pushDraft: 'mt::blog-publish::push-draft'
} as const

export function toPlainBlogDraftPushRequest(request: BlogDraftPushRequest): BlogDraftPushRequest {
  return {
    platform: String(request.platform) as BlogPublishPlatform,
    endpoint: String(request.endpoint ?? ''),
    title: String(request.title ?? ''),
    markdown: String(request.markdown ?? ''),
    ...(typeof request.html === 'string' ? { html: request.html } : {}),
    ...(Array.isArray(request.tags) ? { tags: request.tags.map((tag) => String(tag)) } : {}),
    ...(typeof request.publicationId === 'string' && request.publicationId.trim()
      ? { publicationId: request.publicationId.trim() }
      : {}),
    visibilityConfirmDraftOnly: Boolean(request.visibilityConfirmDraftOnly) as true
  }
}

export function toPlainRichClipboardRequest(
  request: RichClipboardWriteRequest
): RichClipboardWriteRequest {
  return {
    html: String(request.html ?? ''),
    text: String(request.text ?? '')
  }
}
