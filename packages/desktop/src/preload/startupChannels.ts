import type { IpcRendererEvent } from 'electron'

export const BUFFERED_RENDERER_CHANNELS = [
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
] as const

export type BufferedRendererListener = (event: IpcRendererEvent, ...args: unknown[]) => void

interface BufferedRendererEvent {
  event: IpcRendererEvent
  args: unknown[]
}

export interface StartupIpcLike {
  on: (channel: string, listener: BufferedRendererListener) => unknown
  once: (channel: string, listener: BufferedRendererListener) => unknown
  removeListener: (channel: string, listener: BufferedRendererListener) => unknown
}

export interface StartupEventBuffer {
  registerListener: (channel: string, listener: BufferedRendererListener, once: boolean) => void
}

/**
 * Buffers startup-sensitive IPC events in preload until Vue mounts its
 * listeners, then replays queued messages in FIFO order on first subscription.
 */
export const createStartupEventBuffer = (
  channels: readonly string[],
  ipc: StartupIpcLike
): StartupEventBuffer => {
  const bufferedEvents = new Map<string, BufferedRendererEvent[]>()
  const bufferListeners = new Map<string, BufferedRendererListener>()

  for (const channel of channels) {
    const listener: BufferedRendererListener = (event, ...args) => {
      const pending = bufferedEvents.get(channel) ?? []
      pending.push({ event, args })
      bufferedEvents.set(channel, pending)
    }
    bufferListeners.set(channel, listener)
    ipc.on(channel, listener)
  }

  const registerListener = (
    channel: string,
    listener: BufferedRendererListener,
    once: boolean
  ): void => {
    const bufferListener = bufferListeners.get(channel)
    if (!bufferListener) {
      if (once) ipc.once(channel, listener)
      else ipc.on(channel, listener)
      return
    }

    ipc.removeListener(channel, bufferListener)
    bufferListeners.delete(channel)

    const pending = bufferedEvents.get(channel) ?? []
    bufferedEvents.delete(channel)
    if (once && pending.length > 0) {
      const first = pending[0]
      if (first) listener(first.event, ...first.args)
      return
    }

    if (once) ipc.once(channel, listener)
    else ipc.on(channel, listener)
    for (const entry of pending) {
      listener(entry.event, ...entry.args)
    }
  }

  return { registerListener }
}
