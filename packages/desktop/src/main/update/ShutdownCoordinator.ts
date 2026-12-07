import type { UnsavedFile } from '@shared/types/files'

export type ShutdownMode = 'normal' | 'update-install'

export interface EditorWindowRef {
  id: number
}

export interface ShutdownCoordinatorOptions {
  getEditorWindows: () => EditorWindowRef[]
  getActiveEditorId: () => number | null
  requestUnsavedFiles: (window: EditorWindowRef) => Promise<UnsavedFile[]>
  saveDirtyFiles: (window: EditorWindowRef, files: UnsavedFile[]) => Promise<boolean>
}

export interface ShutdownCriticalTaskHandle {
  readonly isShutdownRequested: boolean
  finish: () => void
}

interface ActiveCriticalTask {
  name: string
  onCancelRequested?: () => void
}

export class ShutdownCoordinator {
  private readonly _options: ShutdownCoordinatorOptions
  private _preparePromise: Promise<boolean> | undefined
  private _updateInstallApproved = false
  private _shutdownRequested = false
  private readonly _activeCriticalTasks = new Set<ActiveCriticalTask>()
  private _idleWaiters: Array<() => void> = []

  mode: ShutdownMode = 'normal'

  constructor(options: ShutdownCoordinatorOptions) {
    this._options = options
  }

  isUpdateInstallApproved(): boolean {
    return this._updateInstallApproved && this.mode === 'update-install'
  }

  hasActiveCriticalTasks(): boolean {
    return this._activeCriticalTasks.size > 0
  }

  beginCriticalTask(
    name: string,
    onCancelRequested?: () => void
  ): ShutdownCriticalTaskHandle {
    const task: ActiveCriticalTask = { name, onCancelRequested }
    this._activeCriticalTasks.add(task)
    if (this._shutdownRequested && onCancelRequested) {
      onCancelRequested()
    }
    let finished = false
    return {
      isShutdownRequested: this._shutdownRequested,
      finish: () => {
        if (finished) return
        finished = true
        this._activeCriticalTasks.delete(task)
        if (this._activeCriticalTasks.size === 0) {
          const waiters = this._idleWaiters.splice(0)
          waiters.forEach((resolve) => resolve())
        }
      }
    }
  }

  requestShutdownCancellation(): void {
    this._shutdownRequested = true
    for (const task of this._activeCriticalTasks) {
      try {
        task.onCancelRequested?.()
      } catch {
        // Cancellation hook errors must not abort shutdown coordination.
      }
    }
  }

  drainActiveCriticalTasks(timeoutMs: number = 1500): Promise<boolean> {
    this.requestShutdownCancellation()
    if (this._activeCriticalTasks.size === 0) {
      return Promise.resolve(true)
    }

    return new Promise<boolean>((resolve) => {
      let settled = false
      let timer: ReturnType<typeof setTimeout> | undefined
      if (timeoutMs > 0) {
        timer = setTimeout(() => {
          if (settled) return
          settled = true
          resolve(false)
        }, timeoutMs)
      }
      const onIdle = (): void => {
        if (settled) return
        settled = true
        if (timer) clearTimeout(timer)
        resolve(true)
      }
      this._idleWaiters.push(onIdle)
    })
  }

  async prepareUpdateInstall(): Promise<boolean> {
    if (this.isUpdateInstallApproved()) return true
    if (this._preparePromise) return this._preparePromise

    const promise = this._prepare()
    this._preparePromise = promise
    try {
      return await promise
    } finally {
      if (this._preparePromise === promise) this._preparePromise = undefined
    }
  }

  private async _prepare(): Promise<boolean> {
    this._updateInstallApproved = false
    this.mode = 'normal'

    if (this.hasActiveCriticalTasks()) {
      await this.drainActiveCriticalTasks()
    } else {
      this.requestShutdownCancellation()
    }

    const activeEditorId = this._options.getActiveEditorId()
    const windows = [...this._options.getEditorWindows()].sort((left, right) => {
      if (left.id === activeEditorId) return -1
      if (right.id === activeEditorId) return 1
      return 0
    })

    try {
      for (const window of windows) {
        const files = await this._options.requestUnsavedFiles(window)
        if (files.length && !(await this._options.saveDirtyFiles(window, files))) {
          this._shutdownRequested = false
          return false
        }
      }
    } catch {
      this._shutdownRequested = false
      return false
    }

    this._updateInstallApproved = true
    this.mode = 'update-install'
    return true
  }
}
