// Only the 4 Element Plus styles required on the initial editor shell stay in
// the entry stylesheet. All other Element Plus styles are injected by async
// chunks via ElementPlusResolver or lazy feedback wrappers, and wrapped inside
// `@layer element-plus` by `layerElementPlusCssPlugin()` so unlayered overrides
// in index.css always win the dark-theme cascade regardless of load order.
import 'element-plus/es/components/button/style/css'
import 'element-plus/es/components/icon/style/css'
import 'element-plus/es/components/input/style/css'
import 'element-plus/es/components/tree/style/css'
import './assets/styles/index.css'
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
