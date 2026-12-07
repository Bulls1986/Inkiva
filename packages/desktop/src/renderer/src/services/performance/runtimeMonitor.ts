import type { PerformanceSampleUnit } from '@shared/types/performance'
import {
  EventLoopLagTracker,
  LayoutPerformanceTracker,
  MemoryGrowthTracker,
  ScrollFpsTracker
} from './runtimeSignals'
import type {
  RendererPerformanceContext,
  RendererPerformanceObserverCallback,
  RendererPerformanceObserverConstructor,
  RendererPerformanceObserverLike,
  RendererPerformanceRecorder
} from './renderer'

export type RuntimePerformanceRecorder = Pick<
  RendererPerformanceRecorder,
  'enabled' | 'recordSample'
> & {
  longTaskObserverAvailable?: boolean
}

export interface RuntimePerformanceMemory {
  usedJSHeapSize?: number
  totalJSHeapSize?: number
}

export interface RuntimePerformanceClock {
  now: () => number
  memory?: RuntimePerformanceMemory
}

export interface RuntimeFrameSample {
  timestamp: number
  duration: number
  forcedReflows: number
  longTaskObserverAvailable: boolean
}

export interface RuntimePerformanceMonitorOptions {
  recorder: RuntimePerformanceRecorder
  performance?: RuntimePerformanceClock
  performanceObserver?: RendererPerformanceObserverConstructor | null
  requestAnimationFrame?: (callback: (timestamp: number) => void) => number
  cancelAnimationFrame?: (handle: number) => void
  setInterval?: (callback: () => void, delayMs: number) => ReturnType<typeof setInterval>
  clearInterval?: (timer: ReturnType<typeof setInterval>) => void
  setTimeout?: (callback: () => void, delayMs: number) => ReturnType<typeof setTimeout>
  clearTimeout?: (timer: ReturnType<typeof setTimeout>) => void
  memorySampleIntervalMs?: number
  eventLoopSampleIntervalMs?: number
  memoryWindowSize?: number
  frameSampleSink?: (sample: RuntimeFrameSample) => void
}

const INPUT_EVENT_NAMES = new Set([
  'beforeinput',
  'compositionend',
  'input',
  'keydown',
  'keyup',
  'paste'
])

const isFiniteNonNegative = (value: unknown): value is number =>
  typeof value === 'number' && Number.isFinite(value) && value >= 0

const readInputLatency = (entry: PerformanceEntry): number | undefined => {
  const timing = entry as PerformanceEntry & { processingStart?: unknown }
  if (isFiniteNonNegative(timing.processingStart) && timing.processingStart >= entry.startTime) {
    return timing.processingStart - entry.startTime
  }
  return isFiniteNonNegative(entry.duration) ? entry.duration : undefined
}

const getDefaultClock = (): RuntimePerformanceClock | undefined => {
  const candidate = (
    globalThis as typeof globalThis & {
      performance?: RuntimePerformanceClock
    }
  ).performance
  return candidate && typeof candidate.now === 'function' ? candidate : undefined
}

const getDefaultObserver = (): RendererPerformanceObserverConstructor | undefined => {
  const candidate = (
    globalThis as typeof globalThis & {
      PerformanceObserver?: unknown
    }
  ).PerformanceObserver
  return typeof candidate === 'function'
    ? (candidate as RendererPerformanceObserverConstructor)
    : undefined
}

const getDefaultRequestAnimationFrame = ():
  | ((callback: (timestamp: number) => void) => number)
  | undefined => {
  const candidate = (
    globalThis as typeof globalThis & {
      requestAnimationFrame?: (callback: (timestamp: number) => void) => number
    }
  ).requestAnimationFrame
  return typeof candidate === 'function' ? candidate.bind(globalThis) : undefined
}

const getDefaultCancelAnimationFrame = (): ((handle: number) => void) | undefined => {
  const candidate = (
    globalThis as typeof globalThis & {
      cancelAnimationFrame?: (handle: number) => void
    }
  ).cancelAnimationFrame
  return typeof candidate === 'function' ? candidate.bind(globalThis) : undefined
}

