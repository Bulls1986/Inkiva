import type {
  CodeBlockStatusRecordInput,
  CodeExecutionOutputsPort
} from './types'
import type { CodeRunBlockRecord, CodeRunLanguage } from '@shared/types/codeRun'
import type { CodeExecutionOutputEntry, Disposer } from '@shared/types/contracts'

export interface ManagedCodeExecutionOutputsRegistry extends CodeExecutionOutputsPort {
  setRunning(tabId: string, blockId: string, runId: string, language: CodeRunLanguage): void
  setOutput(tabId: string, blockId: string, input: CodeBlockStatusRecordInput): void
  getRecord(tabId: string, blockId: string): CodeRunBlockRecord | null
  listRecordsForTab(tabId: string): CodeRunBlockRecord[]
  toggleCollapsed(tabId: string, blockId: string): boolean
  clearBlock(tabId: string, blockId: string): void
  clearTab(tabId: string): void
  clearAll(): void
  onChange(listener: (tabId?: string) => void): Disposer
}

export function createCodeExecutionOutputsRegistry(): ManagedCodeExecutionOutputsRegistry {
  const byTab = new Map<string, Map<string, CodeRunBlockRecord>>()
  const listeners = new Set<(tabId?: string) => void>()

  const notify = (tabId?: string): void => {
    for (const listener of listeners) {
      try {
        listener(tabId)
      } catch {
        // Isolate subscriber errors so registry state remains consistent.
      }
    }
  }

  const getOrCreateTabMap = (tabId: string): Map<string, CodeRunBlockRecord> => {
    let tabMap = byTab.get(tabId)
    if (!tabMap) {
      tabMap = new Map<string, CodeRunBlockRecord>()
      byTab.set(tabId, tabMap)
    }
    return tabMap
  }

  return {
    getOutput(tabId: string, blockId: string): CodeExecutionOutputEntry | null {
      if (!tabId || !blockId) return null
      const record = byTab.get(tabId)?.get(blockId)
      if (!record || record.status === 'idle' || record.status === 'running') {
        return null
      }
      return {
        stdout: record.stdout,
        stderr: record.stderr,
        exitCode: record.exitCode,
        updatedAt: record.updatedAt
      }
    },

    getRecord(tabId: string, blockId: string): CodeRunBlockRecord | null {
      if (!tabId || !blockId) return null
      const record = byTab.get(tabId)?.get(blockId)
      return record ? { ...record } : null
    },

    listRecordsForTab(tabId: string): CodeRunBlockRecord[] {
      if (!tabId) return []
      const tabMap = byTab.get(tabId)
      if (!tabMap) return []
      return Array.from(tabMap.values(), (entry) => ({ ...entry }))
    },

    setRunning(tabId: string, blockId: string, runId: string, language: CodeRunLanguage): void {
      if (!tabId || !blockId) return
      const tabMap = getOrCreateTabMap(tabId)
      const prev = tabMap.get(blockId)
      tabMap.set(blockId, {
        runId,
        tabId,
        blockId,
        language,
        status: 'running',
        stdout: prev?.stdout ?? '',
        stderr: prev?.stderr ?? '',
        exitCode: prev?.exitCode ?? null,
        durationMs: 0,
        truncated: false,
        updatedAt: Date.now(),
        collapsed: false
      })
      notify(tabId)
    },

    setOutput(tabId: string, blockId: string, input: CodeBlockStatusRecordInput): void {
      if (!tabId || !blockId) return
      const tabMap = getOrCreateTabMap(tabId)
      const prev = tabMap.get(blockId)
      tabMap.set(blockId, {
        runId: input.runId ?? prev?.runId ?? '',
        tabId,
        blockId,
        language: input.language,
        status: input.status,
        stdout: input.stdout,
        stderr: input.stderr,
        exitCode: input.exitCode,
        durationMs: input.durationMs,
        truncated: input.truncated,
        errorCode: input.errorCode,
        message: input.message,
        updatedAt: input.updatedAt,
        collapsed: input.collapsed ?? prev?.collapsed ?? false
      })
      notify(tabId)
    },

    toggleCollapsed(tabId: string, blockId: string): boolean {
      const record = byTab.get(tabId)?.get(blockId)
      if (!record) return false
      record.collapsed = !record.collapsed
      notify(tabId)
      return record.collapsed
    },

    clearBlock(tabId: string, blockId: string): void {
      const tabMap = byTab.get(tabId)
      if (!tabMap || !tabMap.delete(blockId)) return
      if (tabMap.size === 0) {
        byTab.delete(tabId)
      }
      notify(tabId)
    },

    clearTab(tabId: string): void {
      if (!tabId || !byTab.delete(tabId)) return
      notify(tabId)
    },

    clearAll(): void {
      if (byTab.size === 0) return
      byTab.clear()
      notify()
    },

    onChange(listener: (tabId?: string) => void): Disposer {
      listeners.add(listener)
      return () => {
        listeners.delete(listener)
      }
    }
  }
}

export const codeExecutionOutputs = createCodeExecutionOutputsRegistry()
