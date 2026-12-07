import { ref } from 'vue'

export interface ImageRenamePromptRequest {
  defaultBaseName: string
  ext: string
  docFilename: string
  hash8: string
}

export interface ImageRenamePromptState {
  visible: boolean
  defaultBaseName: string
  ext: string
  docFilename: string
  hash8: string
}

export const imageRenamePromptState = ref<ImageRenamePromptState>({
  visible: false,
  defaultBaseName: 'image',
  ext: '.png',
  docFilename: 'untitled.md',
  hash8: 'a4f9c21e'
})

let pendingResolve: ((value: string | null) => void) | null = null

export const requestImageCustomName = (
  req: ImageRenamePromptRequest
): Promise<string | null> => {
  if (pendingResolve) {
    pendingResolve(null)
    pendingResolve = null
  }
  imageRenamePromptState.value = {
    visible: true,
    defaultBaseName: req.defaultBaseName,
    ext: req.ext,
    docFilename: req.docFilename,
    hash8: req.hash8
  }
  return new Promise<string | null>((resolve) => {
    pendingResolve = resolve
  })
}

export const resolveImageRenamePrompt = (customBaseName: string | null): void => {
  imageRenamePromptState.value.visible = false
  const resolve = pendingResolve
  pendingResolve = null
  if (resolve) resolve(customBaseName)
}
