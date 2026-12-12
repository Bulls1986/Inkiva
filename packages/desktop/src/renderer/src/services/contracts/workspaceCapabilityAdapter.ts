import type { CapabilityBridge, WorkspaceMarkdownFileEntry } from '@shared/types/contracts'
import type { WorkspaceFileReadResult, WorkspaceMarkdownListResult } from '@shared/types/workspaceRead'
import { createCapabilityBridge } from './capabilityBridge'

export interface WorkspaceReadApiLike {
  listMarkdown(): Promise<WorkspaceMarkdownListResult>
  readFile(relativePath: string): Promise<WorkspaceFileReadResult>
}

export function createWorkspaceCapabilityAdapter(
  api?: WorkspaceReadApiLike,
  fallbackRoot?: () => string | null
): CapabilityBridge {
  let cachedRoot: string | null | undefined

  const getApi = (): WorkspaceReadApiLike | undefined => {
    if (api) return api
    if (typeof window !== 'undefined' && window.workspaceRead) {
      return window.workspaceRead
    }
    return undefined
  }

  return {
    async getWorkspaceRoot(): Promise<string | null> {
      if (cachedRoot !== undefined) {
        return cachedRoot
      }
      const resolvedApi = getApi()
      if (!resolvedApi) {
        return fallbackRoot ? fallbackRoot() : null
      }
      const res = await resolvedApi.listMarkdown()
      cachedRoot = res.workspaceRoot
      return cachedRoot ?? (fallbackRoot ? fallbackRoot() : null)
    },

    async listWorkspaceMarkdownFiles(): Promise<WorkspaceMarkdownFileEntry[]> {
      const resolvedApi = getApi()
      if (!resolvedApi) {
        return []
      }
      const res = await resolvedApi.listMarkdown()
      cachedRoot = res.workspaceRoot
      return res.files
    },

    async readWorkspaceFile(relativePath: string): Promise<WorkspaceFileReadResult> {
      const resolvedApi = getApi()
      if (!resolvedApi) {
        throw new Error('Workspace read bridge is not available')
      }
      return resolvedApi.readFile(relativePath)
    }
  }
}

export function createWorkspaceCapabilityBridge(
  api?: WorkspaceReadApiLike,
  fallbackRoot?: () => string | null
): CapabilityBridge {
  return createCapabilityBridge(createWorkspaceCapabilityAdapter(api, fallbackRoot))
}
