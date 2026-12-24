import type { Context, ForkHandle, Plugin } from './index'

export type ActivationEvent =
  | `onCommand:${string}`
  | `onView:${string}`
  | `onDocumentSyntax:${string}`
  | `onFileExtension:${string}`
  | '*'

export type LazyPluginState = 'idle' | 'activating' | 'active' | 'disposed'

export interface LazyPluginDescriptor<C = unknown> {
  readonly id: string
  readonly activationEvents: readonly ActivationEvent[]
  readonly load: () => Promise<Plugin<C>>
  readonly config?: C | (() => C)
  readonly idleDisposeMs?: number
  readonly isBusy?: () => boolean
}

export interface LazyPluginRegistryOptions {
  readonly sweepIntervalMs?: number
  readonly now?: () => number
}

export interface LazyPluginStats {
  readonly registered: number
  readonly idle: number
  readonly activating: number
  readonly active: number
  readonly disposed: number
  readonly totalActivations: number
  readonly totalIdleDisposals: number
}

interface Entry {
  d: LazyPluginDescriptor<unknown>
  state: LazyPluginState
  handle: ForkHandle | null
  inFlight: Promise<void> | null
  lastUsedAt: number
}

type Timer = { unref?: () => void }
type TimerHost = { setInterval?: (fn: () => void, ms: number) => Timer; clearInterval?: (t: Timer) => void }

const matches = (pat: ActivationEvent, ev: ActivationEvent): boolean =>
  pat === '*' || pat === ev || (pat.endsWith('*') && ev.startsWith(pat.slice(0, -1)))

export class LazyPluginRegistry {
  private readonly ctx: Context
  private readonly now: () => number
  private readonly sweepMs: number
  private readonly entries = new Map<string, Entry>()
  private timer: Timer | null = null
  private disposed = false
  private totalActivations = 0
  private totalIdleDisposals = 0

  constructor(ctx: Context, options: LazyPluginRegistryOptions = {}) {
    this.ctx = ctx
    this.now = options.now ?? (() => Date.now())
    this.sweepMs = options.sweepIntervalMs ?? 0
  }

  private ensureTimer(): void {
    const g = globalThis as unknown as TimerHost
    if (this.disposed || this.timer || this.sweepMs <= 0 || typeof g.setInterval !== 'function') return
    this.timer = g.setInterval(() => this.sweepIdle(), this.sweepMs)
    this.timer?.unref?.()
  }

  register<C = unknown>(descriptor: LazyPluginDescriptor<C>): () => void {
    if (this.disposed) return () => {}
    this.entries.get(descriptor.id)?.handle?.dispose()
    const e: Entry = {
      d: descriptor as LazyPluginDescriptor<unknown>,
      state: 'idle',
      handle: null,
      inFlight: null,
      lastUsedAt: this.now()
    }
    this.entries.set(descriptor.id, e)
    if (descriptor.idleDisposeMs !== undefined && descriptor.idleDisposeMs > 0) this.ensureTimer()
    return () => {
      if (this.entries.get(descriptor.id) !== e) return
      e.handle?.dispose()
      e.handle = null
      e.state = 'disposed'
      this.entries.delete(descriptor.id)
    }
  }

  async activate(id: string): Promise<void> {
    if (this.disposed) return
    const e = this.entries.get(id)
    if (!e) throw new Error(`[inkiva/kernel] Unknown lazy plugin: ${id}`)
    if (e.state === 'disposed') return
    if (e.state === 'active') {
      e.lastUsedAt = this.now()
      return
    }
    if (e.state === 'activating' && e.inFlight) return e.inFlight

    e.state = 'activating'
    const task = (async() => {
      try {
        const plugin = await e.d.load()
        if (this.disposed || e.state === 'disposed' || this.entries.get(id) !== e) return
        const cfg = typeof e.d.config === 'function' ? (e.d.config as () => unknown)() : e.d.config
        e.handle = this.ctx.plugin(plugin, cfg)
        e.state = 'active'
        e.lastUsedAt = this.now()
        this.totalActivations += 1
      } catch (err) {
        if (!this.disposed && e.state === 'activating') e.state = 'idle'
        throw err
      } finally {
        e.inFlight = null
      }
    })()
    e.inFlight = task
    return task
  }

  async activateByEvent(event: ActivationEvent): Promise<string[]> {
    if (this.disposed) return []
    const ids: string[] = []
    for (const [id, e] of this.entries) {
      if (e.state !== 'disposed' && e.d.activationEvents.some((p) => matches(p, event))) ids.push(id)
    }
    await Promise.all(ids.map((id) => this.activate(id)))
    return ids
  }

  touch(id: string): void {
    const e = this.entries.get(id)
    if (e?.state === 'active') e.lastUsedAt = this.now()
  }

  sweepIdle(now?: number): string[] {
    if (this.disposed) return []
    const cur = now ?? this.now()
    const out: string[] = []
    for (const [id, e] of this.entries) {
      const ttl = e.d.idleDisposeMs
      if (e.state !== 'active' || ttl === undefined || ttl <= 0 || cur - e.lastUsedAt < ttl || e.d.isBusy?.()) continue
      e.handle?.dispose()
      e.handle = null
      e.state = 'idle'
      this.totalIdleDisposals += 1
      out.push(id)
    }
    return out
  }

  getState(id: string): LazyPluginState | undefined {
    return this.entries.get(id)?.state
  }

  getStats(): LazyPluginStats {
    let idle = 0
    let activating = 0
    let active = 0
    let disposed = 0
    for (const e of this.entries.values()) {
      if (e.state === 'idle') idle++
      else if (e.state === 'activating') activating++
      else if (e.state === 'active') active++
      else disposed++
    }
    return {
      registered: this.entries.size,
      idle,
      activating,
      active,
      disposed,
      totalActivations: this.totalActivations,
      totalIdleDisposals: this.totalIdleDisposals
    }
  }

  dispose(): void {
    if (this.disposed) return
    this.disposed = true
    if (this.timer) {
      ;(globalThis as unknown as TimerHost).clearInterval?.(this.timer)
      this.timer = null
    }
    for (const e of this.entries.values()) {
      e.handle?.dispose()
      e.handle = null
      e.state = 'disposed'
    }
    this.entries.clear()
  }
}
