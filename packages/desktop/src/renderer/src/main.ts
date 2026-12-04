import 'element-plus/dist/index.css'
import './assets/styles/index.css'
import './assets/styles/printService.css'
import { waitForPreloadReady } from './preloadGate'

// Delay importing the JS app module graph until contextBridge preload globals
// are exposed (prevents ESM evaluation from beating sandboxed preload).
void waitForPreloadReady(
  window,
  typeof document !== 'undefined' ? document : undefined,
  () => import('./appEntry')
).catch((error: unknown) => {
  console.error('[inkiva] Failed waiting for preload bridge readiness:', error)
})
