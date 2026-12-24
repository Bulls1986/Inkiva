import assert from 'node:assert/strict'
import { test } from 'node:test'
import {
  Context,
  LazyPluginRegistry,
  type ActivationEvent,
  type Plugin
} from '../src/index.ts'

test('LazyPluginRegistry keeps registered plugins idle with zero loads on startup', () => {
  const ctx = new Context()
  const registry = new LazyPluginRegistry(ctx)
  let loadCalls = 0

  registry.register({
    id: 'builtin.heavy',
    activationEvents: ['onCommand:heavy.run', 'onDocumentSyntax:fence:plantuml'],
    load: async() => {
      loadCalls += 1
      return () => {}
    }
  })

  assert.equal(registry.getState('builtin.heavy'), 'idle')
  assert.deepEqual(registry.getStats(), {
    registered: 1,
    idle: 1,
    activating: 0,
    active: 0,
    disposed: 0,
    totalActivations: 0,
    totalIdleDisposals: 0
  })
  assert.equal(loadCalls, 0)
  registry.dispose()
  ctx.dispose()
})

test('LazyPluginRegistry activates matching plugins across all 4 event kinds, wildcard prefix, and "*"', async() => {
  const ctx = new Context()
  const registry = new LazyPluginRegistry(ctx)
  const activated: string[] = []

  const makePlugin = (id: string): Plugin<void> => {
    return (c) => {
      activated.push(`mount:${id}`)
      c.provide(`svc:${id}`, true)
      return () => activated.push(`unmount:${id}`)
    }
  }

  registry.register({
    id: 'cmd-plugin',
    activationEvents: ['onCommand:citation.*'],
    load: async() => makePlugin('cmd-plugin')
  })
  registry.register({
    id: 'view-plugin',
    activationEvents: ['onView:languagetool-panel'],
    load: async() => makePlugin('view-plugin')
  })
  registry.register({
    id: 'syntax-plugin',
    activationEvents: ['onDocumentSyntax:fence:d2'],
    load: async() => makePlugin('syntax-plugin')
  })
  registry.register({
    id: 'ext-plugin',
    activationEvents: ['onFileExtension:.bib'],
    load: async() => makePlugin('ext-plugin')
  })
  registry.register({
    id: 'star-plugin',
    activationEvents: ['*'],
    load: async() => makePlugin('star-plugin')
  })

  const events: ActivationEvent[] = [
    'onCommand:citation.search',
    'onView:languagetool-panel',
    'onDocumentSyntax:fence:d2',
    'onFileExtension:.bib'
  ]

  await registry.activateByEvent(events[0])
  assert.deepEqual(activated, ['mount:cmd-plugin', 'mount:star-plugin'])

  await registry.activateByEvent(events[1])
  assert.ok(activated.includes('mount:view-plugin'))

  await registry.activateByEvent(events[2])
  assert.ok(activated.includes('mount:syntax-plugin'))

  await registry.activateByEvent(events[3])
  assert.ok(activated.includes('mount:ext-plugin'))

  assert.equal(registry.getStats().active, 5)
  registry.dispose()
  ctx.dispose()
})

test('LazyPluginRegistry single-flights concurrent activate() calls and resets to idle on load failure for retry', async() => {
  const ctx = new Context()
  const registry = new LazyPluginRegistry(ctx)
  let loadCalls = 0
  let mountCalls = 0
  let shouldFail = true
  let resolveLoad: ((p: Plugin<void>) => void) | null = null

  registry.register({
    id: 'flaky',
    activationEvents: ['onCommand:flaky.run'],
    load: async() => {
      loadCalls += 1
      if (shouldFail) {
        shouldFail = false
        throw new Error('network hiccup')
      }
      return await new Promise<Plugin<void>>((resolve) => {
        resolveLoad = resolve
      })
    }
  })

  await assert.rejects(() => registry.activate('flaky'), /network hiccup/)
  assert.equal(registry.getState('flaky'), 'idle')
  assert.equal(loadCalls, 1)

  // Concurrent calls must share a single load() & plugin() mount
  const p1 = registry.activate('flaky')
  const p2 = registry.activate('flaky')
  assert.equal(registry.getState('flaky'), 'activating')
  assert.equal(loadCalls, 2)

  resolveLoad!(() => {
    mountCalls += 1
  })
  await Promise.all([p1, p2])

  assert.equal(registry.getState('flaky'), 'active')
  assert.equal(loadCalls, 2)
  assert.equal(mountCalls, 1)
  assert.equal(registry.getStats().totalActivations, 1)

  registry.dispose()
  ctx.dispose()
})

