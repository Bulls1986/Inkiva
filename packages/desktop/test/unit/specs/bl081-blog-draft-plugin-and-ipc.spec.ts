import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { reactive } from 'vue'
import { createPinia, setActivePinia } from 'pinia'
import type { IpcInvokeChannels } from '@shared/types/ipc'

const mockDeps = vi.hoisted(() => ({
  writeRich: vi.fn(),
  saveDraftToken: vi.fn(),
  clearDraftToken: vi.fn(),
  getDraftTokenStatus: vi.fn(),
  pushDraft: vi.fn(),
  setPreference: vi.fn(),
  prefs: {
    blogPublishPluginEnabled: false,
    blogPublishPlatform: 'devto' as 'ghost' | 'devto' | 'hashnode' | 'github-gist',
    blogPublishEndpoint: 'https://dev.to/api/articles',
    blogPublishHashnodePubId: '',
    blockRemoteImages: false
  },
  tabs: [] as Array<{ id: string; pathname?: string | null; filename?: string; markdown: string; isEncrypted?: boolean; isLocked?: boolean }>,
  currentFileId: null as string | null
}))

const reactivePrefs = reactive({ ...mockDeps.prefs })
const reactiveEditor = reactive({
  tabs: [] as Array<{ id: string; pathname?: string | null; filename?: string; markdown: string; isEncrypted?: boolean; isLocked?: boolean }>,
  currentFileId: null as string | null
})

vi.mock('@/store/preferences', () => ({
  usePreferencesStore: () =>
    Object.assign(reactivePrefs, {
      SET_USER_PREFERENCE: mockDeps.setPreference
    })
}))

vi.mock('@/store/editor', () => ({
  useEditorStore: () => ({
    get tabs() {
      return reactiveEditor.tabs
    },
    get currentFile() {
      return reactiveEditor.tabs.find((t) => t.id === reactiveEditor.currentFileId) ?? null
    }
  })
}))

