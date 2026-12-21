import fs from 'node:fs'
import path from 'node:path'
import { describe, expect, it } from 'vitest'

const FAST_GATE_SPEC_PATH = path.resolve(
  __dirname,
  '../../e2e/performance-fast-gate.spec.ts'
)

const extractBlock = (source: string, signature: string): string => {
  const start = source.indexOf(signature)
  if (start < 0) throw new Error(`Missing block: ${signature}`)
  const nextTopLevel = source.indexOf('\nconst ', start + signature.length)
  return nextTopLevel > start ? source.slice(start, nextTopLevel) : source.slice(start)
}

describe('performance-fast-gate probe contracts (#234 / #232 save.50k)', () => {
  const specSource = fs.readFileSync(FAST_GATE_SPEC_PATH, 'utf8')

  it('passes waitForDetachedDisposal: true when collectMemorySamples invokes collectMemoryLeakCycleSamples', () => {
    const collectMemoryBlock = extractBlock(specSource, 'const collectMemorySamples =')
    expect(collectMemoryBlock).toContain('collectMemoryLeakCycleSamples(')
    expect(collectMemoryBlock).toMatch(/waitForDetachedDisposal\s*:\s*true/)
  })

  it('warms up memory cycles with +10 headroom and records diagnostic heap samples', () => {
    const collectMemoryBlock = extractBlock(specSource, 'const collectMemorySamples =')
    expect(collectMemoryBlock).toMatch(/warmupCycleCount\s*:\s*FAST_MEMORY_WINDOW_SIZE\s*\+\s*10/)
    expect(collectMemoryBlock).toMatch(/recordHeapSamples\s*:\s*true/)
  })

  it('records measureManualSave immediately on mt::tab-saved without chaining SwiftShader rAF frames', () => {
    const manualSaveBlock = extractBlock(specSource, 'const measureManualSave =')
    expect(manualSaveBlock).toContain("ipcRenderer.on('mt::tab-saved'")
    expect(manualSaveBlock).not.toContain('requestAnimationFrame')
  })

  it('keeps double requestAnimationFrame paint settle inside measureFolderSearch and measureTabClick', () => {
    const folderSearchBlock = extractBlock(specSource, 'const measureFolderSearch =')
    const tabClickBlock = extractBlock(specSource, 'const measureTabClick =')
    expect((folderSearchBlock.match(/requestAnimationFrame\s*\(/g) ?? []).length).toBeGreaterThanOrEqual(2)
    expect((tabClickBlock.match(/requestAnimationFrame\s*\(/g) ?? []).length).toBeGreaterThanOrEqual(2)
  })
})
