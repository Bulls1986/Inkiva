import { computeLineDiff, type DiffResult } from './lineDiffEngine'

export interface DiffWorkerRequest {
  requestId: number
  oldText: string
  newText: string
}

export interface DiffWorkerResponse {
  requestId: number
  result?: DiffResult
  error?: string
}

const workerScope = self as unknown as {
  addEventListener: (type: 'message', listener: (event: MessageEvent<DiffWorkerRequest>) => void) => void
  postMessage: (message: DiffWorkerResponse) => void
}

workerScope.addEventListener('message', (event) => {
  const { requestId, oldText, newText } = event.data
  try {
    const result = computeLineDiff(oldText, newText)
    workerScope.postMessage({ requestId, result })
  } catch (error) {
    workerScope.postMessage({
      requestId,
      error: error instanceof Error ? error.message : String(error)
    })
  }
})