test('LazyPluginRegistry sweeps idle plugins respecting isBusy and touch(), and seamlessly reloads after disposal', async() => {
  let nowMs = 1_000
  let busy = false
  let mountCount = 0
  let disposeCount = 0
  let loadCount = 0

  const ctx = new Context()
  const registry = new LazyPluginRegistry(ctx, { now: () => nowMs })

  registry.register({
    id: 'diagram',
    activationEvents: ['onDocumentSyntax:fence:plantuml'],
    idleDisposeMs: 180_000,
    isBusy: () => busy,
    load: async() => {
      loadCount += 1
      return (c) => {
        mountCount += 1
        c.provide('diagram-svc', { mountCount })
        return () => {
          disposeCount += 1
        }
      }
    }
  })

  await registry.activateByEvent('onDocumentSyntax:fence:plantuml')
  assert.equal(registry.getState('diagram'), 'active')
  assert.equal(ctx.has('diagram-svc'), true)

  // Not yet past idleDisposeMs
  nowMs += 100_000
  assert.deepEqual(registry.sweepIdle(), [])
  assert.equal(registry.getState('diagram'), 'active')

  // touch() renews idle timer
  registry.touch('diagram')
  nowMs += 150_000
  assert.deepEqual(registry.sweepIdle(), [])
  assert.equal(registry.getState('diagram'), 'active')

  // Past idleDisposeMs but isBusy() === true -> must NOT dispose
  nowMs += 100_000
  busy = true
  assert.deepEqual(registry.sweepIdle(), [])
  assert.equal(registry.getState('diagram'), 'active')

  // No longer busy -> disposes cleanly and returns to idle
  busy = false
  assert.deepEqual(registry.sweepIdle(), ['diagram'])
  assert.equal(registry.getState('diagram'), 'idle')
  assert.equal(ctx.has('diagram-svc'), false)
  assert.equal(disposeCount, 1)

  // Seamless reload after idle disposal
  await registry.activateByEvent('onDocumentSyntax:fence:plantuml')
  assert.equal(registry.getState('diagram'), 'active')
  assert.equal(loadCount, 2)
  assert.equal(mountCount, 2)
  assert.equal(disposeCount, 1)
  assert.deepEqual(registry.getStats(), {
    registered: 1,
    idle: 0,
    activating: 0,
    active: 1,
    disposed: 0,
    totalActivations: 2,
    totalIdleDisposals: 1
  })

  registry.dispose()
  ctx.dispose()
})

test('LazyPluginRegistry treats idleDisposeMs <= 0 as resident and never auto-disposes', async() => {
  let nowMs = 1_000
  const ctx = new Context()
  const registry = new LazyPluginRegistry(ctx, { now: () => nowMs })

  registry.register({
    id: 'resident-zero',
    activationEvents: ['onCommand:resident.zero'],
    idleDisposeMs: 0,
    load: async() => () => {}
  })
  registry.register({
    id: 'resident-neg',
    activationEvents: ['onCommand:resident.neg'],
    idleDisposeMs: -500,
    load: async() => () => {}
  })

  await registry.activate('resident-zero')
  await registry.activate('resident-neg')
  assert.equal(registry.getState('resident-zero'), 'active')
  assert.equal(registry.getState('resident-neg'), 'active')

  nowMs += 999_999
  assert.deepEqual(registry.sweepIdle(), [])
  assert.equal(registry.getState('resident-zero'), 'active')
  assert.equal(registry.getState('resident-neg'), 'active')
  assert.equal(registry.getStats().totalIdleDisposals, 0)

  registry.dispose()
  ctx.dispose()
})

test('LazyPluginRegistry.dispose clears entries map to release closures (R5-4-2)', () => {
  const ctx = new Context()
  const registry = new LazyPluginRegistry(ctx)
  registry.register({
    id: 'ephemeral-closure',
    activationEvents: ['onCommand:ephemeral.run'],
    load: async() => () => {}
  })
  assert.equal(registry.getStats().registered, 1)

  registry.dispose()
  assert.equal(registry.getStats().registered, 0)
  assert.equal(registry.getState('ephemeral-closure'), undefined)
  ctx.dispose()
})
