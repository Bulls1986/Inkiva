import fs from 'node:fs'
import path from 'node:path'
import { describe, expect, it } from 'vitest'

const repositoryRoot = path.resolve(process.cwd(), '../..')
const rendererRoot = path.join(repositoryRoot, 'packages/desktop/src/renderer/src')
const editorHostPortPath = path.join(rendererRoot, 'editor/EditorHostPort.ts')
const inkivayaAdapterPath = path.join(rendererRoot, 'editor/InkivayaHostAdapter.ts')

const collectSources = (directory: string): string[] => {
  const result: string[] = []
  for (const entry of fs.readdirSync(directory, { withFileTypes: true })) {
    const absolute = path.join(directory, entry.name)
    if (entry.isDirectory()) {
      result.push(...collectSources(absolute))
    } else if (/\.(?:ts|vue)$/.test(entry.name)) {
      result.push(absolute)
    }
  }
  return result
}

describe('ARCH-03 virtual surface contract', () => {
  it('keeps Desktop renderer independent from virtualization implementation APIs', () => {
    const source = collectSources(rendererRoot)
      .map((filePath) => fs.readFileSync(filePath, 'utf8'))
      .join('\n')

    for (const forbiddenApi of [
      'getVirtualizationSnapshot',
      'getVirtualBlockOffset',
      'scrollVirtualBlockIntoView',
      'releaseVirtualResizeCorrectionForNavigation'
    ]) {
      expect(source, `Desktop renderer must not depend on ${forbiddenApi}`).not.toContain(forbiddenApi)
    }
  })

  it('keeps editor orchestration behind a geometry projection instead of calling surface geometry methods directly', () => {
    const editorPath = path.join(rendererRoot, 'components/editorWithTabs/editor.vue')
    const source = fs.readFileSync(editorPath, 'utf8')

    expect(source).not.toMatch(/scrollPage\?\.getBlockOffset/)
    expect(source).not.toMatch(/scrollPage\?\.isWindowed/)
    expect(source).not.toMatch(/shouldDeferScroll/)
  })

  it('exposes document-surface business operations at the EditorHostPort/Inkivaya boundary', () => {
    const portSource = fs.readFileSync(editorHostPortPath, 'utf8')
    const adapterSource = fs.readFileSync(inkivayaAdapterPath, 'utf8')

    expect(portSource).toMatch(/\brevealBlock\s*:/)
    expect(portSource).toMatch(/\bgetBlockOffset\s*:/)
    expect(portSource).toMatch(/\bisWindowed\s*:/)
    expect(portSource).toMatch(/\bprepareForNavigation\s*:/)
    expect(adapterSource).toMatch(/\brevealBlock\s*:/)
    expect(adapterSource).toMatch(/\bgetBlockOffset\s*:/)
    expect(adapterSource).toMatch(/\bisWindowed\s*:/)
    expect(adapterSource).toMatch(/\bprepareForNavigation\s*:/)
  })
})
