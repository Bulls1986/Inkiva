import { readdirSync, statSync } from 'node:fs'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'

const assetsDir = resolve(dirname(fileURLToPath(import.meta.url)), '../../../out/renderer/assets')

/** Pre-P1 appEntry baseline measured at develop@06ff4b61 (uncompressed, minify off). */
const BASELINE_BYTES = 6565495
/** Ruling ceiling: appEntry chunk stays <= 3.3 MiB uncompressed. */
const GATE_MAX_BYTES = 3460300
/** Ruling floor: >= 45% reduction vs the pre-P1 baseline. */
const MIN_REDUCTION_RATIO = 0.45

function listAppEntryChunks(): string[] {
  try {
    return readdirSync(assetsDir).filter(name => /^appEntry-[^/]*\.js$/.test(name))
  } catch {
    return []
  }
}

// Gate scope and 218 KB gap attribution are documented in
// docs/engineering/P1-BUNDLE-SLIMMING-GATE.md. The spec skips when the renderer
// has not been built in this checkout (e.g. CI jobs that do not build first).
describe('P1 appEntry size gate (uncompressed)', () => {
  const hasAppEntry = listAppEntryChunks().length > 0

  it.skipIf(!hasAppEntry)('ships exactly one appEntry chunk', () => {
    expect(listAppEntryChunks()).toHaveLength(1)
  })

  it.skipIf(!hasAppEntry)('appEntry chunk stays at most 3.3 MiB uncompressed', () => {
    const file = listAppEntryChunks()[0]
    if (!file) throw new Error('appEntry chunk missing')
    const bytes = statSync(resolve(assetsDir, file)).size
    expect(bytes).toBeLessThanOrEqual(GATE_MAX_BYTES)
  })

  it.skipIf(!hasAppEntry)('appEntry keeps at least 45% reduction vs the pre-P1 baseline', () => {
    const file = listAppEntryChunks()[0]
    if (!file) throw new Error('appEntry chunk missing')
    const bytes = statSync(resolve(assetsDir, file)).size
    expect((BASELINE_BYTES - bytes) / BASELINE_BYTES).toBeGreaterThanOrEqual(MIN_REDUCTION_RATIO)
  })
})