export class RuntimePerformanceMonitor {
  private readonly recorder: RuntimePerformanceRecorder
  private readonly performance?: RuntimePerformanceClock
  private readonly observerConstructor?: RendererPerformanceObserverConstructor
  private readonly requestAnimationFrame?: (callback: (timestamp: number) => void) => number
  private readonly cancelAnimationFrame?: (handle: number) => void
  private readonly setInterval: (
    callback: () => void,
    delayMs: number
  ) => ReturnType<typeof setInterval>

  private readonly clearInterval: (timer: ReturnType<typeof setInterval>) => void

  private readonly memorySampleIntervalMs: number
  private readonly eventLoopSampleIntervalMs: number
  private readonly frameSampleSink?: (sample: RuntimeFrameSample) => void
  private readonly setTimer: (
    callback: () => void,
    delayMs: number
  ) => ReturnType<typeof setTimeout>

  private readonly clearTimer: (timer: ReturnType<typeof setTimeout>) => void

  private readonly eventLoopLagTracker: EventLoopLagTracker
  private readonly memoryGrowthTracker: MemoryGrowthTracker
  private readonly scrollFpsTracker = new ScrollFpsTracker()
  private readonly layoutTracker = new LayoutPerformanceTracker()
  private readonly observers: RendererPerformanceObserverLike[] = []
  private started = false
  private disposed = false
  private frameHandle: number | null = null
  private lastFrameTimestamp: number | undefined
  private memoryTimer: ReturnType<typeof setInterval> | null = null
  private eventLoopTimer: ReturnType<typeof setTimeout> | null = null
  private scrollFrameHandle: number | null = null
  private scrollActive = false

  constructor(options: RuntimePerformanceMonitorOptions) {
    this.recorder = options.recorder
    this.performance = options.performance ?? getDefaultClock()
    this.observerConstructor =
      options.performanceObserver === undefined
        ? getDefaultObserver()
        : (options.performanceObserver ?? undefined)
    this.requestAnimationFrame = options.requestAnimationFrame ?? getDefaultRequestAnimationFrame()
    this.cancelAnimationFrame = options.cancelAnimationFrame ?? getDefaultCancelAnimationFrame()
    this.setInterval =
      options.setInterval ?? ((callback, delayMs) => setInterval(callback, delayMs))
    this.clearInterval = options.clearInterval ?? ((timer) => clearInterval(timer))
    this.setTimer = options.setTimeout ?? ((callback, delayMs) => setTimeout(callback, delayMs))
    this.clearTimer = options.clearTimeout ?? ((timer) => clearTimeout(timer))
    this.memorySampleIntervalMs = Math.max(250, Math.floor(options.memorySampleIntervalMs ?? 1_000))
    this.eventLoopSampleIntervalMs = Math.max(
      1,
      Math.floor(options.eventLoopSampleIntervalMs ?? 16)
    )
    this.frameSampleSink = options.frameSampleSink
    this.eventLoopLagTracker = new EventLoopLagTracker(this.eventLoopSampleIntervalMs)
    this.memoryGrowthTracker = new MemoryGrowthTracker({ windowSize: options.memoryWindowSize })
  }

  start(): void {
    if (this.started || this.disposed || !this.recorder.enabled) return
    this.started = true
    this.installInputObserver()
    this.installGcObserver()
    this.startFrameSampling()
    this.startEventLoopSampling()
    this.memoryTimer = this.setInterval(() => this.sampleMemory(), this.memorySampleIntervalMs)
  }

