import type { ElectronApplication, Page } from 'playwright'
import { describe, expect, it, vi } from 'vitest'

vi.mock('../../e2e/helpers', () => ({
  placeCaretInEditor: vi.fn(async() => {}),
  sendIpcFromRenderer: vi.fn(async() => {}),
  sendIpcToRenderer: vi.fn(async() => {})
}))

import {
  collectMemoryLeakCycleSamples,
  createRendererHeapSampler
} from '../../e2e/performanceMemory'

const createMockSamplerPage = (heapValues: number[]) => {
  const events: string[] = []
  let readIndex = 0

  const client = {
    send: vi.fn(async(method: string) => {
      events.push(method)
      if (method === 'Runtime.getHeapUsage') {
        const value = heapValues[Math.min(readIndex, heapValues.length - 1)] ?? 0
        readIndex += 1
        return { usedSize: value }
      }
      return {}
    }),
    detach: vi.fn(async() => {
      events.push('cdp.detach')
    })
  }

  const page = {
    context: () => ({
      newCDPSession: vi.fn(async() => client)
    }),
    evaluate: vi.fn(async(fn: () => unknown) => {
      events.push('page.evaluate')
      // Execute inside jsdom when safe, otherwise just simulate the yield.
      if (typeof fn === 'function' && fn.toString().includes('requestAnimationFrame')) {
        return undefined
      }
      return undefined
    }),
    waitForFunction: vi.fn(async() => undefined),
    keyboard: {
      insertText: vi.fn(async(text: string) => {
        events.push(`cycle:${text}`)
      })
    },
    locator: vi.fn(() => ({
      nth: () => ({
        locator: () => ({
          click: vi.fn(async() => undefined)
        })
      })
    }))
  } as unknown as Page

  return { page, client, events }
}

const mockApp = {} as unknown as ElectronApplication

describe('performanceMemory sampling noise guards', () => {
  it('runs double HeapProfiler.collectGarbage with a macrotask/paint yield before Runtime.getHeapUsage', async() => {
    const { page, events } = createMockSamplerPage([1024])
    const sampler = await createRendererHeapSampler(page)

    const usedBytes = await sampler.sample()
    await sampler.dispose()

    expect(usedBytes).toBe(1024)
    expect(events).toEqual([
      'HeapProfiler.enable',
      'HeapProfiler.collectGarbage',
      'page.evaluate',
      'HeapProfiler.collectGarbage',
      'Runtime.getHeapUsage',
      'HeapProfiler.disable',
      'cdp.detach'
    ])
  })

  it('triggers one discarded compaction sample after warmup and before measured cycles', async() => {
    const { page, events } = createMockSamplerPage([9999, 2000, 2000])
    const recorded: Array<{ metric: string; unit: string; value: number }> = []

    const evaluation = await collectMemoryLeakCycleSamples({
      app: mockApp,
      page,
      firstPath: '/tmp/first.md',
      cyclePath: '/tmp/cycle.md',
      warmupCycleCount: 2,
      cycleCount: 2,
      recordHeapSamples: true,
      evaluationOptions: {
        shortWindowSize: 2,
        longWindowSize: 2
      },
      recordSample: async(metric, unit, value) => {
        recorded.push({ metric, unit, value })
      }
    })

    const afterWarmupIndex = events.indexOf('cycle:inkiva-memory-cycle-1')
    const firstMeasuredIndex = events.indexOf('cycle:inkiva-memory-cycle-2')
    const betweenWarmupAndMeasured = events.slice(afterWarmupIndex + 1, firstMeasuredIndex)

    expect(
      betweenWarmupAndMeasured.filter((entry) => entry === 'HeapProfiler.collectGarbage')
    ).toHaveLength(2)
    expect(
      betweenWarmupAndMeasured.filter((entry) => entry === 'Runtime.getHeapUsage')
    ).toHaveLength(1)

    const heapSamples = recorded.filter((entry) => entry.metric === 'memory.heapUsed')
    expect(heapSamples).toEqual([
      { metric: 'memory.heapUsed', unit: 'bytes', value: 2000 },
      { metric: 'memory.heapUsed', unit: 'bytes', value: 2000 }
    ])
    expect(evaluation.growth50Ratio).toBe(0)
    expect(evaluation.linearGrowth50).toBe(false)
  })

  it('skips the extra compaction sample when warmupCycleCount is zero', async() => {
    const { page, events } = createMockSamplerPage([2000, 2000])
    const recorded: Array<{ metric: string; value: number }> = []

    await collectMemoryLeakCycleSamples({
      app: mockApp,
      page,
      firstPath: '/tmp/first.md',
      cyclePath: '/tmp/cycle.md',
      warmupCycleCount: 0,
      cycleCount: 2,
      recordHeapSamples: true,
      evaluationOptions: {
        shortWindowSize: 2,
        longWindowSize: 2
      },
      recordSample: async(metric, _unit, value) => {
        recorded.push({ metric, value })
      }
    })

    expect(events.filter((entry) => entry === 'Runtime.getHeapUsage')).toHaveLength(2)
    expect(recorded.filter((entry) => entry.metric === 'memory.heapUsed')).toEqual([
      { metric: 'memory.heapUsed', value: 2000 },
      { metric: 'memory.heapUsed', value: 2000 }
    ])
  })

  it('invokes onTabDetached with measured cycle indices before closing the cycle tab', async() => {
    const { page, events } = createMockSamplerPage([2000, 2000, 2000])
    const detachedIndices: number[] = []

    await collectMemoryLeakCycleSamples({
      app: mockApp,
      page,
      firstPath: '/tmp/first.md',
      cyclePath: '/tmp/cycle.md',
      warmupCycleCount: 1,
      cycleCount: 2,
      evaluationOptions: {
        shortWindowSize: 2,
        longWindowSize: 2
      },
      onTabDetached: async(measuredIndex) => {
        detachedIndices.push(measuredIndex)
        events.push(`detached:${measuredIndex}`)
      },
      recordSample: async() => {}
    })

    expect(detachedIndices).toEqual([0, 1])
    expect(events.indexOf('detached:0')).toBeGreaterThan(events.indexOf('cycle:inkiva-memory-cycle-1'))
    expect(events.indexOf('detached:1')).toBeGreaterThan(events.indexOf('cycle:inkiva-memory-cycle-2'))
  })
})
