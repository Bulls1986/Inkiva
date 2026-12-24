import { computed, ref, watch } from 'vue'
import { defineStore } from 'pinia'
import { Context } from '@inkiva/kernel'
import { isEncryptedDocumentContent } from '@shared/encryption/documentEncryptionFormat'

type RenderStaticHtmlFn = (
  markdown: string,
  options?: {
    footnote?: boolean
    math?: boolean
    frontMatter?: boolean
    strictDoubleTildeStrikethrough?: boolean
  }
) => string

let cachedRenderToStaticHTML: RenderStaticHtmlFn | null = null

async function ensureStaticHtmlRenderer(): Promise<RenderStaticHtmlFn> {
  if (cachedRenderToStaticHTML) {
    return cachedRenderToStaticHTML
  }
  const { emitMarkdownArticleHtml } = await import('@inkiva/export-renderer')
  const renderer: RenderStaticHtmlFn = (markdown, options) =>
    emitMarkdownArticleHtml(markdown, {
      strictDoubleTildeStrikethrough: options?.strictDoubleTildeStrikethrough
    })
  cachedRenderToStaticHTML = renderer
  return renderer
}
import { blogPublishPlugin, BLOG_PUBLISH_SERVICE_NAME, type BlogPublishService } from '@shared/plugins/blogPublish'
import {
  createDeliveryTargetRegistry,
  createRichClipboardDeliveryAdapter,
  type DeliveryTargetRegistry
} from '@shared/publishCopy/deliveryAdapters'
import {
  BLOG_PUBLISH_DEFAULT_ENDPOINTS,
  toPlainBlogDraftPushRequest,
  type BlogPublishPlatform,
  type DeliveryExecutionResult,
  type RichClipboardWriteRequest,
  type RichTextCopyPlatform
} from '@shared/types/publishCopy'
import { useEditorStore } from './editor'
import { usePreferencesStore } from './preferences'

const ALL_RICH_PLATFORMS: readonly RichTextCopyPlatform[] = [
  'wechat',
  'zhihu',
  'juejin',
  'medium',
  'substack'
]

