import { describe, expect, it, vi } from 'vitest'
import path from 'node:path'

// Validate runtime IPC handlers without requiring native `ced` bindings in unit CI.
vi.mock('ced', () => ({ default: () => 'UTF-8' }))

describe('BatchReplace IPC contract and runtime payload validation (ARCH-02)', () => {
  it('registers strongly typed batch-replace channels in shared IPC types', async() => {
    const mod = await import('@shared/types/batchReplace')
    expect(mod.BATCH_REPLACE_CHANNELS).toEqual({
      validatePattern: 'mt::batch-replace::validate-pattern',
      preview: 'mt::batch-replace::preview',
      apply: 'mt::batch-replace::apply',
      cancel: 'mt::batch-replace::cancel'
    })
  })

  it('rejects untrusted malformed IPC payloads before reaching BatchReplaceEngine', async() => {
    const ipcMod = await import('main_renderer/batchReplace/ipcHandlers')
    const service = {
      validatePattern: vi.fn(() => ({ valid: true as const })),
      preview: vi.fn(async() => ({
        planId: 'plan-1',
        rootPath: path.resolve('docs'),
        patternValid: true,
        totalFilesScanned: 0,
        skippedScanFiles: 0,
        files: [],
        totalMatches: 0,
        warnings: []
      })),
      apply: vi.fn(async() => ({
        planId: 'plan-1',
        cancelledByShutdown: false,
        openTabUpdates: [],
        outcomes: [],
        updatedDiskCount: 0,
        updatedTabCount: 0,
        skippedCount: 0,
        failedCount: 0,
        cancelledCount: 0,
        totalAppliedMatches: 0
      })),
      cancel: vi.fn(() => false)
    }

    const handlers = ipcMod.createBatchReplaceHandlers(service, 42)
    expect(() => handlers.validatePattern({ query: 123, replacement: 'x' })).toThrow(TypeError)
    await expect(handlers.preview({ rootPath: 'relative/path', options: { query: 'a', replacement: 'b' } })).rejects.toThrow(TypeError)
    await expect(handlers.apply({ planId: '' })).rejects.toThrow(TypeError)
    await expect(handlers.apply({ plan: null })).rejects.toThrow(TypeError)

    const rootPath = path.resolve('docs')
    await handlers.preview({ rootPath, options: { query: 'a', replacement: 'b' } })
    expect(service.preview).toHaveBeenCalledWith(
      expect.objectContaining({ rootPath }),
      42
    )

    await handlers.apply({ planId: 'plan-1', selections: [] })
    expect(service.apply).toHaveBeenCalledWith(
      expect.objectContaining({ planId: 'plan-1', selections: [] }),
      42
    )
  })
})
