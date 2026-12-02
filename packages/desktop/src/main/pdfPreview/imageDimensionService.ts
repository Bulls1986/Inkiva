import path from 'node:path'
import { app } from 'electron'
import { DEFAULT_QUIT_BUDGET_MS, PdfImageDimensionStore } from './imageDimensionStore'

let dimensionStore: PdfImageDimensionStore | null = null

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

export const hasPdfImageDimensionStore = (): boolean => dimensionStore !== null

export const rekeyImageDimensionsAfterVerifiedSave = async(
  previousIdentity: string,
  nextIdentity: string
): Promise<void> => {
  await getPdfImageDimensionStore().rekey(previousIdentity, nextIdentity)
}

export const flushImageDimensionsOnQuit = async(
  budgetMs = DEFAULT_QUIT_BUDGET_MS
): Promise<boolean> => {
  if (!dimensionStore) return true
  const ok = await dimensionStore.flush(budgetMs)
  dimensionStore.dispose()
  dimensionStore = null
  return ok
}
