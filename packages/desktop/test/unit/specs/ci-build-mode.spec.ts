import { describe, expect, it } from 'vitest'
import {
  decideBuildMode,
  isSensitivePackagingPath
} from '../../../../../scripts/buildModePolicy.mjs'

describe('PR Build detect-mode policy', () => {
  it('flags packaging-sensitive file paths and ignores regular app/docs/test changes', () => {
    const sensitive = [
      'packages/desktop/electron-builder.yml',
      'packages/desktop/electron-builder-extra.json',
      'packages/desktop/build/entitlements.mac.plist',
      'packages/desktop/patches/native-keymap+3.4.0.patch',
      'packages/desktop/patches/foo.test.ts.patch',
      'scripts/smokeMacPackage.sh',
      'scripts/smokeWindowsPackage.ps1',
      'scripts/assembleReleaseArtifacts.ts',
      'scripts/verifyUpdateArtifacts.ts',
      'scripts/postinstall.ts',
      'scripts/buildModePolicy.mjs',
      '.github/workflows/build.yml',
      '.github/workflows/release.yml'
    ]
    for (const file of sensitive) {
      expect(isSensitivePackagingPath(file), `expected sensitive: ${file}`).toBe(true)
    }

    const nonSensitive = [
      'packages/desktop/src/main/index.ts',
      'packages/desktop/src/renderer/src/pages/app.vue',
      'packages/desktop/test/e2e/launch.spec.ts',
      'packages/desktop/test/unit/specs/exportHtml.spec.ts',
      'scripts/assembleReleaseArtifacts.test.ts',
      'scripts/verifyUpdateArtifacts.test.ts',
      'scripts/smokeMacPackage.spec.mjs',
      'scripts/buildModePolicy.test.cjs',
      'scripts/packagingManifests.test.jsx',
      '.github/workflows/e2e.yml',
      'scripts/minify-locales.ts',
      'docs/engineering/README.md'
    ]
    for (const file of nonSensitive) {
      expect(isSensitivePackagingPath(file), `expected non-sensitive: ${file}`).toBe(false)
    }
  })

  it('forces full_package on push and workflow_dispatch events', () => {
    expect(decideBuildMode({ eventName: 'push', labels: [], changedFiles: [] })).toEqual({
      fullPackage: true,
      reason: 'event:push'
    })
    expect(
      decideBuildMode({ eventName: 'workflow_dispatch', labels: [], changedFiles: [] })
    ).toEqual({
      fullPackage: true,
      reason: 'event:workflow_dispatch'
    })
  })

  it('forces full_package when build-installers label is present on pull_request', () => {
    expect(
      decideBuildMode({
        eventName: 'pull_request',
        labels: ['bug', 'build-installers'],
        changedFiles: ['packages/desktop/src/main/index.ts']
      })
    ).toEqual({
      fullPackage: true,
      reason: 'label:build-installers'
    })
  })

  it('selects compile-only fast mode for regular PRs without sensitive files or label', () => {
    expect(
      decideBuildMode({
        eventName: 'pull_request',
        labels: ['enhancement'],
        changedFiles: [
          'packages/desktop/src/renderer/src/components/sideBar/search.vue',
          'packages/desktop/test/unit/specs/exportHtml.spec.ts'
        ]
      })
    ).toEqual({
      fullPackage: false,
      reason: 'compile-only-pr'
    })
  })

  it('does not trigger full_package for test-only changes in scripts', () => {
    expect(
      decideBuildMode({
        eventName: 'pull_request',
        labels: [],
        changedFiles: [
          'scripts/assembleReleaseArtifacts.test.ts',
          'scripts/verifyUpdateArtifacts.test.ts'
        ]
      })
    ).toEqual({
      fullPackage: false,
      reason: 'compile-only-pr'
    })
  })

  it('selects full_package when any changed file in a PR hits a packaging-sensitive path', () => {
    expect(
      decideBuildMode({
        eventName: 'pull_request',
        labels: [],
        changedFiles: [
          'packages/desktop/src/main/index.ts',
          'scripts/postinstall.ts'
        ]
      })
    ).toEqual({
      fullPackage: true,
      reason: 'path:scripts/postinstall.ts'
    })
  })
})
