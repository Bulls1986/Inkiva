export type Disposer = () => void
export type ErrorHandler = (error: unknown, source: string) => void

export interface PluginFunction<C = unknown> {
  (ctx: Context, config: C): void | Disposer
  inject?: readonly string[]
  name?: string
}

export interface ServiceConstructor<C = unknown> {
  new (ctx: Context, config: C): Service<C>
  inject?: readonly string[]
}

export type Plugin<C = unknown> = PluginFunction<C> | ServiceConstructor<C>

export interface ForkHandle {
  readonly scope: EffectScope
  dispose(): void
}

function isServiceConstructor<C>(plugin: Plugin<C>): plugin is ServiceConstructor<C> {
  return (
    typeof plugin === 'function' &&
    plugin.prototype != null &&
    plugin.prototype instanceof Service
  )
}

const defaultErrorHandler: ErrorHandler = (err, source) => {
  const g = globalThis as { console?: { error?: (...args: unknown[]) => void } }
  g.console?.error?.(`[inkiva/kernel] ${source}:`, err)
}

/**
 * Helper to attach required service dependencies to a plugin function.
 */
export function inject<C = unknown>(
  deps: readonly string[],
  plugin: PluginFunction<C>
): PluginFunction<C> {
  plugin.inject = [...deps]
  return plugin
}

/**
 * LIFO resource & child-scope lifecycle container.
 */
export class EffectScope {
  private readonly disposers: Disposer[] = []
  private readonly children = new Set<EffectScope>()
  private _disposed = false
  private readonly onError: ErrorHandler

  constructor(
    private readonly parent: EffectScope | null = null,
    onError?: ErrorHandler
  ) {
    this.onError =
      onError ??
      parent?.onError ??
      defaultErrorHandler
    parent?.children.add(this)
  }

  get disposed(): boolean {
    return this._disposed
  }

  effect(disposer: Disposer): Disposer {
    if (this._disposed) {
      try {
        disposer()
      } catch (err) {
        this.onError(err, 'effect(already-disposed)')
      }
      return () => {}
    }

    this.disposers.push(disposer)
    let active = true
    return () => {
      if (!active || this._disposed) return
      active = false
      const idx = this.disposers.lastIndexOf(disposer)
      if (idx !== -1) this.disposers.splice(idx, 1)
      try {
        disposer()
      } catch (err) {
        this.onError(err, 'effect(manual-dispose)')
      }
    }
  }

  fork(): EffectScope {
    if (this._disposed) {
      const dead = new EffectScope(null, this.onError)
      dead.dispose()
      return dead
    }
    return new EffectScope(this, this.onError)
  }

  dispose(): void {
    if (this._disposed) return
    this._disposed = true
    this.parent?.children.delete(this)

    // Dispose child scopes in LIFO order
    const childList = Array.from(this.children)
    for (let i = childList.length - 1; i >= 0; i--) {
      childList[i].dispose()
    }
    this.children.clear()

    // Run registered disposers in LIFO order, isolating errors
    while (this.disposers.length > 0) {
      const fn = this.disposers.pop()!
      try {
        fn()
      } catch (err) {
        this.onError(err, 'effect(dispose)')
      }
    }
  }
}

/**
 * Base class for kernel-managed services with automatic registration & cleanup.
 */
export abstract class Service<C = unknown> {
  static inject?: readonly string[]
  readonly ctx: Context
  readonly name: string
  protected readonly config: C

  constructor(ctx: Context, name: string, config: C) {
    this.ctx = ctx
    this.name = name
    this.config = config
  }

  start?(): void | Promise<void>
  stop?(): void | Promise<void>
}

interface ListenerEntry {
  fn: (...args: unknown[]) => unknown
  once: boolean
}

/**
 * Control-plane context managing services, plugins, events, and EffectScopes.
 * Never intended for keystroke, editing, or virtual-scroll hot paths.
 */
export class Context {
  readonly root: Context
  readonly parent: Context | null
  readonly scope: EffectScope
  private readonly registry: Map<string, unknown>
  private readonly listeners: Map<string, Set<ListenerEntry>>
  private readonly onError: ErrorHandler

  constructor(options: { onError?: ErrorHandler } = {}) {
    this.root = this
    this.parent = null
    this.onError =
      options.onError ??
      defaultErrorHandler
    this.scope = new EffectScope(null, this.onError)
    this.registry = new Map()
    this.listeners = new Map()
  }

  private createChild(scope: EffectScope): Context {
    const child = Object.create(Context.prototype) as Context
    Object.defineProperties(child, {
      root: { value: this.root, enumerable: true },
      parent: { value: this, enumerable: true },
      scope: { value: scope, enumerable: true },
      registry: { value: this.root.registry },
      listeners: { value: this.root.listeners },
      onError: { value: this.root.onError }
    })
    return child
  }

  reportError(error: unknown, source: string): void {
    this.onError(error, source)
  }

  effect(disposer: Disposer): Disposer {
    return this.scope.effect(disposer)
  }

  has(name: string): boolean {
    return this.registry.has(name)
  }

  get<T = unknown>(name: string): T | undefined {
    return this.registry.get(name) as T | undefined
  }

