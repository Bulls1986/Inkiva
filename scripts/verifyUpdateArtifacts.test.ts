import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { mkdtemp, mkdir, readdir, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { spawnSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import test from 'node:test'

const repositoryRoot = fileURLToPath(new URL('../', import.meta.url))
const version = '0.16.0'
const windowsInstaller = `inkiva-win-x64-${version}-setup.exe`
const macIntelZip = `inkiva-mac-x64-${version}.zip`
const macArmZip = `inkiva-mac-arm64-${version}.zip`
const macIntelDeltaZip = `inkiva-mac-x64-${version}-delta.zip`
const macIntelDeltaManifest = `inkiva-mac-x64-${version}-delta.json`
const macArmDeltaZip = `inkiva-mac-arm64-${version}-delta.zip`
const macArmDeltaManifest = `inkiva-mac-arm64-${version}-delta.json`

const releaseArtifacts = [
  windowsInstaller,
  `${windowsInstaller}.blockmap`,
  `inkiva-win-x64-${version}.zip`,
  `inkiva-mac-x64-${version}.dmg`,
  macIntelZip,
  macIntelDeltaZip,
  `inkiva-mac-arm64-${version}.dmg`,
  macArmZip,
  macArmDeltaZip
]

const deltaManifest = (arch: 'x64' | 'arm64', payloadBytes: Buffer, corruptPayloadSha = false) => ({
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
    sha256: corruptPayloadSha ? '0'.repeat(64) : sha256(payloadBytes),
    size: payloadBytes.length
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

const sha512 = (value: Buffer): string => createHash('sha512').update(value).digest('base64')
const sha256 = (value: Buffer): string => createHash('sha256').update(value).digest('hex')

const fixtureContent = (files: Map<string, Buffer>, filename: string): Buffer => {
  const content = files.get(filename)
  assert.ok(content, `missing fixture content for ${filename}`)
  return content
}

const metadata = (entries: Array<{ filename: string; digest: string; size: number }>): string => {
  const first = entries[0]
  return [
    `version: ${version}`,
    'files:',
    ...entries.flatMap(({ filename, digest, size }) => [
      `  - url: ${filename}`,
      `    sha512: ${digest}`,
      `    size: ${size}`
    ]),
    `path: ${first.filename}`,
    `sha512: ${first.digest}`,
    'releaseDate: 2026-09-14T00:00:00.000Z',
    ''
  ].join('\n')
}

const makeFixture = async(
  options: {
    includeMacMetadata?: boolean
    includeMacArmEntry?: boolean
    includeLinuxArtifact?: boolean
    includeMacDelta?: boolean
    corruptMetadata?: 'windows' | 'mac'
    corruptChecksum?: boolean
    corruptDeltaPayloadSha?: boolean
    invalidDeltaSchema?: number
    legacyUnpackedFingerprint?: boolean
    missingUnpackedReplaceDir?: boolean
    unsafeDeltaPath?: boolean
  } = {}
): Promise<{ rootDir: string; artifactsDir: string; packageJsonPath: string }> => {
  const rootDir = await mkdtemp(path.join(tmpdir(), 'inkiva-artifacts-'))
  const directory = path.join(rootDir, 'dist')
  const packageJsonPath = path.join(rootDir, 'package.json')
  await mkdir(directory, { recursive: true })
  await writeFile(packageJsonPath, JSON.stringify({ version }, null, 2))
  const files = new Map<string, Buffer>()

  for (const filename of releaseArtifacts) {
    if (options.includeMacDelta === false && /-delta\./.test(filename)) continue
    const content = Buffer.from(`fixture:${filename}\n`)
    files.set(filename, content)
    await writeFile(path.join(directory, filename), content)
  }

  if (options.includeMacDelta !== false) {
    for (const [arch, deltaZipName, deltaManifestName] of [
      ['x64', macIntelDeltaZip, macIntelDeltaManifest],
      ['arm64', macArmDeltaZip, macArmDeltaManifest]
    ] as const) {
      const payload = fixtureContent(files, deltaZipName)
      const manifestObj = deltaManifest(
        arch,
        payload,
        options.corruptDeltaPayloadSha === true && arch === 'arm64'
      )
      if (options.invalidDeltaSchema !== undefined && arch === 'arm64') {
        ;(manifestObj as { schemaVersion: number }).schemaVersion = options.invalidDeltaSchema
      }
      if (options.legacyUnpackedFingerprint && arch === 'arm64') {
        ;(manifestObj.baseFingerprint as Record<string, string>).unpackedManifestSha256 = 'f'.repeat(64)
      }
      if (options.missingUnpackedReplaceDir && arch === 'arm64') {
        manifestObj.replaceDirs = ['Contents/Resources/static']
      }
      if (options.unsafeDeltaPath && arch === 'arm64') {
        manifestObj.files.push({ path: 'Contents/../../evil', sha256: 'f'.repeat(64) })
      }
      const manifestBytes = Buffer.from(JSON.stringify(manifestObj, null, 2))
      files.set(deltaManifestName, manifestBytes)
      await writeFile(path.join(directory, deltaManifestName), manifestBytes)
    }
  }

  if (options.includeLinuxArtifact) {
    const filename = `inkiva-linux-${version}.AppImage`
    const content = Buffer.from(`fixture:${filename}\n`)
    files.set(filename, content)
    await writeFile(path.join(directory, filename), content)
  }

  const windowsEntry = {
    filename: windowsInstaller,
    digest: sha512(fixtureContent(files, windowsInstaller)),
    size: fixtureContent(files, windowsInstaller).length
  }
  if (options.corruptMetadata === 'windows') windowsEntry.digest = 'invalid-windows-sha512'
  const latestYaml = metadata([windowsEntry])
  await writeFile(path.join(directory, 'latest.yml'), latestYaml)
  files.set('latest.yml', Buffer.from(latestYaml))

  if (options.includeMacMetadata !== false) {
    const macEntries = [
      {
        filename: macIntelZip,
        digest: sha512(fixtureContent(files, macIntelZip)),
        size: fixtureContent(files, macIntelZip).length
      }
    ]
    if (options.includeMacArmEntry !== false) {
      macEntries.push({
        filename: macArmZip,
        digest: sha512(fixtureContent(files, macArmZip)),
        size: fixtureContent(files, macArmZip).length
      })
    }
    if (options.corruptMetadata === 'mac') { macEntries[macEntries.length - 1].digest = 'invalid-mac-sha512' }
    const latestMacYaml = metadata(macEntries)
    await writeFile(path.join(directory, 'latest-mac.yml'), latestMacYaml)
    files.set('latest-mac.yml', Buffer.from(latestMacYaml))
  }

  const checksumFiles = (await readdir(directory)).sort()
  const checksumLines = await Promise.all(
    checksumFiles.map(async(filename) => {
      const content = await readFile(path.join(directory, filename))
      const digest =
        options.corruptChecksum && filename === windowsInstaller ? '0'.repeat(64) : sha256(content)
      return `${digest}  ${filename}`
    })
  )
  await writeFile(path.join(directory, 'SHA256SUMS.txt'), `${checksumLines.join('\n')}\n`)

  return { rootDir, artifactsDir: directory, packageJsonPath }
}

const runVerifier = (
  artifactsDir: string,
  options: { tag?: string; packageJsonPath?: string } = {}
) => {
  const env: NodeJS.ProcessEnv = {
    ...process.env,
    GITHUB_REF_NAME: options.tag ?? `v${version}`,
    UPDATE_ARTIFACTS_DIR: artifactsDir
  }
  if (options.packageJsonPath) {
    env.UPDATE_PACKAGE_JSON_PATH = options.packageJsonPath
  } else {
    delete env.UPDATE_PACKAGE_JSON_PATH
  }
  return spawnSync(process.execPath, ['--import', 'tsx', 'scripts/verifyUpdateArtifacts.ts'], {
    cwd: repositoryRoot,
    env,
    encoding: 'utf8'
  })
}

const assertRejected = (result: ReturnType<typeof runVerifier>, expected: RegExp): void => {
  assert.notEqual(result.status, 0, `${result.stdout}\n${result.stderr}`)
  assert.match(`${result.stdout}\n${result.stderr}`, expected)
}

test('accepts a complete Windows and dual-architecture macOS artifact set', async() => {
  const { rootDir, artifactsDir, packageJsonPath } = await makeFixture()
  try {
    const result = runVerifier(artifactsDir, { packageJsonPath })
    assert.equal(result.status, 0, `${result.stdout}\n${result.stderr}`)
  } finally {
    await rm(rootDir, { recursive: true, force: true })
  }
})

test('requires latest-mac.yml for a stable release', async() => {
  const { rootDir, artifactsDir, packageJsonPath } = await makeFixture({ includeMacMetadata: false })
  try {
    assertRejected(runVerifier(artifactsDir, { packageJsonPath }), /latest-mac\.yml/)
  } finally {
    await rm(rootDir, { recursive: true, force: true })
  }
})

test('requires both official macOS architecture entries in latest-mac.yml', async() => {
  const { rootDir, artifactsDir, packageJsonPath } = await makeFixture({ includeMacArmEntry: false })
  try {
    assertRejected(
      runVerifier(artifactsDir, { packageJsonPath }),
      /mac-arm64|macOS.*architecture|latest-mac\.yml/i
    )
  } finally {
    await rm(rootDir, { recursive: true, force: true })
  }
})

test('verifies SHA-512 metadata against the bytes of each updater artifact', async() => {
  const { rootDir, artifactsDir, packageJsonPath } = await makeFixture({ corruptMetadata: 'windows' })
  try {
    assertRejected(runVerifier(artifactsDir, { packageJsonPath }), /sha512|checksum/i)
  } finally {
    await rm(rootDir, { recursive: true, force: true })
  }
})

test('verifies the generated SHA256SUMS.txt values', async() => {
  const { rootDir, artifactsDir, packageJsonPath } = await makeFixture({ corruptChecksum: true })
  try {
    assertRejected(runVerifier(artifactsDir, { packageJsonPath }), /SHA256SUMS|checksum/i)
  } finally {
    await rm(rootDir, { recursive: true, force: true })
  }
})

test('rejects unsupported Linux release artifacts', async() => {
  const { rootDir, artifactsDir, packageJsonPath } = await makeFixture({ includeLinuxArtifact: true })
  try {
    assertRejected(runVerifier(artifactsDir, { packageJsonPath }), /Linux|unsupported/i)
  } finally {
    await rm(rootDir, { recursive: true, force: true })
  }
})

test('skips stable updater checks for prerelease tag matching desktop package.json', async() => {
  const rootDir = await mkdtemp(path.join(tmpdir(), 'inkiva-prerelease-'))
  const packageJsonPath = path.join(rootDir, 'package.json')
  try {
    await writeFile(packageJsonPath, JSON.stringify({ version: '0.16.0-rc.2' }, null, 2))
    const result = runVerifier(rootDir, { tag: 'v0.16.0-rc.2', packageJsonPath })
    assert.equal(result.status, 0, `${result.stdout}\n${result.stderr}`)
    assert.match(result.stdout, /Skipping stable updater artifact checks for prerelease v0\.16\.0-rc\.2\./)
  } finally {
    await rm(rootDir, { recursive: true, force: true })
  }
})

test('requires macOS delta artifacts and rejects tampered delta manifests', async() => {
  const missing = await makeFixture({ includeMacDelta: false })
  try {
    assertRejected(runVerifier(missing.artifactsDir, { packageJsonPath: missing.packageJsonPath }), /delta/i)
  } finally {
    await rm(missing.rootDir, { recursive: true, force: true })
  }

  const badSha = await makeFixture({ corruptDeltaPayloadSha: true })
  try {
    assertRejected(runVerifier(badSha.artifactsDir, { packageJsonPath: badSha.packageJsonPath }), /delta.*sha256|payload/i)
  } finally {
    await rm(badSha.rootDir, { recursive: true, force: true })
  }

  const badSchema = await makeFixture({ invalidDeltaSchema: 1 })
  try {
    assertRejected(runVerifier(badSchema.artifactsDir, { packageJsonPath: badSchema.packageJsonPath }), /schemaVersion/i)
  } finally {
    await rm(badSchema.rootDir, { recursive: true, force: true })
  }

  const legacyFp = await makeFixture({ legacyUnpackedFingerprint: true })
  try {
    assertRejected(
      runVerifier(legacyFp.artifactsDir, { packageJsonPath: legacyFp.packageJsonPath }),
      /unpackedManifestSha256/i
    )
  } finally {
    await rm(legacyFp.rootDir, { recursive: true, force: true })
  }

  const missingUnpacked = await makeFixture({ missingUnpackedReplaceDir: true })
  try {
    assertRejected(
      runVerifier(missingUnpacked.artifactsDir, { packageJsonPath: missingUnpacked.packageJsonPath }),
      /app\.asar\.unpacked|replaceDirs/i
    )
  } finally {
    await rm(missingUnpacked.rootDir, { recursive: true, force: true })
  }

  const unsafePath = await makeFixture({ unsafeDeltaPath: true })
  try {
    assertRejected(runVerifier(unsafePath.artifactsDir, { packageJsonPath: unsafePath.packageJsonPath }), /unsafe|path/i)
  } finally {
    await rm(unsafePath.rootDir, { recursive: true, force: true })
  }
})
