import { afterEach, describe, expect, it } from 'vitest'
import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'

import { shouldSkipElectronRebuild } from '../../../../../scripts/postinstall'

describe('postinstall electron-rebuild cache guard', () => {
  const tempRoots: string[] = []

  const makeDesktopRoot = (opts: { keymap: boolean; ced: boolean }): string => {
    const root = mkdtempSync(path.join(tmpdir(), 'inkiva-postinstall-guard-'))
    tempRoots.push(root)
    if (opts.keymap) {
      const dir = path.join(root, 'node_modules', 'native-keymap', 'build', 'Release')
      mkdirSync(dir, { recursive: true })
      writeFileSync(path.join(dir, 'keymapping.node'), 'stub')
    }
    if (opts.ced) {
      const dir = path.join(root, 'node_modules', 'ced', 'build', 'Release')
      mkdirSync(dir, { recursive: true })
      writeFileSync(path.join(dir, 'ced.node'), 'stub')
    }
    return root
  }

  afterEach(() => {
    while (tempRoots.length > 0) {
      const dir = tempRoots.pop()
      if (dir) rmSync(dir, { recursive: true, force: true })
    }
  })

  it('skips electron-rebuild only when INKIVA_SKIP_REBUILD_IF_CACHED=1 and cached binaries exist', () => {
    const bothPresent = makeDesktopRoot({ keymap: true, ced: true })
    const missingCed = makeDesktopRoot({ keymap: true, ced: false })
    const missingKeymap = makeDesktopRoot({ keymap: false, ced: true })

    expect(
      shouldSkipElectronRebuild({
        desktopRoot: bothPresent,
        env: { INKIVA_SKIP_REBUILD_IF_CACHED: '1' }
      })
    ).toBe(true)

    expect(
      shouldSkipElectronRebuild({
        desktopRoot: bothPresent,
        env: {}
      })
    ).toBe(false)

    expect(
      shouldSkipElectronRebuild({
        desktopRoot: bothPresent,
        env: { INKIVA_SKIP_REBUILD_IF_CACHED: '0' }
      })
    ).toBe(false)

    expect(
      shouldSkipElectronRebuild({
        desktopRoot: missingCed,
        env: { INKIVA_SKIP_REBUILD_IF_CACHED: '1' }
      })
    ).toBe(false)

    expect(
      shouldSkipElectronRebuild({
        desktopRoot: missingKeymap,
        env: { INKIVA_SKIP_REBUILD_IF_CACHED: '1' }
      })
    ).toBe(false)
  })
})
