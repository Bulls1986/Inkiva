import type { CapabilityBridge, WorkspaceMarkdownFileEntry } from '@shared/types/contracts'

export const MAX_WORKSPACE_FILE_BYTES = 10 * 1024 * 1024

const WINDOWS_DRIVE_RE = /^[a-zA-Z]:/

export function assertRelativePathWithinRoot(
  rootPath: string,
  candidateRelativePath: string
): string {
  if (!rootPath || rootPath.includes('\0')) {
    throw new Error('Invalid workspace root path')
  }
  if (!candidateRelativePath || candidateRelativePath.includes('\0')) {
    throw new Error('Invalid relative path')
  }

  const normalized = candidateRelativePath.replace(/\\/g, '/').trim()
  if (!normalized || normalized.startsWith('/') || WINDOWS_DRIVE_RE.test(normalized)) {
    throw new Error(`Absolute path is not allowed: ${candidateRelativePath}`)
  }

  const segments = normalized.split('/')
  if (segments.some((seg) => seg === '..' || seg === '' || seg === '.')) {
    throw new Error(`Path traversal or empty segment is not allowed: ${candidateRelativePath}`)
  }

  return segments.join('/')
}

export function createCapabilityBridge(adapter: CapabilityBridge): CapabilityBridge {
  return {
    getWorkspaceRoot: () => adapter.getWorkspaceRoot(),

    async listWorkspaceMarkdownFiles(): Promise<WorkspaceMarkdownFileEntry[]> {
      const entries = await adapter.listWorkspaceMarkdownFiles()
      return entries.filter((entry) => entry.sizeBytes <= MAX_WORKSPACE_FILE_BYTES)
    },

    async readWorkspaceFile(
      relativePath: string
    ): Promise<{ relativePath: string; content: string }> {
      const root = await adapter.getWorkspaceRoot()
      if (!root) {
        throw new Error('Workspace root is not available')
      }
      const safeRelative = assertRelativePathWithinRoot(root, relativePath)
      return adapter.readWorkspaceFile(safeRelative)
    }
  }
}
