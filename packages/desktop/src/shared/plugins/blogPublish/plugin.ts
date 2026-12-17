import { Service, type Context } from '@inkiva/kernel'
import {
  BLOG_PUBLISH_PLUGIN_ID,
  BLOG_PUBLISH_SERVICE_NAME,
  type BlogDraftPushRequest,
  type BlogDraftPushResult,
  type BlogPublishPlatform,
  type DeliveryExecutionContext,
  type DeliveryExecutionResult
} from '@shared/types/publishCopy'
import {
  createBlogDraftDeliveryAdapter,
  type DeliveryTargetRegistry
} from '@shared/publishCopy/deliveryAdapters'

export interface BlogPublishPluginConfig {
  registry?: DeliveryTargetRegistry
  platform: BlogPublishPlatform
  endpoint?: string
  publicationId?: string
  isOffline?: () => boolean
  pushDraft: (request: BlogDraftPushRequest) => Promise<BlogDraftPushResult>
}

export class BlogPublishService extends Service<BlogPublishPluginConfig> {
  private unregisterAdapter: (() => void) | null = null
  private currentPlatform: BlogPublishPlatform
  private currentEndpoint: string
  private currentPublicationId: string | undefined

  constructor(ctx: Context, config: BlogPublishPluginConfig) {
    super(ctx, BLOG_PUBLISH_SERVICE_NAME, config)
    this.currentPlatform = config.platform
    this.currentEndpoint = config.endpoint ?? ''
    this.currentPublicationId = config.publicationId
  }

  override start(): void {
    this.registerCurrentAdapter()
    this.ctx.effect(() => {
      this.unregisterAdapter?.()
      this.unregisterAdapter = null
    })
  }

  override stop(): void {
    this.unregisterAdapter?.()
    this.unregisterAdapter = null
  }

  updateTarget(options: {
    platform: BlogPublishPlatform
    endpoint: string
    publicationId?: string
  }): void {
    this.currentPlatform = options.platform
    this.currentEndpoint = options.endpoint
    this.currentPublicationId = options.publicationId
    this.registerCurrentAdapter()
  }

  getActiveAdapterId(): string {
    return `blog-draft-${this.currentPlatform}`
  }

  async pushDraft(
    ctx: DeliveryExecutionContext,
    confirmDraftOnly = true
  ): Promise<DeliveryExecutionResult> {
    if (ctx.offlineMode || this.config.isOffline?.()) {
      return {
        ok: false,
        targetId: this.getActiveAdapterId(),
        mode: 'draft',
        code: 'OFFLINE_BLOCKED',
        error: 'Strict offline mode (BL-057) blocked blog draft upload.'
      }
    }
    const adapter = createBlogDraftDeliveryAdapter(this.currentPlatform, {
      isOffline: () => Boolean(this.config.isOffline?.()),
      getEndpoint: () => this.currentEndpoint,
      getPublicationId: () => this.currentPublicationId,
      pushDraft: this.config.pushDraft
    })
    return await adapter.execute(ctx, { visibilityConfirmDraftOnly: confirmDraftOnly })
  }

  private registerCurrentAdapter(): void {
    this.unregisterAdapter?.()
    this.unregisterAdapter = null
    if (!this.config.registry) return
    const adapter = createBlogDraftDeliveryAdapter(this.currentPlatform, {
      isOffline: () => Boolean(this.config.isOffline?.()),
      getEndpoint: () => this.currentEndpoint,
      getPublicationId: () => this.currentPublicationId,
      pushDraft: this.config.pushDraft
    })
    this.unregisterAdapter = this.config.registry.register(adapter)
  }
}

export function blogPublishPlugin(
  ctx: Context,
  config: BlogPublishPluginConfig
): () => void {
  const service = new BlogPublishService(ctx, config)
  ctx.provide(BLOG_PUBLISH_SERVICE_NAME, service)
  service.start()

  return () => {
    service.stop()
  }
}
