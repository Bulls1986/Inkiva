import type {
  BlogDraftPushRequest,
  BlogDraftPushResult,
  BlogPublishPlatform,
  DeliveryExecutionContext,
  DeliveryExecutionResult,
  DeliveryTargetAdapter,
  DeliveryTargetCategory,
  RichClipboardWriteRequest,
  RichClipboardWriteResult,
  RichTextCopyPlatform
} from '@shared/types/publishCopy'
import { convertMarkdownToPlatformRichText } from './richTextStyleEngine'

export interface DeliveryTargetRegistry {
  register<TOptions>(adapter: DeliveryTargetAdapter<TOptions>): () => void
  unregister(id: string): boolean
  get(id: string): DeliveryTargetAdapter | undefined
  list(): DeliveryTargetAdapter[]
  listByCategory(category: DeliveryTargetCategory): DeliveryTargetAdapter[]
  execute(
    targetId: string,
    ctx: DeliveryExecutionContext,
    options?: unknown
  ): Promise<DeliveryExecutionResult>
}

export function createDeliveryTargetRegistry(): DeliveryTargetRegistry {
  const adapters = new Map<string, DeliveryTargetAdapter>()

  return {
    register<TOptions>(adapter: DeliveryTargetAdapter<TOptions>): () => void {
      adapters.set(adapter.id, adapter as DeliveryTargetAdapter)
      return () => {
        if (adapters.get(adapter.id) === adapter) {
          adapters.delete(adapter.id)
        }
      }
    },

    unregister(id: string): boolean {
      return adapters.delete(id)
    },

    get(id: string): DeliveryTargetAdapter | undefined {
      return adapters.get(id)
    },

    list(): DeliveryTargetAdapter[] {
      return Array.from(adapters.values())
    },

    listByCategory(category: DeliveryTargetCategory): DeliveryTargetAdapter[] {
      return Array.from(adapters.values()).filter((adapter) => adapter.category === category)
    },

    async execute(
      targetId: string,
      ctx: DeliveryExecutionContext,
      options?: unknown
    ): Promise<DeliveryExecutionResult> {
      const adapter = adapters.get(targetId)
      if (!adapter) {
        return {
          ok: false,
          targetId,
          mode: 'export',
          code: 'TARGET_NOT_FOUND',
          error: `Delivery target "${targetId}" is not registered.`
        }
      }
      return await adapter.execute(ctx, options)
    }
  }
}

export function createRichClipboardDeliveryAdapter(
  platform: RichTextCopyPlatform,
  deps: {
    renderMarkdown: (markdown: string) => string
    writeClipboard: (payload: RichClipboardWriteRequest) => Promise<RichClipboardWriteResult>
  }
): DeliveryTargetAdapter {
  const id = `rich-copy-${platform}`
  return {
    id,
    label: platform,
    category: 'article',
    requiresPreflight: true,
    async execute(ctx: DeliveryExecutionContext): Promise<DeliveryExecutionResult> {
      if (!ctx.markdown.trim() && !(ctx.html && ctx.html.trim())) {
        return {
          ok: false,
          targetId: id,
          mode: 'clipboard',
          code: 'EMPTY_DOCUMENT',
          error: 'Document is empty.'
        }
      }

      const payload = convertMarkdownToPlatformRichText(ctx.markdown, {
        platform,
        title: ctx.title,
        renderMarkdown: deps.renderMarkdown
      })

      const writeRes = await deps.writeClipboard({
        html: payload.html,
        text: payload.plainText
      })

      if (!writeRes.ok) {
        return {
          ok: false,
          targetId: id,
          mode: 'clipboard',
          code: 'CLIPBOARD_WRITE_FAILED',
          error: writeRes.error ?? 'Failed to write formatted rich HTML to clipboard.'
        }
      }

      return {
        ok: true,
        targetId: id,
        mode: 'clipboard',
        message: `Copied rich layout for ${platform}`
      }
    }
  }
}

export function createBlogDraftDeliveryAdapter(
  platform: BlogPublishPlatform,
  deps: {
    isOffline: () => boolean
    getEndpoint: () => string
    getPublicationId?: () => string | undefined
    pushDraft: (request: BlogDraftPushRequest) => Promise<BlogDraftPushResult>
  }
): DeliveryTargetAdapter<{ visibilityConfirmDraftOnly?: boolean }> {
  const id = `blog-draft-${platform}`
  return {
    id,
    label: platform,
    category: 'article',
    requiresPreflight: true,
    async execute(ctx: DeliveryExecutionContext, options): Promise<DeliveryExecutionResult> {
      if (ctx.offlineMode || deps.isOffline()) {
        return {
          ok: false,
          targetId: id,
          mode: 'draft',
          code: 'OFFLINE_BLOCKED',
          error: 'Strict offline mode (BL-057) blocked blog draft upload.'
        }
      }
      if (options?.visibilityConfirmDraftOnly !== true) {
        return {
          ok: false,
          targetId: id,
          mode: 'draft',
          code: 'DRAFT_CONFIRM_REQUIRED',
          error: 'Explicit draft-only confirmation is required before pushing.'
        }
      }

      const pubId = deps.getPublicationId?.()
      const res = await deps.pushDraft({
        platform,
        endpoint: deps.getEndpoint(),
        title: ctx.title,
        markdown: ctx.markdown,
        ...(ctx.html ? { html: ctx.html } : {}),
        ...(ctx.tags ? { tags: [...ctx.tags] } : {}),
        ...(pubId ? { publicationId: pubId } : {}),
        visibilityConfirmDraftOnly: true
      })

      return {
        ok: res.ok,
        targetId: id,
        mode: 'draft',
        ...(res.draftUrl ? { url: res.draftUrl } : {}),
        ...(res.code ? { code: res.code } : {}),
        ...(res.error ? { error: res.error } : {})
      }
    }
  }
}
