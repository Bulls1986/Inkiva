import fs from 'node:fs'
import path from 'node:path'
import { describe, expect, it } from 'vitest'

const desktopRoot = path.resolve(__dirname, '../../../')
const repositoryRoot = path.resolve(desktopRoot, '../..')

const readRepoFile = (relativePath: string): string =>
  fs.readFileSync(path.join(repositoryRoot, relativePath), 'utf8')

const withoutCommentOnlyLines = (source: string): string =>
  source
    .split('\n')
    .filter((line) => !line.trimStart().startsWith('#'))
    .join('\n')

describe('official platform and release contract', () => {
  it('keeps desktop packaging and scripts limited to official targets', () => {
    const builder = readRepoFile('packages/desktop/electron-builder.yml')
    const rootPackage = JSON.parse(readRepoFile('package.json')) as {
      scripts: Record<string, string>
    }
    const desktopPackage = JSON.parse(readRepoFile('packages/desktop/package.json')) as {
      scripts: Record<string, string>
    }

    expect(builder).toMatch(/^win:\s*$/m)
    expect(builder).toMatch(/^mac:\s*$/m)
    expect(builder).toMatch(/^\s+- target: 'nsis'$/m)
    expect(builder).toMatch(/^\s+- target: 'zip'$/m)
    expect(builder).toMatch(/artifactName: 'inkiva-win-\$\{arch\}-\$\{version\}\.\$\{ext\}'/)
    expect(builder).toMatch(/artifactName: 'inkiva-mac-\$\{arch\}-\$\{version\}\.\$\{ext\}'/)
    expect(builder).not.toMatch(/^linux:\s*$/m)
    expect(builder).not.toMatch(/inkiva-linux|AppImage|snap|tar\.gz/)

    for (const scripts of [rootPackage.scripts, desktopPackage.scripts]) {
      expect(scripts['build:win:arm64']).toBeUndefined()
      expect(scripts['build:linux']).toBeUndefined()
    }
    expect(rootPackage.scripts['test:release']).toContain('scripts/assembleReleaseArtifacts.test.ts')
    expect(rootPackage.scripts['test:release']).toContain('scripts/verifyUpdateArtifacts.test.ts')
    expect(rootPackage.scripts['test:release']).toContain('scripts/buildMacDeltaArtifact.test.ts')
  })

  it('builds only Windows x64 and both macOS architectures', () => {
    const workflows = [
      readRepoFile('.github/workflows/build.yml'),
      readRepoFile('.github/workflows/release.yml')
    ]

    for (const workflow of workflows) {
      const active = withoutCommentOnlyLines(workflow)
      expect(active).toMatch(/name: windows-x64/)
      expect(active).toMatch(/name: macos-x64/)
      expect(active).toMatch(/name: macos-arm64/)
      expect(active).not.toMatch(/^\s+platform: linux\s*$/m)
      expect(active).not.toMatch(/build:linux/)
      expect(active).not.toMatch(/dist\/\*\.(?:AppImage|snap|deb|rpm|tar\.gz)/)
      expect(active).not.toMatch(/name: (?:linux|win-arm64)/)
    }

    const releaseWorkflow = readRepoFile('.github/workflows/release.yml')
    const buildWorkflow = readRepoFile('.github/workflows/build.yml')
    const assemblyScript = readRepoFile('scripts/assembleReleaseArtifacts.ts')

    for (const workflow of [releaseWorkflow]) {
      expect(workflow).toMatch(/name: Package smoke/)
      expect(workflow).toMatch(/Download packaged artifact/)
      expect(workflow).toMatch(/smokeWindowsPackage\.ps1 dist/)
      expect(workflow).toMatch(/smokeMacPackage\.sh dist/)
      expect(workflow).toMatch(/Build application/)
      expect(workflow).toMatch(/package:(?:win|mac):\$\{\{ matrix\.arch \}\}/)
    }

    // build.yml runs package smoke inline after packaging and before uploading artifacts
    expect(buildWorkflow).toMatch(/Build application/)
    expect(buildWorkflow).toMatch(/package:(?:win|mac):\$\{\{ matrix\.arch \}\}/)
    expect(buildWorkflow).toMatch(/smokeWindowsPackage\.ps1 dist/)
    expect(buildWorkflow).toMatch(/smokeMacPackage\.sh dist/)
    expect(buildWorkflow).not.toMatch(/^\s{2}package-smoke:\s*$/m)
    expect(buildWorkflow).toMatch(/needs: \[detect-mode, run-on-pr-head\]/)
    expect(buildWorkflow).not.toMatch(/needs: \[detect-mode, package-smoke\]/)

    const macBuildIndex = buildWorkflow.indexOf('name: Build macOS delta artifacts')
    const winBuildIndex = buildWorkflow.indexOf('name: build-win')
    const winSmokeIndex = buildWorkflow.indexOf('smokeWindowsPackage.ps1 dist')
    const macSmokeIndex = buildWorkflow.indexOf('smokeMacPackage.sh dist')
    const uploadIndex = buildWorkflow.indexOf('name: Upload artifact')
    expect(macBuildIndex).toBeGreaterThan(-1)
    expect(winBuildIndex).toBeGreaterThan(-1)
    expect(winSmokeIndex).toBeGreaterThan(winBuildIndex)
    expect(macSmokeIndex).toBeGreaterThan(macBuildIndex)
    expect(uploadIndex).toBeGreaterThan(winSmokeIndex)
    expect(uploadIndex).toBeGreaterThan(macSmokeIndex)

    expect(releaseWorkflow).toMatch(/path: artifact-downloads/)
    expect(releaseWorkflow).toMatch(/assembleReleaseArtifacts\.ts artifact-downloads dist/)
    expect(releaseWorkflow).toMatch(/needs: \[build, package-smoke\]/)
    expect(releaseWorkflow).toMatch(/dist\/\*\.blockmap/)
    expect(releaseWorkflow).toMatch(/dist\/latest\*\.yml/)
    expect(releaseWorkflow).not.toMatch(/dist\/\*\.yml/)
    expect(releaseWorkflow).toMatch(/Verify stable updater artifact contract/)
    expect(assemblyScript).toMatch(/Expected exactly two macOS updater metadata files/)
    expect(assemblyScript).toMatch(/inkiva-mac-x64-\$\{version\}\.zip/)
    expect(assemblyScript).toMatch(/inkiva-mac-arm64-\$\{version\}\.zip/)
    expect(assemblyScript).toMatch(/SHA256SUMS\.txt/)
  })

  it('uses normal compression, ULFO DMG format, and force-detach fallback in macOS smoke cleanup', () => {
    const builder = readRepoFile('packages/desktop/electron-builder.yml')
    const smokeMacScript = readRepoFile('scripts/smokeMacPackage.sh')
    const dmgSection = builder.match(/^dmg:\r?\n((?:[ \t]+.*\r?\n?|\r?\n)*)/m)?.[1] ?? ''
    expect(builder).toMatch(/^compression: normal\s*$/m)
    expect(dmgSection).toMatch(/^ {2}format: ULFO\s*$/m)
    expect(smokeMacScript).toMatch(/hdiutil detach -force "\$mount_dir"/)
  })

  it('retains the Ubuntu host for the desktop E2E workflow', () => {
    const e2eWorkflow = readRepoFile('.github/workflows/e2e.yml')
    expect(e2eWorkflow).toMatch(/runs-on: ubuntu-24\.04/)
    expect(e2eWorkflow).toMatch(/xvfb-run --auto-servernum pnpm test:e2e/)
  })
})
