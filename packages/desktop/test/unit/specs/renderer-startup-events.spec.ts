import { EventEmitter } from 'node:events'
import { readFileSync } from 'node:fs'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { describe, expect, it, vi } from 'vitest'

import {
  BUFFERED_RENDERER_CHANNELS,
  createStartupEventBuffer,
  type BufferedRendererListener,
  type StartupIpcLike
} from '../../../src/preload/startupChannels'

const here = dirname(fileURLToPath(import.meta.url))
const mainEditorWindowPath = resolve(here, '../../../src/main/windows/editor.ts')

describe('renderer startup event buffering', () => {
  it('buffers every event that can arrive before the Vue listeners mount', () => {
    expect(BUFFERED_RENDERER_CHANNELS).toEqual([
      'mt::bootstrap-editor',
      'mt::load-state',
      'mt::reconcile-restored-tab',
      'mt::restore-tab-warning',
      'mt::ask-for-close',
      'mt::open-directory',
      'mt::update-object-tree',
      'mt::open-new-tab',
      'mt::new-untitled-tab',
      'mt::switch-tab-by-file_path',
      'mt::switch-tab-by-index',
      'mt::show-notification'
    ])
  })

  it('covers every startup/restore/duplicate-launch IPC channel emitted in main/windows/editor.ts', () => {
    const editorWindowSrc = readFileSync(mainEditorWindowPath, 'utf8')
    const startupEmittedChannels = [
      'mt::bootstrap-editor',
      'mt::load-state',
      'mt::reconcile-restored-tab',
      'mt::restore-tab-warning',
      'mt::ask-for-close',
      'mt::open-directory',
      'mt::open-new-tab',
      'mt::new-untitled-tab',
      'mt::switch-tab-by-file_path',
      'mt::show-notification'
    ]
    for (const channel of startupEmittedChannels) {
      expect(editorWindowSrc).toContain(`'${channel}'`)
      expect(BUFFERED_RENDERER_CHANNELS).toContain(channel)
    }
  })

  it('replays multiple early mt::open-new-tab and mt::new-untitled-tab events in FIFO order without retaining stale listeners', () => {
    const emitter = new EventEmitter()
    const fakeIpcRenderer: StartupIpcLike = {
      on: (channel: string, listener: BufferedRendererListener) => emitter.on(channel, listener),
      once: (channel: string, listener: BufferedRendererListener) => emitter.once(channel, listener),
      removeListener: (channel: string, listener: BufferedRendererListener) =>
        emitter.removeListener(channel, listener)
    }

    const buffer = createStartupEventBuffer(BUFFERED_RENDERER_CHANNELS, fakeIpcRenderer)
    const fakeEvent = { senderId: 1 }

    // Main emits startup tab events before Vue registers LISTEN_FOR_NEW_TAB
    emitter.emit('mt::open-new-tab', fakeEvent, { pathname: '/a.md' }, { source: 'cli-1' }, true)
    emitter.emit('mt::open-new-tab', fakeEvent, { pathname: '/b.md' }, { source: 'cli-2' }, false)
    emitter.emit('mt::new-untitled-tab', fakeEvent, true, '# draft')

    expect(emitter.listenerCount('mt::open-new-tab')).toBe(1)
    expect(emitter.listenerCount('mt::new-untitled-tab')).toBe(1)

    const openedTabs: Array<unknown[]> = []
    const untitledTabs: Array<unknown[]> = []
    buffer.registerListener(
      'mt::open-new-tab',
      (_event, ...args) => openedTabs.push(args),
      false
    )
    buffer.registerListener(
      'mt::new-untitled-tab',
      (_event, ...args) => untitledTabs.push(args),
      false
    )

    expect(openedTabs).toEqual([
      [{ pathname: '/a.md' }, { source: 'cli-1' }, true],
      [{ pathname: '/b.md' }, { source: 'cli-2' }, false]
    ])
    expect(untitledTabs).toEqual([[true, '# draft']])

    // Buffer listener was replaced cleanly and live events still arrive once without duplicating backlog
    expect(emitter.listenerCount('mt::open-new-tab')).toBe(1)
    expect(emitter.listenerCount('mt::new-untitled-tab')).toBe(1)

    emitter.emit('mt::open-new-tab', fakeEvent, { pathname: '/c.md' }, {}, true)
    expect(openedTabs).toHaveLength(3)
    expect(openedTabs[2]).toEqual([{ pathname: '/c.md' }, {}, true])

    // Unbuffered channel delegates directly
    const directSpy = vi.fn()
    buffer.registerListener('mt::unbuffered-test', directSpy, false)
    emitter.emit('mt::unbuffered-test', fakeEvent, 'payload')
    expect(directSpy).toHaveBeenCalledTimes(1)
  })
})