describe('BL-081 @inkiva/kernel blog draft plugin, safeStorage token store, BL-057 offline guard & IPC contracts', () => {
  let tmpDir: string

  beforeEach(() => {
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'inkiva-bl081-'))
    setActivePinia(createPinia())
    vi.clearAllMocks()
    mockDeps.prefs.blogPublishPluginEnabled = false
    mockDeps.prefs.blogPublishPlatform = 'devto'
    mockDeps.prefs.blogPublishEndpoint = 'https://dev.to/api/articles'
    mockDeps.prefs.blogPublishHashnodePubId = ''
    mockDeps.prefs.blockRemoteImages = false
    Object.assign(reactivePrefs, mockDeps.prefs)
    reactiveEditor.tabs = [
      {
        id: 'tab-1',
        pathname: '/ws/post.md',
        filename: 'post.md',
        markdown: '# Draft Post\n\nHello world.'
      }
    ]
    reactiveEditor.currentFileId = 'tab-1'
    mockDeps.writeRich.mockResolvedValue({ ok: true })
    mockDeps.saveDraftToken.mockResolvedValue({
      ok: true,
      encryptedWithSafeStorage: true,
      storageBackend: 'keychain',
      maskedHint: '••••5678'
    })
    mockDeps.clearDraftToken.mockResolvedValue({ ok: true })
    mockDeps.getDraftTokenStatus.mockResolvedValue({
      configured: false,
      encryptedWithSafeStorage: true,
      storageBackend: 'keychain'
    })
    mockDeps.pushDraft.mockResolvedValue({
      ok: true,
      platform: 'devto',
      draftUrl: 'https://dev.to/dashboard',
      draftOnly: true
    })

    const targetWindow = (globalThis.window ?? {}) as unknown as Record<string, unknown>
    targetWindow.electron = {
      clipboard: {
        writeText: vi.fn(),
        writeRich: mockDeps.writeRich
      },
      shell: {
        openExternal: vi.fn()
      }
    }
    targetWindow.blogPublish = {
      saveToken: mockDeps.saveDraftToken,
      clearToken: mockDeps.clearDraftToken,
      getTokenStatus: mockDeps.getDraftTokenStatus,
      pushDraft: mockDeps.pushDraft
    }
  })

  afterEach(() => {
    fs.rmSync(tmpDir, { recursive: true, force: true })
  })

  it('encrypts tokens with Electron safeStorage under userData only and refuses plaintext disk writes when unavailable', async() => {
    const { createBlogTokenStore } = await import('main_renderer/publishCopy/blogTokenStore')
    const storeFile = path.join(tmpDir, 'blog-publish-tokens-v1.json')
    const workspaceDir = path.join(tmpDir, 'user-workspace')
    fs.mkdirSync(workspaceDir, { recursive: true })

    let safeStorageAvailable = true
    const fakeSafeStorage = {
      isAsyncEncryptionAvailable: async() => safeStorageAvailable,
      encryptStringAsync: async(plain: string) => Buffer.from(`ENC:${plain}`, 'utf8'),
      decryptStringAsync: async(buf: Buffer) => {
        const text = buf.toString('utf8')
        return { shouldReEncrypt: false, result: text.replace(/^ENC:/, '') }
      },
      getSelectedStorageBackend: () => 'keychain'
    }

    const tokenStore = createBlogTokenStore({
      filePath: storeFile,
      safeStorage: fakeSafeStorage
    })

    const secretToken = 'ghp_super_secret_token_987654321'
    const saveRes = await tokenStore.saveToken('github-gist', secretToken)
    expect(saveRes.ok).toBe(true)
    expect(saveRes.encryptedWithSafeStorage).toBe(true)

    // Disk file must exist ONLY at storeFile (never in workspace) and contain NO plaintext token
    expect(fs.readdirSync(workspaceDir)).toEqual([])
    const rawDisk = fs.readFileSync(storeFile, 'utf8')
    expect(rawDisk).not.toContain(secretToken)
    expect(rawDisk).not.toContain('987654321')

    const status = await tokenStore.getTokenStatus('github-gist')
    expect(status.configured).toBe(true)
    expect(status.encryptedWithSafeStorage).toBe(true)
    expect(status.maskedHint).toBe('••••4321')
    expect(JSON.stringify(status)).not.toContain(secretToken)

    expect(await tokenStore.readToken('github-gist')).toBe(secretToken)

    // When OS safeStorage is unavailable, saving MUST fail and MUST NOT write plaintext to disk
    safeStorageAvailable = false
    const refused = await tokenStore.saveToken('devto', 'devto_plaintext_never_write')
    expect(refused.ok).toBe(false)
    expect(refused.code).toBe('SAFE_STORAGE_UNAVAILABLE')
    expect(refused.encryptedWithSafeStorage).toBe(false)
    expect(fs.readFileSync(storeFile, 'utf8')).not.toContain('devto_plaintext_never_write')

    await tokenStore.clearToken('github-gist')
    const afterClear = await tokenStore.getTokenStatus('github-gist')
    expect(afterClear.configured).toBe(false)
  })

  it('enforces BL-057 offline guard, plugin disabled gate, draft-only confirmation, and draft-only API payloads', async() => {
    const { pushBlogDraft } = await import('main_renderer/publishCopy/blogDraftPublisher')
    const fetchCalls: Array<{ url: string; init: RequestInit }> = []
    const mockFetch = vi.fn(async(url: string, init: RequestInit = {}) => {
      fetchCalls.push({ url: String(url), init })
      return new Response(
        JSON.stringify({
          id: '101',
          url: 'https://dev.to/author/draft-101',
          html_url: 'https://gist.github.com/user/gist-1',
          posts: [{ url: 'https://demo.ghost.io/p/uuid/' }],
          data: { createDraft: { draft: { id: 'hn-1', slug: 'draft-1' } } }
        }),
        { status: 200, headers: { 'content-type': 'application/json' } }
      )
    })

    // 1. Plugin disabled -> blocked with 0 fetch calls
    const disabledRes = await pushBlogDraft(
      {
        platform: 'devto',
        endpoint: 'https://dev.to/api/articles',
        title: 'Hello',
        markdown: '# Hello',
        visibilityConfirmDraftOnly: true
      },
      {
        pluginEnabled: false,
        offlineMode: false,
        readToken: async() => 'tok-123',
        fetchImpl: mockFetch as unknown as typeof fetch
      }
    )
    expect(disabledRes.ok).toBe(false)
    expect(disabledRes.code).toBe('PLUGIN_DISABLED')
    expect(fetchCalls).toHaveLength(0)

    // 2. BL-057 offline mode active -> blocked with 0 fetch calls
    const offlineRes = await pushBlogDraft(
      {
        platform: 'devto',
        endpoint: 'https://dev.to/api/articles',
        title: 'Hello',
        markdown: '# Hello',
        visibilityConfirmDraftOnly: true
      },
      {
        pluginEnabled: true,
        offlineMode: true,
        readToken: async() => 'tok-123',
        fetchImpl: mockFetch as unknown as typeof fetch
      }
    )
    expect(offlineRes.ok).toBe(false)
    expect(offlineRes.code).toBe('OFFLINE_BLOCKED')
    expect(fetchCalls).toHaveLength(0)

    // 3. Missing explicit draft-only confirmation -> blocked
    const unconfirmed = await pushBlogDraft(
      {
        platform: 'devto',
        endpoint: 'https://dev.to/api/articles',
        title: 'Hello',
        markdown: '# Hello',
        visibilityConfirmDraftOnly: false as unknown as true
      },
      {
        pluginEnabled: true,
        offlineMode: false,
        readToken: async() => 'tok-123',
        fetchImpl: mockFetch as unknown as typeof fetch
      }
    )
    expect(unconfirmed.ok).toBe(false)
    expect(unconfirmed.code).toBe('DRAFT_CONFIRM_REQUIRED')

    // 4. SSRF private/metadata IP URL -> blocked
    const ssrfRes = await pushBlogDraft(
      {
        platform: 'ghost',
        endpoint: 'http://169.254.169.254/latest/meta-data',
        title: 'Hello',
        markdown: '# Hello',
        visibilityConfirmDraftOnly: true
      },
      {
        pluginEnabled: true,
        offlineMode: false,
        readToken: async() => 'tok-123',
        fetchImpl: mockFetch as unknown as typeof fetch
      }
    )
    expect(ssrfRes.ok).toBe(false)
    expect(ssrfRes.code).toBe('INVALID_URL')
    expect(fetchCalls).toHaveLength(0)

    // 5. Dev.to pushes STRICTLY published: false
    const devtoRes = await pushBlogDraft(
      {
        platform: 'devto',
        endpoint: 'https://dev.to/api/articles',
        title: 'Inkiva Draft',
        markdown: '# Inkiva Draft\n\nBody',
        tags: ['markdown', 'writing'],
        visibilityConfirmDraftOnly: true
      },
      {
        pluginEnabled: true,
        offlineMode: false,
        readToken: async() => 'devto_secret_xyz',
        lookup: async() => [{ address: '93.184.216.34', family: 4 }],
        fetchImpl: mockFetch as unknown as typeof fetch
      }
    )
    expect(devtoRes.ok).toBe(true)
    expect(devtoRes.draftOnly).toBe(true)
    const devtoBody = JSON.parse(String(fetchCalls[0]?.init.body)) as {
      article: { published: boolean }
    }
    expect(devtoBody.article.published).toBe(false)

    // 6. GitHub Gist pushes STRICTLY public: false
    const gistRes = await pushBlogDraft(
      {
        platform: 'github-gist',
        endpoint: 'https://api.github.com/gists',
        title: 'Inkiva Gist',
        markdown: '# Gist',
        visibilityConfirmDraftOnly: true
      },
      {
        pluginEnabled: true,
        offlineMode: false,
        readToken: async() => 'ghp_secret_abc',
        lookup: async() => [{ address: '140.82.121.6', family: 4 }],
        fetchImpl: mockFetch as unknown as typeof fetch
      }
    )
    expect(gistRes.ok).toBe(true)
    const gistBody = JSON.parse(String(fetchCalls[1]?.init.body)) as { public: boolean }
    expect(gistBody.public).toBe(false)

    // 7. Ghost pushes STRICTLY status: 'draft'
    const ghostRes = await pushBlogDraft(
      {
        platform: 'ghost',
        endpoint: 'https://blog.example.com',
        title: 'Ghost Draft',
        markdown: '# Ghost',
        html: '<h1>Ghost</h1>',
        visibilityConfirmDraftOnly: true
      },
      {
        pluginEnabled: true,
        offlineMode: false,
        readToken: async() => 'ghost_token_raw',
        lookup: async() => [{ address: '93.184.216.34', family: 4 }],
        fetchImpl: mockFetch as unknown as typeof fetch
      }
    )
    expect(ghostRes.ok).toBe(true)
    const ghostBody = JSON.parse(String(fetchCalls[2]?.init.body)) as {
      posts: Array<{ status: string }>
    }
    expect(ghostBody.posts[0]?.status).toBe('draft')

    // 8. Hashnode pushes STRICTLY createDraft mutation (never publishPost)
    const hashnodeRes = await pushBlogDraft(
      {
        platform: 'hashnode',
        endpoint: 'https://gql.hashnode.com',
        title: 'Hashnode Draft',
        markdown: '# Hashnode',
        publicationId: 'pub-123',
        visibilityConfirmDraftOnly: true
      },
      {
        pluginEnabled: true,
        offlineMode: false,
        readToken: async() => 'hn_secret_token',
        lookup: async() => [{ address: '93.184.216.34', family: 4 }],
        fetchImpl: mockFetch as unknown as typeof fetch
      }
    )
    expect(hashnodeRes.ok).toBe(true)
    const hashnodeBody = JSON.parse(String(fetchCalls[3]?.init.body)) as { query: string }
    expect(hashnodeBody.query).toContain('createDraft')
    expect(hashnodeBody.query).not.toContain('publishPost')
  })

  it('registers blogPublishPlugin inside @inkiva/kernel only when enabled and bridges IPC payloads clone-safely', async() => {
    const { Context } = await import('@inkiva/kernel')
    const { createDeliveryTargetRegistry } = await import(
      '@shared/publishCopy/deliveryAdapters'
    )
    const {
      BLOG_PUBLISH_SERVICE_NAME,
      blogPublishPlugin
    } = await import('@shared/plugins/blogPublish')
    const { toPlainBlogDraftPushRequest } = await import('@shared/types/publishCopy')
    const { usePublishCopyStore } = await import('@/store/publishCopy')

    const registry = createDeliveryTargetRegistry()
    const ctx = new Context()
    const disposePlugin = ctx.plugin(blogPublishPlugin, {
      registry,
      platform: 'devto',
      isOffline: () => false,
      pushDraft: async(req) => ({
        ok: true,
        platform: req.platform,
        draftUrl: 'https://dev.to/drafts/1',
        draftOnly: true
      })
    })

    expect(ctx.has(BLOG_PUBLISH_SERVICE_NAME)).toBe(true)
    expect(registry.get('blog-draft-devto')?.category).toBe('article')

    disposePlugin.dispose()
    expect(registry.get('blog-draft-devto')).toBeUndefined()

    // Ensure IPC payload sanitizer produces 100% structuredClone-safe plain objects
    const reactiveLike = {
      platform: 'devto' as const,
      endpoint: 'https://dev.to/api/articles',
      title: 'T',
      markdown: '# T',
      tags: ['a', 'b'],
      visibilityConfirmDraftOnly: true as const
    }
    expect(() => structuredClone(toPlainBlogDraftPushRequest(reactiveLike))).not.toThrow()

    // Store stays disabled by default
    const store = usePublishCopyStore()
    store.syncKernelPlugin()
    expect(store.pluginActive).toBe(false)

    // Locked encrypted document must refuse rich copy
    reactiveEditor.tabs = [
      {
        id: 'enc-tab',
        pathname: '/ws/secret.md',
        markdown: '',
        isEncrypted: true,
        isLocked: true
      }
    ]
    reactiveEditor.currentFileId = 'enc-tab'
    const lockedCopy = await store.copyRichTextForPlatform('wechat')
    expect(lockedCopy.ok).toBe(false)
    expect(mockDeps.writeRich).not.toHaveBeenCalled()

    // Enabling plugin activates kernel adapter; BL-057 offline blocks draft push; normal unlocked doc pushes draft-only
    reactiveEditor.tabs = [
      {
        id: 'tab-1',
        pathname: '/ws/post.md',
        filename: 'post.md',
        markdown: '# Shipping Post\n\nReady for draft review.'
      }
    ]
    reactiveEditor.currentFileId = 'tab-1'
    reactivePrefs.blogPublishPluginEnabled = true
    store.syncKernelPlugin()
    expect(store.pluginActive).toBe(true)

    reactivePrefs.blockRemoteImages = true
    const blockedPush = await store.confirmAndPushDraft()
    expect(blockedPush.ok).toBe(false)
    expect(blockedPush.code).toBe('OFFLINE_BLOCKED')
    expect(mockDeps.pushDraft).not.toHaveBeenCalled()

    reactivePrefs.blockRemoteImages = false
    const draftOk = await store.confirmAndPushDraft()
    expect(draftOk.ok).toBe(true)
    expect(draftOk.url).toBe('https://dev.to/dashboard')
    expect(mockDeps.pushDraft).toHaveBeenCalledWith(
      expect.objectContaining({
        platform: 'devto',
        title: 'Shipping Post',
        visibilityConfirmDraftOnly: true
      })
    )
  })

  it('closes typed IPC invoke contracts across publishCopy channels', async() => {
    const { PUBLISH_COPY_CHANNELS } = await import('@shared/types/publishCopy')
    type PushArgs = IpcInvokeChannels[typeof PUBLISH_COPY_CHANNELS.pushDraft]['args']
    type ClipArgs = IpcInvokeChannels[typeof PUBLISH_COPY_CHANNELS.writeRichClipboard]['args']

    const pushSample: PushArgs = [
      {
        platform: 'github-gist',
        endpoint: 'https://api.github.com/gists',
        title: 'Note',
        markdown: '# Note',
        visibilityConfirmDraftOnly: true
      }
    ]
    const clipSample: ClipArgs = [{ html: '<p>Hi</p>', text: 'Hi' }]

    expect(pushSample[0].visibilityConfirmDraftOnly).toBe(true)
    expect(clipSample[0].text).toBe('Hi')
    expect(PUBLISH_COPY_CHANNELS.pushDraft).toBe('mt::blog-publish::push-draft')
  })

  it('blocks pushing INKIVA-ENC-v1 encrypted envelopes to external blog APIs (R5-3-3)', async() => {
    const { pushBlogDraft } = await import('main_renderer/publishCopy/blogDraftPublisher')
    const readToken = vi.fn(async() => 'secret-token')
    const fetchImpl = vi.fn()
    const encMarkdown = [
      '-----BEGIN INKIVA ENCRYPTED DOCUMENT-----',
      'Version: INKIVA-ENC-v1',
      'Cipher: aes-256-gcm',
      'Payload: AAAA',
      '-----END INKIVA ENCRYPTED DOCUMENT-----'
    ].join('\n')

    const res = await pushBlogDraft(
      {
        platform: 'devto',
        endpoint: 'https://dev.to/api/articles',
        title: 'Secret Note',
        markdown: encMarkdown,
        visibilityConfirmDraftOnly: true
      },
      {
        pluginEnabled: true,
        offlineMode: false,
        readToken,
        fetchImpl: fetchImpl as unknown as typeof fetch,
        lookup: async() => [{ address: '151.101.1.69', family: 4 }]
      }
    )

    expect(res.ok).toBe(false)
    expect(res.code).toBe('INVALID_INPUT')
    expect(readToken).not.toHaveBeenCalled()
    expect(fetchImpl).not.toHaveBeenCalled()
  })
})
