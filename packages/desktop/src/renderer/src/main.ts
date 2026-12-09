// Element Plus per-component styles must load BEFORE the app's global
// overrides in index.css so the quiet-surface theme wins the cascade. These
// are the same style modules the ElementPlusResolver injects per file, so
// async chunks that reference them dedupe into this entry stylesheet instead
// of re-injecting Element rules after the app overrides (which inverted the
// cascade and left e.g. the TOC search input unstyled/white in dark mode).
import 'element-plus/es/components/autocomplete/style/css'
import 'element-plus/es/components/button/style/css'
import 'element-plus/es/components/button-group/style/css'
import 'element-plus/es/components/col/style/css'
import 'element-plus/es/components/config-provider/style/css'
import 'element-plus/es/components/dialog/style/css'
import 'element-plus/es/components/form/style/css'
import 'element-plus/es/components/form-item/style/css'
import 'element-plus/es/components/icon/style/css'
import 'element-plus/es/components/input/style/css'
import 'element-plus/es/components/input-number/style/css'
import 'element-plus/es/components/option/style/css'
import 'element-plus/es/components/radio/style/css'
import 'element-plus/es/components/radio-group/style/css'
import 'element-plus/es/components/row/style/css'
import 'element-plus/es/components/select/style/css'
import 'element-plus/es/components/slider/style/css'
import 'element-plus/es/components/switch/style/css'
import 'element-plus/es/components/table/style/css'
import 'element-plus/es/components/table-column/style/css'
import 'element-plus/es/components/tab-pane/style/css'
import 'element-plus/es/components/tabs/style/css'
import 'element-plus/es/components/tooltip/style/css'
import 'element-plus/es/components/tree/style/css'
// Imperative feedback components (ElMessage/ElMessageBox/ElNotification) are
// resolved through the appEntry, not templates; their styles load here for
// the same cascade-order reason.
import 'element-plus/es/components/message/style/css'
import 'element-plus/es/components/message-box/style/css'
import 'element-plus/es/components/notification/style/css'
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
