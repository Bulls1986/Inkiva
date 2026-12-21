import path from 'node:path'
import { app } from 'electron'
import {
  flushMediaDimensionCacheOnQuit,
  getMediaDimensionCache,
  hasMediaDimensionCache,
  type MediaDimensionCache
} from '../media/mediaDimensionCache'
import { DEFAULT_QUIT_BUDGET_MS, PdfImageDimensionStore } from './imageDimensionStore'

let dimensionStore: PdfImageDimensionStore | null = null

export { getMediaDimensionCache, type MediaDimensionCache }

export const getPdfImageDimensionStore = (): PdfImageDimensionStore => {
  if (!dimensionStore) {
    const userData = app.getPath('userData')
    dimensionStore = new PdfImageDimensionStore({
      storePath: path.join(userData, 'pdf-image-dimensions.json'),
      keyPath: path.join(userData, 'pdf-image-dimensions.key')
    })
  }
  return dimensionStore
}

export const hasPdfImageDimensionStore = (): boolean =>
  dimensionStore !== null || hasMediaDimensionCache()

export const rekeyImageDimensionsAfterVerifiedSave = async(
  previousIdentity: string,
  nextIdentity: string
): Promise<void> => {
  await getPdfImageDimensionStore().rekey(previousIdentity, nextIdentity)
}

export const flushImageDimensionsOnQuit = async(
  budgetMs = DEFAULT_QUIT_BUDGET_MS
): Promise<boolean> => {
  const tasks: Array<Promise<boolean>> = []
  if (dimensionStore) {
    const store = dimensionStore
    dimensionStore = null
    tasks.push(
      store.flush(budgetMs).finally(() => {
        store.dispose()
      })
    )
  }
  if (hasMediaDimensionCache()) {
    tasks.push(flushMediaDimensionCacheOnQuit(budgetMs))
  }
  if (tasks.length === 0) return true
  const results = await Promise.all(tasks)
  return results.every(Boolean)
}
