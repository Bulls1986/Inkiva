/**
 * Per-file FIFO async mutex preventing interleaved concurrent mutations on the same file.
 * Entries are removed from the internal map as soon as the tail waiter finishes.
 */
export class PerFileMutex {
  private readonly _tails = new Map<string, Promise<void>>()

  async run<T>(key: string, task: () => Promise<T>): Promise<T> {
    const prev = this._tails.get(key) ?? Promise.resolve()
    let release!: () => void
    const current = new Promise<void>((resolve) => {
      release = resolve
    })
    const chain = prev.then(() => current)
    this._tails.set(key, chain)

    await prev
    try {
      return await task()
    } finally {
      release()
      if (this._tails.get(key) === chain) {
        this._tails.delete(key)
      }
    }
  }

  get activeKeyCount(): number {
    return this._tails.size
  }
}