  provide(name: string, value: unknown): Disposer {
    this.registry.set(name, value)
    this.emit('internal/service', name, value)
    return this.effect(() => {
      if (this.registry.get(name) === value) {
        this.registry.delete(name)
        this.emit('internal/service', name, undefined)
      }
    })
  }

  on(event: string, listener: (...args: unknown[]) => unknown, once = false): Disposer {
    let set = this.listeners.get(event)
    if (!set) {
      set = new Set()
      this.listeners.set(event, set)
    }
    const entry: ListenerEntry = { fn: listener, once }
    set.add(entry)
    return this.effect(() => {
      set!.delete(entry)
      if (set!.size === 0) {
        this.listeners.delete(event)
      }
    })
  }

  once(event: string, listener: (...args: unknown[]) => unknown): Disposer {
    return this.on(event, listener, true)
  }

  emit(event: string, ...args: unknown[]): void {
    const set = this.listeners.get(event)
    if (!set || set.size === 0) return
    for (const entry of Array.from(set)) {
      if (entry.once) set.delete(entry)
      try {
        entry.fn(...args)
      } catch (err) {
        this.onError(err, `event(${event})`)
      }
    }
    if (set.size === 0) {
      this.listeners.delete(event)
    }
  }

  bail<T = unknown>(event: string, ...args: unknown[]): T | undefined {
    const set = this.listeners.get(event)
    if (!set || set.size === 0) return undefined
    let result: T | undefined
    for (const entry of Array.from(set)) {
      if (entry.once) set.delete(entry)
      try {
        const res = entry.fn(...args)
        if (res !== undefined) { result = res as T; break }
      } catch (err) { this.onError(err, `bail(${event})`) }
    }
    if (set.size === 0) this.listeners.delete(event)
    return result
  }

  plugin<C = unknown>(plugin: Plugin<C>, config?: C): ForkHandle {
    const forkScope = this.scope.fork()
    const deps = plugin.inject ?? []
    let activeScope: EffectScope | null = null

    const hasAllDeps = (): boolean => deps.every((dep) => this.has(dep))

    const mount = () => {
      if (forkScope.disposed || activeScope) return
      activeScope = forkScope.fork()
      const childCtx = this.createChild(activeScope)
      try {
        if (isServiceConstructor(plugin)) {
          const ServiceCtor = plugin
          const serviceInstance = new ServiceCtor(childCtx, config as C)
          let startResult: void | Promise<void>
          try {
            startResult = serviceInstance.start?.()
          } catch (err) {
            childCtx.reportError(err, `service(${serviceInstance.name}).start`)
            activeScope.dispose()
            activeScope = null
            return
          }
          let startFailed = false
          const isAsyncStart = Boolean(
            startResult && typeof (startResult as Promise<void>).then === 'function'
          )
          const provideService = () => {
            if (startFailed || activeScope?.disposed) return
            childCtx.provide(serviceInstance.name, serviceInstance)
          }
          if (isAsyncStart) {
            const s = activeScope
            ;(startResult as Promise<void>).then(
              () => {
                if (startFailed || s.disposed) return
                childCtx.provide(serviceInstance.name, serviceInstance)
              },
              (err) => {
                startFailed = true
                childCtx.reportError(err, `service(${serviceInstance.name}).start`)
                s.dispose()
                if (activeScope === s) activeScope = null
              }
            )
          } else {
            provideService()
          }
          childCtx.effect(() => {
            if (startFailed) return
            try {
              const stopResult = serviceInstance.stop?.()
              if (stopResult && typeof (stopResult as Promise<void>).catch === 'function') {
                ;(stopResult as Promise<void>).catch((err) => {
                  childCtx.reportError(err, `service(${serviceInstance.name}).stop`)
                })
              }
            } catch (err) {
              childCtx.reportError(err, `service(${serviceInstance.name}).stop`)
            }
          })
        } else {
          const maybeDisposer = plugin(childCtx, config as C)
          if (typeof maybeDisposer === 'function') {
            activeScope.effect(maybeDisposer)
          }
        }
      } catch (err) {
        this.onError(err, `plugin(${plugin.name || 'anonymous'})`)
        activeScope.dispose()
        activeScope = null
      }
    }

    const unmount = () => {
      if (!activeScope) return
      activeScope.dispose()
      activeScope = null
    }

    if (deps.length > 0) {
      const watchEntry: ListenerEntry = {
        once: false,
        fn: (serviceName) => {
          if (typeof serviceName !== 'string' || !deps.includes(serviceName)) return
          if (hasAllDeps()) {
            mount()
          } else {
            unmount()
          }
        }
      }
      let set = this.listeners.get('internal/service')
      if (!set) {
        set = new Set()
        this.listeners.set('internal/service', set)
      }
      set.add(watchEntry)
      forkScope.effect(() => {
        set!.delete(watchEntry)
        unmount()
      })
    }

    if (hasAllDeps()) {
      mount()
    }

    return {
      scope: forkScope,
      dispose: () => forkScope.dispose()
    }
  }

  dispose(): void {
    this.scope.dispose()
  }
}

export {
  LazyPluginRegistry,
  type ActivationEvent,
  type LazyPluginDescriptor,
  type LazyPluginRegistryOptions,
  type LazyPluginState,
  type LazyPluginStats
} from './lazyRegistry'
