import assert from 'node:assert/strict'
import { test } from 'node:test'
import { Context, EffectScope, Service, inject } from '../src/index.ts'

test('EffectScope disposes resources and child scopes in strict LIFO order with error isolation', () => {
  const order: string[] = []
  const errors: string[] = []
  const root = new EffectScope(null, (err, source) => {
    errors.push(`${source}:${(err as Error).message}`)
  })

  root.effect(() => order.push('root-1'))
  const child = root.fork()
  child.effect(() => order.push('child-1'))
  child.effect(() => {
    order.push('child-2-throws')
    throw new Error('boom')
  })
  root.effect(() => order.push('root-2'))

  root.dispose()

  assert.equal(root.disposed, true)
  assert.equal(child.disposed, true)
  // Child scopes dispose before parent's own disposers, both in LIFO order
  assert.deepEqual(order, ['child-2-throws', 'child-1', 'root-2', 'root-1'])
  assert.equal(errors.length, 1)
  assert.match(errors[0], /boom/)
})

test('Context + inject activates plugins lazily when dependencies become ready and cleans up on unprovide', () => {
  const ctx = new Context()
  const events: string[] = []

  const consumer = inject(['logger', 'config'], (childCtx) => {
    const logger = childCtx.get<{ log: (msg: string) => void }>('logger')!
    logger.log('mounted')
    childCtx.on('ping', (v) => events.push(`pong:${String(v)}`))
    return () => {
      events.push('consumer-unmounted')
    }
  })

  ctx.plugin(consumer)
  assert.deepEqual(events, [])

  const loggerHandle = ctx.plugin((c) => {
    c.provide('logger', { log: (msg: string) => events.push(`log:${msg}`) })
  })
  assert.deepEqual(events, [])

  const configHandle = ctx.plugin((c) => {
    c.provide('config', { theme: 'dark' })
  })
  // Both deps ready -> consumer mounted!
  assert.deepEqual(events, ['log:mounted'])

  ctx.emit('ping', 42)
  assert.deepEqual(events, ['log:mounted', 'pong:42'])

  // Unproviding config unmounts consumer and removes its listener
  configHandle.dispose()
  assert.deepEqual(events, ['log:mounted', 'pong:42', 'consumer-unmounted'])

  ctx.emit('ping', 99)
  assert.deepEqual(events, ['log:mounted', 'pong:42', 'consumer-unmounted'])

  loggerHandle.dispose()
  ctx.dispose()
})

test('Service base class auto-registers, runs start/stop, and cleans up nested plugins cleanly', () => {
  const lifecycle: string[] = []

  class StorageService extends Service<{ dir: string }> {
    constructor(ctx: Context, config: { dir: string }) {
      super(ctx, 'storage', config)
    }

    start() {
      lifecycle.push(`start:${this.config.dir}`)
    }

    stop() {
      lifecycle.push('stop')
    }
  }

  const ctx = new Context()
  const handle = ctx.plugin(StorageService, { dir: '/tmp/inkiva' })
  assert.equal(ctx.has('storage'), true)
  assert.deepEqual(lifecycle, ['start:/tmp/inkiva'])

  handle.dispose()
  assert.equal(ctx.has('storage'), false)
  assert.deepEqual(lifecycle, ['start:/tmp/inkiva', 'stop'])
})

test('Context isolates event listener errors and supports bail()', () => {
  const errors: unknown[] = []
  const ctx = new Context({ onError: (err) => errors.push(err) })

  ctx.on('check', () => {
    throw new Error('listener-fail')
  })
  ctx.on('check', (x) => `ok:${String(x)}`)

  const result = ctx.bail<string>('check', 7)
  assert.equal(result, 'ok:7')
  assert.equal(errors.length, 1)
})