  dispose(): void {
    if (this.disposed) return
    this.disposed = true
    if (this.frameHandle !== null) {
      this.cancelAnimationFrame?.(this.frameHandle)
      this.frameHandle = null
    }
    if (this.memoryTimer !== null) {
      this.clearInterval(this.memoryTimer)
      this.memoryTimer = null
    }
    if (this.eventLoopTimer !== null) {
      this.clearTimer(this.eventLoopTimer)
      this.eventLoopTimer = null
    }
    if (this.scrollFrameHandle !== null) {
      this.cancelAnimationFrame?.(this.scrollFrameHandle)
      this.scrollFrameHandle = null
    }
    this.scrollActive = false
    this.eventLoopLagTracker.reset()
    this.scrollFpsTracker.reset()
    this.layoutTracker.reset()
    for (const observer of this.observers) {
      try {
        observer.disconnect()
      } catch {
        // Performance cleanup must never affect the editor.
      }
    }
    this.observers.length = 0
  }

  markDomWrite(): void {
    if (!this.started || this.disposed) return
    this.layoutTracker.markDomWrite()
  }

  markLayoutRead(): void {
    if (!this.started || this.disposed) return
    this.layoutTracker.markLayoutRead()
  }

  beginScroll(): void {
    if (!this.started || this.disposed || this.scrollActive) return
    const now = this.performance?.now()
    if (now === undefined || !Number.isFinite(now)) return

    this.scrollActive = true
    this.scrollFpsTracker.begin(now)
    this.scheduleScrollFrame()
  }

  endScroll(): void {
    if (!this.scrollActive) return
    this.scrollActive = false
    if (this.scrollFrameHandle !== null) {
      this.cancelAnimationFrame?.(this.scrollFrameHandle)
      this.scrollFrameHandle = null
    }

    const now = this.performance?.now()
    const fps = now === undefined ? undefined : this.scrollFpsTracker.end(now)
    if (fps !== undefined) {
      this.record('core.scroll.fps', 'count', fps, { phase: 'editor' })
    }
  }

  private startEventLoopSampling(): void {
    const sample = (): void => {
      this.eventLoopTimer = null
      if (this.disposed) return

      const now = this.performance?.now()
      if (now !== undefined) {
        const lag = this.eventLoopLagTracker.observe(now)
        if (lag !== undefined) {
          this.record('core.main.block', 'ms', lag, { phase: 'editor' })
        }
      }
      this.eventLoopTimer = this.setTimer(sample, this.eventLoopSampleIntervalMs)
    }

    this.eventLoopTimer = this.setTimer(sample, this.eventLoopSampleIntervalMs)
  }

  private scheduleScrollFrame(): void {
    if (!this.requestAnimationFrame || this.scrollFrameHandle !== null) return

    this.scrollFrameHandle = this.requestAnimationFrame((timestamp) => {
      this.scrollFrameHandle = null
      if (this.disposed || !this.scrollActive) return
      this.scrollFpsTracker.frame(timestamp)
      this.scheduleScrollFrame()
    })
  }

  private installInputObserver(): void {
    this.installObserver(
      'event',
      { type: 'event', buffered: true, durationThreshold: 0 } as PerformanceObserverInit,
      (entry) => {
        if (entry.entryType !== 'event' || !INPUT_EVENT_NAMES.has(entry.name)) return
        const latency = readInputLatency(entry)
        if (latency === undefined) return
        this.record('core.input.latency', 'ms', latency, {
          phase: 'editor',
          metadata: { eventName: entry.name }
        })
      }
    )
  }

  private installGcObserver(): void {
    this.installObserver(
      'gc',
      { type: 'gc', buffered: true } as PerformanceObserverInit,
      (entry) => {
        if (entry.entryType !== 'gc' || !isFiniteNonNegative(entry.duration)) return
        const context: RendererPerformanceContext = {
          phase: 'memory',
          metadata: { gcName: entry.name }
        }
        this.record('core.gc.stall', 'ms', entry.duration, context)
        if (entry.duration > 50) this.record('core.gc.over50', 'count', 1, context)
      }
    )
  }

