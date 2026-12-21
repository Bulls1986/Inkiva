import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { spawnSync } from 'node:child_process'
import { mkdtemp, mkdir, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import test from 'node:test'
import { fileURLToPath } from 'node:url'
import {
  isMainEntrypoint,
  refreshWindowsUpdateMetadata
} from './refreshWindowsUpdateMetadata.ts'

const repositoryRoot = fileURLToPath(new URL('../', import.meta.url))
const sha512 = (value: Buffer): string => createHash('sha512').update(value).digest('base64')
const sha256 = (value: Buffer): string => createHash('sha256').update(value).digest('hex')

test('rebuilds blockmap and refreshes latest.yml after signing so verifyUpdateArtifacts passes', async() => {
  const pkg = JSON.parse(
    await readFile(path.join(repositoryRoot, 'packages/desktop/package.json'), 'utf8')
  ) as { version: string }
  const version = pkg.version
  const root = await mkdtemp(path.join(tmpdir(), 'inkiva-win-signing-'))

  try {
    const sourceRoot = path.join(root, 'artifacts')
    const winDir = path.join(sourceRoot, 'inkiva-windows-x64')
    const macX64Dir = path.join(sourceRoot, 'inkiva-macos-x64')
    const macArmDir = path.join(sourceRoot, 'inkiva-macos-arm64')
    const distDir = path.join(root, 'dist')
    await Promise.all([winDir, macX64Dir, macArmDir].map((dir) => mkdir(dir, { recursive: true })))

    const setupName = `inkiva-win-x64-${version}-setup.exe`
    const winZipName = `inkiva-win-x64-${version}.zip`
    const unsignedSetup = Buffer.from('unsigned-nsis-installer-bytes')
    const unsignedZip = Buffer.from('unsigned-portable-zip-bytes')
    await writeFile(path.join(winDir, setupName), unsignedSetup)
    await writeFile(path.join(winDir, `${setupName}.blockmap`), Buffer.from('stale-blockmap'))
    await writeFile(path.join(winDir, winZipName), unsignedZip)

    await writeFile(
      path.join(winDir, 'latest.yml'),
      [
        `version: ${version}`,
        'files:',
        `  - url: ${setupName}`,
        `    sha512: ${sha512(unsignedSetup)}`,
        `    size: ${unsignedSetup.length}`,
        `path: ${setupName}`,
        `sha512: ${sha512(unsignedSetup)}`,
        'releaseDate: 2026-12-12T00:00:00.000Z',
        ''
      ].join('\n')
    )

    // Simulate post-build signing changing the installer and zip bytes.
    const signedSetup = Buffer.from('signed-nsis-installer-bytes-with-authenticode-signature')
    const signedZip = Buffer.from('repackaged-signed-portable-zip-bytes')
    await writeFile(path.join(winDir, setupName), signedSetup)
    await writeFile(path.join(winDir, winZipName), signedZip)

    const result = await refreshWindowsUpdateMetadata({
      distDir: winDir,
      repoRoot: repositoryRoot
    })
    assert.equal(path.basename(result.setupExe), setupName)
    assert.equal(path.basename(result.blockmapFile), `${setupName}.blockmap`)

    const refreshedBlockmap = await readFile(path.join(winDir, `${setupName}.blockmap`))
    assert.ok(refreshedBlockmap.length > 0)
    assert.notEqual(refreshedBlockmap.toString('utf8'), 'stale-blockmap')

    const refreshedLatest = await readFile(path.join(winDir, 'latest.yml'), 'utf8')
    assert.match(refreshedLatest, new RegExp(sha512(signedSetup).replace(/[+/=]/g, '\\$&')))
    assert.match(refreshedLatest, new RegExp(`size: ${signedSetup.length}`))

    // Prepare macOS artifacts so assembleReleaseArtifacts + verifyUpdateArtifacts run end-to-end.
    const macX64Zip = Buffer.from('mac-x64-zip')
    const macArmZip = Buffer.from('mac-arm-zip')
    const macX64DeltaZip = Buffer.from('mac-x64-delta-zip')
    const macArmDeltaZip = Buffer.from('mac-arm-delta-zip')
    const makeDeltaManifest = (arch: 'x64' | 'arm64', payload: Buffer) =>
      JSON.stringify({
        schemaVersion: 2,
        version,
        arch,
        electronVersion: '45.6.1',
        baseFingerprint: {
          executableSha256: 'a'.repeat(64),
          frameworkSha256: 'b'.repeat(64)
        },
        payload: {
          file: `inkiva-mac-${arch}-${version}-delta.zip`,
          sha256: sha256(payload),
          size: payload.length
        },
        replaceDirs: ['Contents/Resources/static', 'Contents/Resources/app.asar.unpacked'],
        files: [
          { path: 'Contents/Info.plist', sha256: 'd'.repeat(64) },
          { path: 'Contents/Resources/app.asar', sha256: 'e'.repeat(64) },
          {
            path: 'Contents/Resources/app.asar.unpacked/node_modules/ced/ced.node',
            sha256: 'c'.repeat(64)
          }
        ]
      })

    await writeFile(path.join(macX64Dir, `inkiva-mac-x64-${version}.dmg`), Buffer.from('mac-x64-dmg'))
    await writeFile(path.join(macX64Dir, `inkiva-mac-x64-${version}.zip`), macX64Zip)
    await writeFile(path.join(macX64Dir, `inkiva-mac-x64-${version}-delta.zip`), macX64DeltaZip)
    await writeFile(
      path.join(macX64Dir, `inkiva-mac-x64-${version}-delta.json`),
      makeDeltaManifest('x64', macX64DeltaZip)
    )
    await writeFile(
      path.join(macX64Dir, 'latest-mac.yml'),
      [
        `version: ${version}`,
        'files:',
        `  - url: inkiva-mac-x64-${version}.zip`,
        `    sha512: ${sha512(macX64Zip)}`,
        `    size: ${macX64Zip.length}`,
        `path: inkiva-mac-x64-${version}.zip`,
        `sha512: ${sha512(macX64Zip)}`,
        ''
      ].join('\n')
    )
    await writeFile(path.join(macArmDir, `inkiva-mac-arm64-${version}.dmg`), Buffer.from('mac-arm-dmg'))
    await writeFile(path.join(macArmDir, `inkiva-mac-arm64-${version}.zip`), macArmZip)
    await writeFile(path.join(macArmDir, `inkiva-mac-arm64-${version}-delta.zip`), macArmDeltaZip)
    await writeFile(
      path.join(macArmDir, `inkiva-mac-arm64-${version}-delta.json`),
      makeDeltaManifest('arm64', macArmDeltaZip)
    )
    await writeFile(
      path.join(macArmDir, 'latest-mac.yml'),
      [
        `version: ${version}`,
        'files:',
        `  - url: inkiva-mac-arm64-${version}.zip`,
        `    sha512: ${sha512(macArmZip)}`,
        `    size: ${macArmZip.length}`,
        `path: inkiva-mac-arm64-${version}.zip`,
        `sha512: ${sha512(macArmZip)}`,
        ''
      ].join('\n')
    )

    const assemble = spawnSync(
      process.execPath,
      ['--import', 'tsx', 'scripts/assembleReleaseArtifacts.ts', sourceRoot, distDir],
      { cwd: repositoryRoot, encoding: 'utf8' }
    )
    assert.equal(assemble.status, 0, `${assemble.stdout}\n${assemble.stderr}`)

    const verify = spawnSync(
      process.execPath,
      ['--import', 'tsx', 'scripts/verifyUpdateArtifacts.ts'],
      {
        cwd: repositoryRoot,
        encoding: 'utf8',
        env: {
          ...process.env,
          UPDATE_ARTIFACTS_DIR: distDir,
          GITHUB_REF_NAME: `v${version}`
        }
      }
    )
    assert.equal(verify.status, 0, `${verify.stdout}\n${verify.stderr}`)
  } finally {
    await rm(root, { recursive: true, force: true })
  }
})

test('isMainEntrypoint handles Windows drive-letter file URLs and CLI subprocess invocation', async() => {
  assert.equal(
    isMainEntrypoint(
      'file:///D:/repo/scripts/refreshWindowsUpdateMetadata.ts',
      'D:\\repo\\scripts\\refreshWindowsUpdateMetadata.ts',
      true
    ),
    true
  )
  assert.equal(
    isMainEntrypoint(
      'file:///D:/repo/scripts/refreshWindowsUpdateMetadata.ts',
      'D:\\repo\\scripts\\other.ts',
      true
    ),
    false
  )
  assert.equal(
    isMainEntrypoint('file:///D:/repo/scripts/refreshWindowsUpdateMetadata.ts', undefined, true),
    false
  )

  const root = await mkdtemp(path.join(tmpdir(), 'inkiva-win-cli-'))
  try {
    const setupName = 'inkiva-win-x64-0.11.0-setup.exe'
    const setupBytes = Buffer.from('cli-signed-installer')
    await writeFile(path.join(root, setupName), setupBytes)
    await writeFile(
      path.join(root, 'latest.yml'),
      [
        'version: 0.11.0',
        'files:',
        `  - url: ${setupName}`,
        '    sha512: stale-sha512',
        '    size: 1',
        `path: ${setupName}`,
        'sha512: stale-sha512',
        ''
      ].join('\n')
    )

    const cli = spawnSync(
      process.execPath,
      ['--import', 'tsx', 'scripts/refreshWindowsUpdateMetadata.ts', root],
      { cwd: repositoryRoot, encoding: 'utf8' }
    )
    assert.equal(cli.status, 0, `${cli.stdout}\n${cli.stderr}`)
    assert.match(cli.stdout, /Refreshed Windows blockmap/)

    const updatedLatest = await readFile(path.join(root, 'latest.yml'), 'utf8')
    assert.match(updatedLatest, new RegExp(sha512(setupBytes).replace(/[+/=]/g, '\\$&')))
    assert.match(updatedLatest, new RegExp(`size: ${setupBytes.length}`))
  } finally {
    await rm(root, { recursive: true, force: true })
  }
})
