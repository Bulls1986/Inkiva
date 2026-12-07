import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { beforeEach, describe, expect, it, vi } from 'vitest'

const infoSpy = vi.fn()
const recordSampleSpy = vi.fn()

vi.mock('electron-log', () => ({
  default: { info: infoSpy, warn: vi.fn(), error: vi.fn() }
}))

const mockMainPerformance = {
  enabled: true,
  recordSample: recordSampleSpy
}

vi.mock('main_renderer/performance/runtime', () => ({
  mainPerformance: mockMainPerformance
}))

vi.mock('main_renderer/documentState/collapseStateService', () => ({
  getCollapseStateStore: () => ({ rekey: vi.fn(async() => undefined) })
}))

vi.mock('main_renderer/pdfPreview/imageDimensionService', () => ({
  rekeyImageDimensionsAfterVerifiedSave: vi.fn(async() => undefined)
}))

const { atomicWriteWithIdentityReceipt } = await import(
  '../../../src/main/filesystem/atomicSaveReceipt'
)
const { writeFile } = await import('../../../src/main/filesystem')

beforeEach(() => {
  vi.clearAllMocks()
})

describe('main save fsync segmented timing diagnostics', () => {
  it('records segmented inspect, atomicWriteFsync, postInspect, rekey, and total timings in atomicWriteWithIdentityReceipt', async() => {
    const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'inkiva-save-timings-'))
    const file = path.join(dir, 'doc.md')
    try {
      await fs.writeFile(file, '# Initial\n', 'utf8')
      const result = await atomicWriteWithIdentityReceipt({
        pathname: file,
        content: '# Updated\n',
        encoding: 'utf8'
      })

      expect(result.rekeyed).toBe(true)
      const { timings } = result.diagnostics
      expect(timings).toBeDefined()
      expect(timings.preInspectMs).toBeGreaterThanOrEqual(0)
      expect(timings.atomicWriteFsyncMs).toBeGreaterThanOrEqual(0)
      expect(timings.postInspectMs).toBeGreaterThanOrEqual(0)
      expect(timings.rekeyMs).toBeGreaterThanOrEqual(0)
      expect(timings.totalMs).toBeGreaterThanOrEqual(0)
    } finally {
      await fs.rm(dir, { recursive: true, force: true })
    }
  })

  it('logs segmented fsync timings and records save.main samples in writeFile when perf capture is enabled', async() => {
    const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'inkiva-writefile-timings-'))
    const file = path.join(dir, 'doc.md')
    try {
      await fs.writeFile(file, '# Initial\n', 'utf8')
      const writeResult = await writeFile(file, '# Saved\n', '.md', 'utf-8', 1)

      expect(writeResult.written).toBe(true)
      expect(recordSampleSpy).toHaveBeenCalledWith(
        'save.main.atomicWriteFsync',
        'ms',
        expect.any(Number),
        expect.objectContaining({ phase: 'save' })
      )
      expect(recordSampleSpy).toHaveBeenCalledWith(
        'save.main.total',
        'ms',
        expect.any(Number),
        expect.objectContaining({ phase: 'save' })
      )
      expect(infoSpy).toHaveBeenCalledWith(
        expect.stringContaining('[save-perf]'),
        expect.objectContaining({
          atomicWriteFsyncMs: expect.any(Number),
          queueWaitMs: expect.any(Number),
          totalMs: expect.any(Number)
        })
      )
    } finally {
      await fs.rm(dir, { recursive: true, force: true })
    }
  })

  it('skips main-process perf logging and sample emission when perf capture is disabled', async() => {
    const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'inkiva-writefile-quiet-'))
    const file = path.join(dir, 'doc.md')
    mockMainPerformance.enabled = false
    try {
      await fs.writeFile(file, '# Initial\n', 'utf8')
      const writeResult = await writeFile(file, '# Quiet Save\n', '.md', 'utf-8', 2)

      expect(writeResult.written).toBe(true)
      expect(recordSampleSpy).not.toHaveBeenCalled()
      expect(infoSpy).not.toHaveBeenCalled()
    } finally {
      mockMainPerformance.enabled = true
      await fs.rm(dir, { recursive: true, force: true })
    }
  })
})