test('Service activates after ES2022 class field initialization so start() and inject consumers see initialized fields', () => {
  class FieldService extends Service<Record<string, never>> {
    private readonly items = new Map<string, number>()

    constructor(ctx: Context) {
      super(ctx, 'svc', {})
    }

    start() {
      this.items.set('boot', 1)
    }

    getCount(key: string): number | undefined {
      return this.items.get(key)
    }

    setCount(key: string, value: number): void {
      this.items.set(key, value)
    }
  }

  const ctx = new Context()
  let observedBoot: number | undefined
  let observedAfter: number | undefined

  ctx.plugin(
    inject(['svc'], (childCtx) => {
      const svc = childCtx.get<FieldService>('svc')!
      observedBoot = svc.getCount('boot')
      svc.setCount('consumer', 2)
      observedAfter = svc.getCount('consumer')
    })
  )

  ctx.plugin(FieldService, {})
  assert.equal(observedBoot, 1)
  assert.equal(observedAfter, 2)
  ctx.dispose()
})

test('service with synchronous start() failure is rolled back and never provided (P2-4)', () => {
  const events: string[] = []
  const errors: Array<{ context: string; message: string }> = []
  const ctx = new Context({
    onError: (err, context) => {
      errors.push({ context, message: err instanceof Error ? err.message : String(err) })
    }
  })

  class FailingStartService extends Service {
    constructor(serviceCtx: Context) {
      super(serviceCtx, 'failing-svc')
      serviceCtx.effect(() => {
        events.push('ctor-effect-disposed')
      })
    }

    override start(): void {
      events.push('start-throws')
      throw new Error('boom on start')
    }

    override stop(): void {
      events.push('stop-called')
    }
  }

  const handle = ctx.plugin(FailingStartService, {})
  assert.equal(ctx.has('failing-svc'), false)
  assert.equal(ctx.get('failing-svc'), undefined)
  assert.deepEqual(events, ['start-throws', 'ctor-effect-disposed'])
  assert.equal(errors.length, 1)
  assert.equal(errors[0]?.context, 'service(failing-svc).start')
  assert.equal(errors[0]?.message, 'boom on start')

  handle.dispose()
  ctx.dispose()
  assert.equal(events.includes('stop-called'), false)
})

test('service with async rejected start() is rolled back and not left provided (R5-4-2)', async() => {
  const events: string[] = []
  const errors: Array<{ context: string; message: string }> = []
  const ctx = new Context({
    onError: (err, context) => {
      errors.push({ context, message: err instanceof Error ? err.message : String(err) })
    }
  })

  class FailingAsyncService extends Service {
    constructor(serviceCtx: Context) {
      super(serviceCtx, 'failing-async-svc', {})
      serviceCtx.effect(() => {
        events.push('ctor-effect-disposed')
      })
    }

    override async start(): Promise<void> {
      events.push('async-start-rejects')
      throw new Error('async start boom')
    }

    override stop(): void {
      events.push('stop-called')
    }
  }

  ctx.plugin(FailingAsyncService, {})
  await new Promise((resolve) => setTimeout(resolve, 10))

  assert.equal(ctx.has('failing-async-svc'), false)
  assert.equal(ctx.get('failing-async-svc'), undefined)
  assert.deepEqual(events, ['async-start-rejects', 'ctor-effect-disposed'])
  assert.equal(errors.length, 1)
  assert.equal(errors[0]?.context, 'service(failing-async-svc).start')
  assert.equal(events.includes('stop-called'), false)
  ctx.dispose()
})

test('Context.bail deletes listener map entry once its last once listener runs (R5-4-2)', () => {
  const ctx = new Context()
  ctx.once('dynamic:ephemeral', () => 'done')
  assert.equal(ctx.bail('dynamic:ephemeral'), 'done')
  const listeners = (ctx as unknown as { listeners: Map<string, Set<unknown>> }).listeners
  assert.equal(listeners.has('dynamic:ephemeral'), false)
  ctx.dispose()
})

test('service with async start() is not provided until start() resolves (v0.17 hardening)', async() => {
  let resolveStart!: () => void
  const ctx = new Context()
  class SlowAsyncService extends Service {
    constructor(serviceCtx: Context) {
      super(serviceCtx, 'slow-async-svc', {})
    }

    override start(): Promise<void> {
      return new Promise((resolve) => {
        resolveStart = resolve
      })
    }
  }

  ctx.plugin(SlowAsyncService, {})
  assert.equal(ctx.has('slow-async-svc'), false)
  assert.equal(ctx.get('slow-async-svc'), undefined)

  resolveStart()
  await new Promise((resolve) => setTimeout(resolve, 10))
  assert.equal(ctx.has('slow-async-svc'), true)
  ctx.dispose()
})