  private installObserver(
    type: string,
    options: PerformanceObserverInit,
    handle: (entry: PerformanceEntry) => void
  ): void {
    const ObserverCtor = this.observerConstructor
    if (!ObserverCtor) return

    const callback: RendererPerformanceObserverCallback = (list) => {
      if (this.disposed) return
      let entries: PerformanceEntry[]
      try {
        entries = list.getEntries()
      } catch {
        return
      }
      for (const entry of entries) handle(entry)
    }

    let observer: RendererPerformanceObserverLike | undefined
    try {
      observer = new ObserverCtor(callback)
      observer.observe(options)
      this.observers.push(observer)
      return
    } catch {
      try {
        observer?.disconnect()
      } catch {
        // Ignore a partially initialized observer.
      }
    }

    try {
      observer = new ObserverCtor(callback)
      observer.observe({ entryTypes: [type] })
      this.observers.push(observer)
    } catch {
      try {
        observer?.disconnect()
      } catch {
        // Ignore unsupported performance entry types.
      }
    }
  }

  private startFrameSampling(): void {
    const requestAnimationFrame = this.requestAnimationFrame
    if (!requestAnimationFrame) return

    const sampleFrame = (timestamp: number) => {
      if (this.disposed) return
      if (this.lastFrameTimestamp !== undefined) {
        const duration = Math.max(0, timestamp - this.lastFrameTimestamp)
        const forcedReflows = this.layoutTracker.consumeForcedReflows()
        if (this.frameSampleSink) {
          this.frameSampleSink({
            timestamp,
            duration,
            forcedReflows,
            longTaskObserverAvailable: this.recorder.longTaskObserverAvailable === true
          })
        } else {
          this.record('core.frame.duration', 'ms', duration, { phase: 'editor' })
          this.record('core.frame.over16_7', 'ratio', duration > 16.7 ? 1 : 0, { phase: 'editor' })
          this.record('core.frame.over33', 'ratio', duration > 33 ? 1 : 0, { phase: 'editor' })
          this.record('core.forcedReflow', 'count', forcedReflows, { phase: 'editor' })
          this.record(
            'core.interactive.longTaskObserver',
            'count',
            this.recorder.longTaskObserverAvailable === true ? 1 : 0,
            { phase: 'editor' }
          )
          this.record('core.interactive.longTask', 'count', 0, { phase: 'editor' })
          this.record('core.gc.over50', 'count', 0, { phase: 'memory' })
        }
      }
      this.lastFrameTimestamp = timestamp
      this.frameHandle = requestAnimationFrame(sampleFrame)
    }

    this.frameHandle = requestAnimationFrame(sampleFrame)
  }

  private sampleMemory(): void {
    const memory = this.performance?.memory
    if (!memory) return
    if (isFiniteNonNegative(memory.usedJSHeapSize)) {
      this.record('memory.renderer.usedHeap', 'bytes', memory.usedJSHeapSize, { phase: 'memory' })
    }
    if (isFiniteNonNegative(memory.totalJSHeapSize)) {
      this.record('memory.renderer.totalHeap', 'bytes', memory.totalJSHeapSize, { phase: 'memory' })
    }

    if (isFiniteNonNegative(memory.usedJSHeapSize)) {
      const growth = this.memoryGrowthTracker.observe(memory.usedJSHeapSize)
      if (growth.ready && growth.growthRatio !== undefined) {
        // Isolate 250 ms un-GC'd runtime rolling observations from the active
        // post-GC leak-gate series (`memory.heapGrowth50` / `memory.heapLinearGrowth`)
        // so background telemetry never contaminates fast-gate threshold evaluation (#234).
        this.record('memory.runtime.heapGrowth50', 'ratio', Math.max(0, growth.growthRatio), {
          phase: 'memory'
        })
        this.record('memory.runtime.heapLinearGrowth', 'count', growth.linearGrowth ? 1 : 0, {
          phase: 'memory'
        })
      }
    }
  }

  private record(
    metric: string,
    unit: PerformanceSampleUnit,
    value: number,
    context: RendererPerformanceContext
  ): void {
    if (this.disposed) return
    this.recorder.recordSample(metric, unit, value, context)
  }
}
