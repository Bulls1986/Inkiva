import fs from 'node:fs'
import path from 'node:path'
import { describe, expect, it } from 'vitest'
import parseArgs from '../../../src/main/cli/parser'

const repositoryRoot = path.resolve(process.cwd(), '../..')
const desktopSrc = path.join(repositoryRoot, 'packages/desktop/src')
const rendererSrc = path.join(desktopSrc, 'renderer/src')

describe('Inkivaya M0 Stream 2 host-port and export decoupling contract', () => {
  it('exposes INKIVA_KERNEL in main bootInfo allowlist and supports --kernel CLI flag', () => {
    const bootInfoSource = fs.readFileSync(path.join(desktopSrc, 'main/ipc/bootInfo.ts'), 'utf8')
    expect(bootInfoSource).toContain("'INKIVA_KERNEL'")

    const parsed = parseArgs(['--kernel', 'inkivaya'], true) as Record<string, unknown>
    expect(parsed['--kernel']).toBe('inkivaya')
  })

  it('wires EditorHostPort, kernel switch, and semantic kernel attribute into editor.vue', () => {
    const editorVue = fs.readFileSync(
      path.join(rendererSrc, 'components/editorWithTabs/editor.vue'),
      'utf8'
    )
    expect(editorVue).toContain('resolveActiveKernel')
    expect(editorVue).toContain('EditorHostPort')
    expect(editorVue).toContain('data-inkiva-kernel')
    expect(editorVue).toContain('data-composing="false"')
  })

  it('wires dual-kernel switch and data-composing="false" into SplitSecondaryEditorPane.vue (B2-2)', () => {
    const splitPane = fs.readFileSync(
      path.join(rendererSrc, 'components/editorWithTabs/SplitSecondaryEditorPane.vue'),
      'utf8'
    )
    const controller = fs.readFileSync(
      path.join(rendererSrc, 'components/editorWithTabs/splitSecondaryPaneController.ts'),
      'utf8'
    )
    expect(splitPane).toContain('resolveActiveKernel')
    expect(splitPane).toContain('createSplitSecondaryPaneController')
    expect(splitPane).toContain('data-composing="false"')
    expect(splitPane).not.toContain('@muyajs/core')
    expect(controller).toContain("deps.kernel === 'inkivaya'")
    expect(controller).toContain("import('@/editor/InkivayaHostAdapter')")
    expect(controller).toContain('new InkivayaHostAdapter()')
    expect(controller).toContain("import('@/editor/MuyaHostAdapter')")
    expect(controller).toContain('createLazyMuyaHostAdapter')
    expect(controller).not.toContain('@muyajs/core')
  })

  it('removes direct @muyajs/core imports from exportHtml.ts, markdownToHtml.ts, and SlideshowOverlay.vue', () => {
    for (const rel of [
      'util/exportHtml.ts',
      'util/markdownToHtml.ts',
      'components/slideshow/SlideshowOverlay.vue'
    ]) {
      const content = fs.readFileSync(path.join(rendererSrc, rel), 'utf8')
      expect(content, `${rel} must not directly import @muyajs/core`).not.toMatch(
        /from\s+['"]@muyajs\/core['"]/
      )
    }
  })
})
