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
