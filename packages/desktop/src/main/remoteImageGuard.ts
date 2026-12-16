export interface RemoteImageRequestCheckInput {
  url: string
  resourceType?: string
  pageUrl?: string
  blockRemoteImages: boolean
  isTemporarilyAllowed: boolean
}

export interface RemoteImageWebRequestLike {
  onBeforeRequest: (
    cb: (
      details: { webContentsId?: number, url: string, resourceType?: string },
      callback: (response: { cancel: boolean }) => void
    ) => void
  ) => void
}

export interface RemoteImageSessionLike {
  webRequest: RemoteImageWebRequestLike
}

export interface RemoteImageGuardOptions {
  getBlockRemoteImages: () => boolean
  getPageUrl?: (webContentsId: number) => string | undefined
}

export interface RemoteImageGuard {
  attachToSession: (sessionLike: RemoteImageSessionLike) => void
  setActiveTab: (webContentsId: number, tabId: string | null) => void
  setTabAllowed: (webContentsId: number, tabId: string, allowed: boolean) => void
  revokeTab: (webContentsId: number, tabId: string) => void
  clearWebContents: (webContentsId: number) => void
  isTabAllowed: (webContentsId: number, tabId: string | null) => boolean
  shouldCancelRequest: (details: { webContentsId?: number, url: string, resourceType?: string }) => boolean
}

const isDevServerOrigin = (rawUrl: string): boolean => {
  try {
    const parsed = new URL(rawUrl)
    return (
      parsed.protocol === 'http:' &&
      (parsed.hostname === 'localhost' || parsed.hostname === '127.0.0.1')
    )
  } catch {
    return false
  }
}

export const shouldBlockRemoteImageRequest = (input: RemoteImageRequestCheckInput): boolean => {
  if (!input.blockRemoteImages || input.isTemporarilyAllowed) {
    return false
  }

  let parsedUrl: URL
  try {
    parsedUrl = new URL(input.url)
  } catch {
    return false
  }

  const protocol = parsedUrl.protocol.toLowerCase()
  if (protocol !== 'http:' && protocol !== 'https:') {
    return false
  }

  if (input.resourceType && input.resourceType !== 'image') {
    return false
  }

  if (input.pageUrl && isDevServerOrigin(input.pageUrl)) {
    try {
      if (new URL(input.pageUrl).origin === parsedUrl.origin) {
        return false
      }
    } catch {
      // Ignore malformed pageUrl and continue blocking.
    }
  }

  return true
}

export const createRemoteImageGuard = (options: RemoteImageGuardOptions): RemoteImageGuard => {
  const activeTabByWc = new Map<number, string | null>()
  const allowedTabsByWc = new Map<number, Set<string>>()

  const isTabAllowed = (webContentsId: number, tabId: string | null): boolean => {
    if (!tabId) return false
    return allowedTabsByWc.get(webContentsId)?.has(tabId) ?? false
  }

  const shouldCancelRequest = (details: {
    webContentsId?: number
    url: string
    resourceType?: string
  }): boolean => {
    const blockRemoteImages = options.getBlockRemoteImages()
    if (!blockRemoteImages) {
      return false
    }
    if (details.resourceType && details.resourceType !== 'image') {
      return false
    }

    const wcId = details.webContentsId
    const activeTabId = typeof wcId === 'number' ? (activeTabByWc.get(wcId) ?? null) : null
    const isTemporarilyAllowed =
      typeof wcId === 'number' ? isTabAllowed(wcId, activeTabId) : false

    return shouldBlockRemoteImageRequest({
      url: details.url,
      resourceType: details.resourceType,
      pageUrl: typeof wcId === 'number' ? options.getPageUrl?.(wcId) : undefined,
      blockRemoteImages,
      isTemporarilyAllowed
    })
  }

  return {
    attachToSession(sessionLike) {
      sessionLike.webRequest.onBeforeRequest((details, respond) => {
        respond({ cancel: shouldCancelRequest(details) })
      })
    },
    setActiveTab(webContentsId, tabId) {
      activeTabByWc.set(webContentsId, tabId)
    },
    setTabAllowed(webContentsId, tabId, allowed) {
      if (!tabId) return
      if (allowed) {
        let set = allowedTabsByWc.get(webContentsId)
        if (!set) {
          set = new Set<string>()
          allowedTabsByWc.set(webContentsId, set)
        }
        set.add(tabId)
      } else {
        allowedTabsByWc.get(webContentsId)?.delete(tabId)
      }
    },
    revokeTab(webContentsId, tabId) {
      allowedTabsByWc.get(webContentsId)?.delete(tabId)
      if (activeTabByWc.get(webContentsId) === tabId) {
        activeTabByWc.delete(webContentsId)
      }
    },
    clearWebContents(webContentsId) {
      activeTabByWc.delete(webContentsId)
      allowedTabsByWc.delete(webContentsId)
    },
    isTabAllowed,
    shouldCancelRequest
  }
}
