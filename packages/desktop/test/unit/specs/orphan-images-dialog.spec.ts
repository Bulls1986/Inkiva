import { readFileSync } from 'node:fs'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'

const here = dirname(fileURLToPath(import.meta.url))
const desktopRoot = resolve(here, '../../..')

const readDesktop = (rel: string): string =>
  readFileSync(resolve(desktopRoot, rel), 'utf8')

const readJson = (rel: string): Record<string, unknown> =>
  JSON.parse(readDesktop(rel)) as Record<string, unknown>

const resolvePath = (obj: Record<string, unknown>, dottedKey: string): unknown =>
  dottedKey.split('.').reduce<unknown>((acc, seg) => {
    if (acc && typeof acc === 'object' && seg in (acc as Record<string, unknown>)) {
      return (acc as Record<string, unknown>)[seg]
    }
    return undefined
  }, obj)

describe('M5a: OrphanImagesDialog UI, i18n & wiring contracts', () => {
  it('contains zero hardcoded Chinese characters inside OrphanImagesDialog.vue', () => {
    const vueSrc = readDesktop('src/renderer/src/components/orphanImages/OrphanImagesDialog.vue')
    expect(vueSrc).toContain('useI18n')
    expect(vueSrc).not.toMatch(/[\u4e00-\u9fff]/)
  })

  it('provides matching en.json and zh-CN.json entries and placeholders for all M5a keys', () => {
    const dialogSrc = readDesktop('src/renderer/src/components/orphanImages/OrphanImagesDialog.vue')
    const enLocale = readJson('static/locales/en.json')
    const zhLocale = readJson('static/locales/zh-CN.json')

    const referencedKeys = new Set(
      Array.from(dialogSrc.matchAll(/\bt\(\s*['"]([^'"]+)['"]/g), (match) => match[1] ?? '').filter(Boolean)
    )
    referencedKeys.add('menu.file.cleanUnusedImages')
    referencedKeys.add('commands.file.cleanUnusedImages')
    referencedKeys.add('sideBar.documentIntelligence.cleanUnusedImages')

    expect(referencedKeys.size).toBeGreaterThanOrEqual(20)

    for (const key of referencedKeys) {
      const enVal = resolvePath(enLocale, key)
      const zhVal = resolvePath(zhLocale, key)
      expect(typeof enVal === 'string' && enVal.length > 0, `en.json missing ${key}`).toBe(true)
      expect(typeof zhVal === 'string' && zhVal.length > 0, `zh-CN.json missing ${key}`).toBe(true)

      const enPlaceholders = Array.from(String(enVal).matchAll(/\{([^}]+)\}/g), (m) => m[1]).sort()
      const zhPlaceholders = Array.from(String(zhVal).matchAll(/\{([^}]+)\}/g), (m) => m[1]).sort()
      expect(enPlaceholders, `placeholder mismatch on ${key}`).toEqual(zhPlaceholders)
    }
  })

  it('enforces single-file unchecked default vs folder select-all, lazy loading, and broken-image fallback', () => {
    const dialogSrc = readDesktop('src/renderer/src/components/orphanImages/OrphanImagesDialog.vue')

    expect(dialogSrc).toContain('loading="lazy"')
    expect(dialogSrc).toContain('@error="markBroken(item.filePath)"')
    expect(dialogSrc).toContain('data-testid="orphan-images-broken-badge"')
    expect(dialogSrc).toContain('data-testid="orphan-images-single-file-warning"')
    expect(dialogSrc).toContain("if (result.mode === 'single-file')")
    expect(dialogSrc).toContain('selectedPaths.value = new Set()')
    expect(dialogSrc).toContain('selectedPaths.value = new Set(result.orphans.map((o) => o.filePath))')
    expect(dialogSrc).toContain('data-testid="orphan-images-skipped-details"')
    expect(dialogSrc).toContain('data-testid="orphan-images-got-it"')
    expect(dialogSrc).toContain('window.orphanImages.trash')
    expect(dialogSrc).not.toContain('unlink')
  })

  it('wires File menu primary entry, Command Palette, sidebar secondary button, preload, and app mount', () => {
    const fileTemplate = readDesktop('src/main/menu/templates/file.ts')
    const fileActions = readDesktop('src/main/menu/actions/file.ts')
    const commandConst = readDesktop('src/common/commands/constants.ts')
    const appVue = readDesktop('src/renderer/src/pages/app.vue')
    const docIntelVue = readDesktop('src/renderer/src/components/sideBar/documentIntelligence.vue')
    const preloadTs = readDesktop('src/preload/index.ts')
    const globalDts = readDesktop('src/types/global.d.ts')

    expect(fileTemplate).toContain("id: 'cleanUnusedImagesMenuItem'")
    expect(fileTemplate).toContain('actions.openOrphanImageCleaner(browserWindow as BrowserWindow | undefined)')
    expect(fileActions).toContain("win.webContents.send('mt::open-orphan-images')")
    expect(commandConst).toContain("FILE_CLEAN_UNUSED_IMAGES: 'file.clean-unused-images'")
    expect(appVue).toContain('<orphan-images-dialog />')
    expect(docIntelVue).toContain('data-testid="sidebar-clean-unused-images"')
    expect(docIntelVue).toContain("bus.emit('open-orphan-images')")
    expect(preloadTs).toContain('ORPHAN_IMAGES_CHANNELS')
    expect(globalDts).toContain('orphanImages:')
  })
})