function extractFrontmatterTags(markdown: string): string[] {
  const fmMatch = markdown.match(/^---\r?\n([\s\S]*?)\r?\n---/)
  if (!fmMatch) return []
  const body = fmMatch[1] ?? ''
  const inlineMatch = body.match(/^tags:\s*\[([^\]]*)\]/m)
  if (inlineMatch?.[1]) {
    return inlineMatch[1]
      .split(',')
      .map((s) => s.trim().replace(/^['"]|['"]$/g, ''))
      .filter(Boolean)
      .slice(0, 5)
  }
  const blockMatch = body.match(/^tags:\s*\r?\n((?:\s*-\s+.+\r?\n?)*)/m)
  if (blockMatch?.[1]) {
    return blockMatch[1]
      .split(/\r?\n/)
      .map((line) => line.replace(/^\s*-\s*/, '').trim().replace(/^['"]|['"]$/g, ''))
      .filter(Boolean)
      .slice(0, 5)
  }
  return []
}

function extractDocumentTitle(markdown: string, fallbackFilename?: string | null): string {
  const stripped = markdown.replace(/^---\r?\n[\s\S]*?\r?\n---\r?\n?/, '')
  const heading = stripped.match(/^\s{0,3}#\s+(.+)$/m)
  if (heading?.[1]?.trim()) {
    return heading[1].trim().replace(/\s+#+$/, '')
  }
  if (fallbackFilename && fallbackFilename.trim()) {
    return fallbackFilename.replace(/\.(?:md|markdown|txt)$/i, '').trim() || 'Untitled'
  }
  return 'Untitled'
}

async function writeRichToClipboardBridge(payload: RichClipboardWriteRequest): Promise<{ ok: boolean; error?: string }> {
  if (typeof window !== 'undefined' && window.electron?.clipboard?.writeRich) {
    return await window.electron.clipboard.writeRich(payload)
  }
  if (typeof navigator !== 'undefined' && navigator.clipboard?.write && typeof ClipboardItem !== 'undefined') {
    await navigator.clipboard.write([
      new ClipboardItem({
        'text/html': new Blob([payload.html], { type: 'text/html' }),
        'text/plain': new Blob([payload.text], { type: 'text/plain' })
      })
    ])
    return { ok: true }
  }
  return { ok: false, error: 'Clipboard bridge unavailable.' }
}

export const usePublishCopyStore = defineStore('publishCopy', () => {
  const editorStore = useEditorStore()
  const preferencesStore = usePreferencesStore()

  const dialogVisible = ref(false)
  const draftDialogVisible = ref(false)
  const selectedRichPlatform = ref<RichTextCopyPlatform>('wechat')
  const copyingRich = ref(false)
  const lastCopyStatus = ref<{
    ok: boolean
    platform?: RichTextCopyPlatform
    message?: string
    error?: string
  } | null>(null)

  const pushingDraft = ref(false)
  const lastDraftResult = ref<{
    ok: boolean
    platform?: BlogPublishPlatform
    draftUrl?: string
    code?: string
    error?: string
  } | null>(null)

  const pluginActive = ref(false)
  let kernelCtx: Context | null = null
  let registry: DeliveryTargetRegistry | null = null

  function ensureRegistry(): DeliveryTargetRegistry {
    if (registry) {
      return registry
    }
    const created = createDeliveryTargetRegistry()
    for (const platform of ALL_RICH_PLATFORMS) {
      created.register(
        createRichClipboardDeliveryAdapter(platform, {
          renderMarkdown: (md) => {
            if (!cachedRenderToStaticHTML) {
              throw new Error('Static HTML renderer must be loaded before executing rich copy.')
            }
            return cachedRenderToStaticHTML(md, {
              footnote: true,
              math: true,
              frontMatter: false,
              strictDoubleTildeStrikethrough: preferencesStore.strictDoubleTildeStrikethrough
            })
          },
          writeClipboard: writeRichToClipboardBridge
        })
      )
    }
    registry = created
    return created
  }

  const blogPluginEnabled = computed(() => Boolean(preferencesStore.blogPublishPluginEnabled))
  const blogPlatform = computed<BlogPublishPlatform>(
    () => (preferencesStore.blogPublishPlatform as BlogPublishPlatform | undefined) || 'devto'
  )
  const blogEndpoint = computed(
    () =>
      (preferencesStore.blogPublishEndpoint || '').trim() ||
      BLOG_PUBLISH_DEFAULT_ENDPOINTS[blogPlatform.value]
  )
  const blogHashnodePubId = computed(
    () => (preferencesStore.blogPublishHashnodePubId || '').trim()
  )
  const isOfflineMode = computed(() => Boolean(preferencesStore.blockRemoteImages))

  const activeDocumentMeta = computed(() => {
    const file = editorStore.currentFile as
      | {
        id?: string
        pathname?: string | null
        filename?: string | null
        markdown?: string
        isEncrypted?: boolean
        isLocked?: boolean
      }
      | null
    const markdown = file?.markdown ?? ''
    const isLockedEncrypted =
      Boolean(file?.isEncrypted && file?.isLocked) || isEncryptedDocumentContent(markdown)
    return {
      hasDocument: Boolean(file),
      documentId: file?.id ?? null,
      filePath: file?.pathname ?? null,
      title: extractDocumentTitle(markdown, file?.filename),
      markdown,
      tags: extractFrontmatterTags(markdown),
      isLockedEncrypted,
      isEmpty: !markdown.trim()
    }
  })

  function disposeKernelPlugin(): void {
    if (kernelCtx) {
      kernelCtx.dispose()
      kernelCtx = null
    }
    pluginActive.value = false
  }

  function syncKernelPlugin(): void {
    if (!blogPluginEnabled.value) {
      disposeKernelPlugin()
      return
    }

    if (kernelCtx) {
      const existingService = kernelCtx.get<BlogPublishService>(BLOG_PUBLISH_SERVICE_NAME)
      if (existingService) {
        existingService.updateTarget({
          platform: blogPlatform.value,
          endpoint: blogEndpoint.value,
          ...(blogHashnodePubId.value ? { publicationId: blogHashnodePubId.value } : {})
        })
        pluginActive.value = true
        return
      }
      disposeKernelPlugin()
    }

    const nextCtx = new Context()
    nextCtx.plugin(blogPublishPlugin, {
      registry: ensureRegistry(),
      platform: blogPlatform.value,
      endpoint: blogEndpoint.value,
      ...(blogHashnodePubId.value ? { publicationId: blogHashnodePubId.value } : {}),
      isOffline: () => isOfflineMode.value,
      pushDraft: async(request) => {
        if (typeof window === 'undefined' || !window.blogPublish?.pushDraft) {
          return {
            ok: false,
            platform: request.platform,
            draftOnly: true,
            code: 'PLUGIN_DISABLED',
            error: 'Blog publishing IPC bridge is unavailable.'
          }
        }
        return await window.blogPublish.pushDraft(toPlainBlogDraftPushRequest(request))
      }
    })
    kernelCtx = nextCtx
    pluginActive.value = true
  }

  if (blogPluginEnabled.value) {
    syncKernelPlugin()
  }

  watch(
    [blogPluginEnabled, blogPlatform, blogEndpoint, blogHashnodePubId],
    () => {
      syncKernelPlugin()
    }
  )

  function openDialog(): void {
    lastCopyStatus.value = null
    void ensureStaticHtmlRenderer().catch(() => undefined)
    dialogVisible.value = true
  }

  function closeDialog(): void {
    dialogVisible.value = false
  }

  function openDraftConfirmDialog(): void {
    lastDraftResult.value = null
    syncKernelPlugin()
    draftDialogVisible.value = true
  }

  function closeDraftConfirmDialog(): void {
    if (pushingDraft.value) return
    draftDialogVisible.value = false
  }

  async function copyRichTextForPlatform(
    platform: RichTextCopyPlatform = selectedRichPlatform.value
  ): Promise<DeliveryExecutionResult> {
    selectedRichPlatform.value = platform
    const doc = activeDocumentMeta.value
    if (!doc.hasDocument || doc.isLockedEncrypted || doc.isEmpty) {
      const error = doc.isLockedEncrypted
        ? 'Encrypted document is locked; unlock before copying rich text.'
        : 'Current document is empty.'
      lastCopyStatus.value = { ok: false, platform, error }
      return {
        ok: false,
        targetId: `rich-copy-${platform}`,
        mode: 'clipboard',
        code: doc.isLockedEncrypted ? 'DOCUMENT_LOCKED' : 'EMPTY_DOCUMENT',
        error
      }
    }

    copyingRich.value = true
    try {
      await ensureStaticHtmlRenderer()
      const result = await ensureRegistry().execute(`rich-copy-${platform}`, {
        documentId: doc.documentId,
        filePath: doc.filePath,
        title: doc.title,
        markdown: doc.markdown,
        tags: doc.tags,
        offlineMode: true
      })
      lastCopyStatus.value = result.ok
        ? { ok: true, platform, message: result.message }
        : { ok: false, platform, error: result.error }
      return result
    } finally {
      copyingRich.value = false
    }
  }

  async function confirmAndPushDraft(): Promise<DeliveryExecutionResult> {
    if (pushingDraft.value) {
      return {
        ok: false,
        targetId: `blog-draft-${blogPlatform.value}`,
        mode: 'draft',
        code: 'IN_FLIGHT',
        error: 'Draft push already in progress.'
      }
    }

    syncKernelPlugin()
    const targetId = `blog-draft-${blogPlatform.value}`
    if (!blogPluginEnabled.value || !pluginActive.value) {
      const error = 'Blog draft publisher plugin is disabled.'
      lastDraftResult.value = { ok: false, platform: blogPlatform.value, code: 'PLUGIN_DISABLED', error }
      return { ok: false, targetId, mode: 'draft', code: 'PLUGIN_DISABLED', error }
    }

    if (isOfflineMode.value) {
      const error = 'Strict offline mode (BL-057) blocked blog draft publishing.'
      lastDraftResult.value = { ok: false, platform: blogPlatform.value, code: 'OFFLINE_BLOCKED', error }
      return { ok: false, targetId, mode: 'draft', code: 'OFFLINE_BLOCKED', error }
    }

    const doc = activeDocumentMeta.value
    if (!doc.hasDocument || doc.isLockedEncrypted || doc.isEmpty) {
      const error = doc.isLockedEncrypted
        ? 'Encrypted document cannot be pushed while locked.'
        : 'Current document is empty.'
      lastDraftResult.value = { ok: false, platform: blogPlatform.value, code: 'INVALID_INPUT', error }
      return { ok: false, targetId, mode: 'draft', code: 'INVALID_INPUT', error }
    }

    pushingDraft.value = true
    lastDraftResult.value = null
    try {
      const renderHtml = await ensureStaticHtmlRenderer()
      const html = renderHtml(doc.markdown, {
        footnote: true,
        math: true,
        frontMatter: false,
        strictDoubleTildeStrikethrough: preferencesStore.strictDoubleTildeStrikethrough
      })
      const result = await ensureRegistry().execute(
        targetId,
        {
          documentId: doc.documentId,
          filePath: doc.filePath,
          title: doc.title,
          markdown: doc.markdown,
          html,
          tags: doc.tags,
          offlineMode: isOfflineMode.value
        },
        { visibilityConfirmDraftOnly: true }
      )

      lastDraftResult.value = {
        ok: result.ok,
        platform: blogPlatform.value,
        ...(result.url ? { draftUrl: result.url } : {}),
        ...(result.code ? { code: result.code } : {}),
        ...(result.error ? { error: result.error } : {})
      }
      return result
    } finally {
      pushingDraft.value = false
    }
  }

  function getDeliveryRegistry(): DeliveryTargetRegistry {
    return ensureRegistry()
  }

  return {
    dialogVisible,
    draftDialogVisible,
    selectedRichPlatform,
    copyingRich,
    lastCopyStatus,
    pushingDraft,
    lastDraftResult,
    pluginActive,
    blogPluginEnabled,
    blogPlatform,
    blogEndpoint,
    isOfflineMode,
    activeDocumentMeta,
    syncKernelPlugin,
    disposeKernelPlugin,
    openDialog,
    closeDialog,
    openDraftConfirmDialog,
    closeDraftConfirmDialog,
    copyRichTextForPlatform,
    confirmAndPushDraft,
    getDeliveryRegistry
  }
})
