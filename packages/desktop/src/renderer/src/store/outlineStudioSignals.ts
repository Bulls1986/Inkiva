import { ref } from 'vue'

/**
 * Lightweight reactive signal so `toc.vue` stays 0-overhead at rest and only
 * lazy-loads `@/store/outlineStudio` when heatmap mode is explicitly enabled.
 */
export const outlineHeatmapSignal = ref(false)
