import { createHash } from 'node:crypto'
import fs from 'node:fs'
import path from 'node:path'

const root = process.cwd()
const dist = path.resolve(root, process.env.UPDATE_ARTIFACTS_DIR ?? 'dist')
const tag = process.env.GITHUB_REF_NAME ?? process.argv[2]

const readJson = <T>(filePath: string): T => JSON.parse(fs.readFileSync(filePath, 'utf8')) as T
const fail = (message: string): never => {
  console.error(`::error::${message}`)
  process.exit(1)
}

type UpdateFileEntry = {
  url: string
  sha512: string
  size?: number
}

type UpdateMetadata = {
  version: string
  files: UpdateFileEntry[]
  path?: string
  sha512?: string
}

const scalar = (value: string): string => value.trim().replace(/^['"]|['"]$/g, '')

const parseUpdateMetadata = (filename: string, source: string): UpdateMetadata => {
  const versionMatch = source.match(/^version:\s*(.+?)\s*$/m)
  if (!versionMatch) fail(`${filename} is missing a version`)

  const lines = source.split(/\r?\n/)
  const files: UpdateFileEntry[] = []
  for (let index = 0; index < lines.length; index += 1) {
    const urlMatch = lines[index].match(/^\s*-\s+url:\s*(.+?)\s*$/)
    if (!urlMatch) continue

    let sha512: string | undefined
    let size: number | undefined
    for (let next = index + 1; next < lines.length; next += 1) {
      if (/^\s*-\s+url:\s*/.test(lines[next])) break
      const shaMatch = lines[next].match(/^\s+sha512:\s*(.+?)\s*$/)
      if (shaMatch) sha512 = scalar(shaMatch[1])
      const sizeMatch = lines[next].match(/^\s+size:\s*(\d+)\s*$/)
      if (sizeMatch) size = Number(sizeMatch[1])
    }
    if (!sha512) fail(`${filename} has a file entry without sha512 metadata`)
    files.push({ url: scalar(urlMatch[1]), sha512, ...(size === undefined ? {} : { size }) })
  }

  const pathMatch = source.match(/^path:\s*(.+?)\s*$/m)
  const sha512Match = source.match(/^sha512:\s*(.+?)\s*$/m)
  return {
    version: scalar(versionMatch[1]),
    files,
    ...(pathMatch ? { path: scalar(pathMatch[1]) } : {}),
    ...(sha512Match ? { sha512: scalar(sha512Match[1]) } : {})
  }
}

const hash = (
  filePath: string,
  algorithm: 'sha256' | 'sha512',
  encoding: 'hex' | 'base64'
): string => createHash(algorithm).update(fs.readFileSync(filePath)).digest(encoding)

const ensureArtifactName = (filename: string, metadataFilename: string): void => {
  if (path.basename(filename) !== filename) {
    fail(`${metadataFilename} contains an unsafe artifact path: ${filename}`)
  }
}

const verifyMetadata = ({
  dist,
  filename,
  expectedVersion,
  allowedFiles,
  requiredFiles
}: {
  dist: string
  filename: string
  expectedVersion: string
  allowedFiles: Set<string>
  requiredFiles: Set<string>
}): void => {
  const metadataPath = path.join(dist, filename)
  const metadata = parseUpdateMetadata(filename, fs.readFileSync(metadataPath, 'utf8'))
  if (metadata.version !== expectedVersion) {
    fail(`${filename} does not describe version ${expectedVersion}`)
  }
  if (metadata.files.length === 0) fail(`${filename} does not contain any update files`)
  if (!metadata.path || !metadata.sha512) {
    fail(`${filename} is missing top-level path/sha512 metadata`)
  }

  const seenFiles = new Set<string>()
  for (const entry of metadata.files) {
    ensureArtifactName(entry.url, filename)
    if (!allowedFiles.has(entry.url)) {
      fail(`${filename} references an unsupported artifact: ${entry.url}`)
    }
    if (seenFiles.has(entry.url)) { fail(`${filename} contains duplicate artifact metadata: ${entry.url}`) }
    seenFiles.add(entry.url)

    const artifactPath = path.join(dist, entry.url)
    if (!fs.existsSync(artifactPath)) fail(`${filename} references missing artifact: ${entry.url}`)
    const actualSha512 = hash(artifactPath, 'sha512', 'base64')
    if (entry.sha512 !== actualSha512) {
      fail(`${filename} has an invalid sha512 for ${entry.url}`)
    }
    if (entry.size !== undefined && entry.size !== fs.statSync(artifactPath).size) {
      fail(`${filename} has an invalid size for ${entry.url}`)
    }
  }

  for (const requiredFile of requiredFiles) {
    if (!seenFiles.has(requiredFile)) {
      fail(`${filename} does not describe required artifact: ${requiredFile}`)
    }
  }

  ensureArtifactName(metadata.path, filename)
  if (!allowedFiles.has(metadata.path)) { fail(`${filename} has an unsupported top-level path: ${metadata.path}`) }
  const topLevelPath = path.join(dist, metadata.path)
  if (!fs.existsSync(topLevelPath)) { fail(`${filename} references missing top-level artifact: ${metadata.path}`) }
  if (metadata.sha512 !== hash(topLevelPath, 'sha512', 'base64')) {
    fail(`${filename} has an invalid top-level sha512 for ${metadata.path}`)
  }
}

if (!tag || !tag.startsWith('v')) fail('GITHUB_REF_NAME must be a v-prefixed release tag')

const packageJsonPath = process.env.UPDATE_PACKAGE_JSON_PATH
  ? path.resolve(root, process.env.UPDATE_PACKAGE_JSON_PATH)
  : path.join(root, 'packages/desktop/package.json')
const packageJson = readJson<{ version: string }>(packageJsonPath)
const version = tag.slice(1)
if (packageJson.version !== version) {
  fail(
    `Release tag ${tag} does not match packages/desktop/package.json version ${packageJson.version}`
  )
}

const builderConfig = fs.readFileSync(
  path.join(root, 'packages/desktop/electron-builder.yml'),
  'utf8'
)
for (const expected of [
  'provider: generic',
  'url: https://dl.inkiva.net/releases/latest',
  'differentialPackage: true'
]) {
  if (!builderConfig.includes(expected)) fail(`electron-builder.yml is missing '${expected}'`)
}
if (/^linux:\s*$/m.test(builderConfig)) { fail('electron-builder.yml must not define a Linux release target') }

// Beta/RC releases intentionally have no production updater channel. They
// still get their normal release assets, but the stable Windows metadata
// contract is only meaningful for a stable version.
if (version.includes('-')) {
  console.log(`Skipping stable updater artifact checks for prerelease ${tag}.`)
  process.exit(0)
}

const requiredFiles = [
  `inkiva-win-x64-${version}-setup.exe`,
  `inkiva-win-x64-${version}-setup.exe.blockmap`,
  `inkiva-win-x64-${version}.zip`,
  `inkiva-mac-x64-${version}.dmg`,
  `inkiva-mac-x64-${version}.zip`,
  `inkiva-mac-x64-${version}-delta.zip`,
  `inkiva-mac-x64-${version}-delta.json`,
  `inkiva-mac-arm64-${version}.dmg`,
  `inkiva-mac-arm64-${version}.zip`,
  `inkiva-mac-arm64-${version}-delta.zip`,
  `inkiva-mac-arm64-${version}-delta.json`,
  'latest.yml',
  'latest-mac.yml',
  'SHA256SUMS.txt'
]

const unsupportedReleaseFile =
  /^(?:inkiva-linux-|inkiva-win-arm64-|latest-linux\.yml)|\.(?:AppImage|snap|deb|rpm|tar\.gz)$/
for (const filename of fs.readdirSync(dist)) {
  if (unsupportedReleaseFile.test(filename)) {
    fail(`Unsupported release artifact present: ${filename}`)
  }
}

for (const filename of requiredFiles) {
  if (!fs.existsSync(path.join(dist, filename))) fail(`Missing release artifact: ${filename}`)
}

verifyMetadata({
  dist,
  filename: 'latest.yml',
  expectedVersion: version,
  allowedFiles: new Set([`inkiva-win-x64-${version}-setup.exe`, `inkiva-win-x64-${version}.zip`]),
  requiredFiles: new Set([`inkiva-win-x64-${version}-setup.exe`])
})
verifyMetadata({
  dist,
  filename: 'latest-mac.yml',
  expectedVersion: version,
  allowedFiles: new Set([
    `inkiva-mac-x64-${version}.dmg`,
    `inkiva-mac-x64-${version}.zip`,
    `inkiva-mac-arm64-${version}.dmg`,
    `inkiva-mac-arm64-${version}.zip`
  ]),
  requiredFiles: new Set([`inkiva-mac-x64-${version}.zip`, `inkiva-mac-arm64-${version}.zip`])
})

const HEX64_REGEXP = /^[a-f0-9]{64}$/i

const isSafeDeltaRelativePath = (relPath: string): boolean => {
  if (!relPath || relPath.startsWith('/') || relPath.includes('\\') || relPath.includes('\0')) {
    return false
  }
  const segments = relPath.split('/')
  if (segments.some((segment) => segment === '' || segment === '.' || segment === '..')) {
    return false
  }
  return (
    relPath === 'Contents/Info.plist' ||
    relPath === 'Contents/Resources/app.asar' ||
    relPath.startsWith('Contents/Resources/static/') ||
    relPath.startsWith('Contents/Resources/icons/') ||
    relPath.startsWith('Contents/Resources/app.asar.unpacked/')
  )
}

const verifyMacDeltaManifest = ({
  dist,
  arch,
  expectedVersion
}: {
  dist: string
  arch: 'x64' | 'arm64'
  expectedVersion: string
}): void => {
  const filename = `inkiva-mac-${arch}-${expectedVersion}-delta.json`
  const manifestPath = path.join(dist, filename)
  const manifest = readJson<{
    schemaVersion?: unknown
    version?: unknown
    arch?: unknown
    electronVersion?: unknown
    baseFingerprint?: {
      executableSha256?: unknown
      frameworkSha256?: unknown
      unpackedManifestSha256?: unknown
    }
    payload?: {
      file?: unknown
      sha256?: unknown
      size?: unknown
    }
    replaceDirs?: unknown
    files?: Array<{ path?: unknown; sha256?: unknown }>
  }>(manifestPath)

  if (manifest.schemaVersion !== 2) {
    fail(`${filename} has unsupported schemaVersion: ${String(manifest.schemaVersion)}`)
  }
  if (manifest.version !== expectedVersion) {
    fail(`${filename} version mismatch: expected ${expectedVersion}, got ${String(manifest.version)}`)
  }
  if (manifest.arch !== arch) {
    fail(`${filename} arch mismatch: expected ${arch}, got ${String(manifest.arch)}`)
  }
  if (typeof manifest.electronVersion !== 'string' || !manifest.electronVersion.trim()) {
    fail(`${filename} is missing electronVersion`)
  }

  const fp = manifest.baseFingerprint
  if (
    !fp ||
    typeof fp.executableSha256 !== 'string' ||
    !HEX64_REGEXP.test(fp.executableSha256) ||
    typeof fp.frameworkSha256 !== 'string' ||
    !HEX64_REGEXP.test(fp.frameworkSha256)
  ) {
    fail(`${filename} has invalid baseFingerprint digests`)
  }
  if ('unpackedManifestSha256' in fp) {
    fail(`${filename} baseFingerprint must not include unpackedManifestSha256 in schemaVersion 2`)
  }

  const expectedDeltaZip = `inkiva-mac-${arch}-${expectedVersion}-delta.zip`
  const payload = manifest.payload
  if (
    !payload ||
    payload.file !== expectedDeltaZip ||
    typeof payload.sha256 !== 'string' ||
    !HEX64_REGEXP.test(payload.sha256) ||
    typeof payload.size !== 'number' ||
    !Number.isInteger(payload.size) ||
    payload.size <= 0
  ) {
    fail(`${filename} has invalid payload metadata`)
  }

  const deltaZipPath = path.join(dist, expectedDeltaZip)
  if (!fs.existsSync(deltaZipPath)) {
    fail(`${filename} references missing delta archive: ${expectedDeltaZip}`)
  }
  if (payload.size !== fs.statSync(deltaZipPath).size) {
    fail(`${filename} payload size mismatch for ${expectedDeltaZip}`)
  }
  if (payload.sha256.toLowerCase() !== hash(deltaZipPath, 'sha256', 'hex').toLowerCase()) {
    fail(`${filename} payload sha256 mismatch for ${expectedDeltaZip}`)
  }

  if (
    !Array.isArray(manifest.replaceDirs) ||
    manifest.replaceDirs.length === 0 ||
    manifest.replaceDirs.some(
      (dir) =>
        dir !== 'Contents/Resources/static' &&
        dir !== 'Contents/Resources/icons' &&
        dir !== 'Contents/Resources/app.asar.unpacked'
    ) ||
    !manifest.replaceDirs.includes('Contents/Resources/app.asar.unpacked')
  ) {
    fail(`${filename} has invalid replaceDirs`)
  }

  if (!Array.isArray(manifest.files) || manifest.files.length === 0) {
    fail(`${filename} has no file entries`)
  }
  const seenPaths = new Set<string>()
  for (const entry of manifest.files) {
    if (
      !entry ||
      typeof entry.path !== 'string' ||
      !isSafeDeltaRelativePath(entry.path) ||
      typeof entry.sha256 !== 'string' ||
      !HEX64_REGEXP.test(entry.sha256)
    ) {
      fail(`${filename} contains unsafe or malformed file entry path: ${String(entry?.path)}`)
    }
    if (seenPaths.has(entry.path)) {
      fail(`${filename} contains duplicate file entry: ${entry.path}`)
    }
    seenPaths.add(entry.path)
  }

  for (const requiredEntry of ['Contents/Info.plist', 'Contents/Resources/app.asar']) {
    if (!seenPaths.has(requiredEntry)) {
      fail(`${filename} is missing required file entry: ${requiredEntry}`)
    }
  }
  if (![...seenPaths].some((entryPath) => entryPath.startsWith('Contents/Resources/app.asar.unpacked/'))) {
    fail(`${filename} is missing required Contents/Resources/app.asar.unpacked entries`)
  }
}

for (const arch of ['x64', 'arm64'] as const) {
  verifyMacDeltaManifest({ dist, arch, expectedVersion: version })
}

const checksums = fs.readFileSync(path.join(dist, 'SHA256SUMS.txt'), 'utf8')
const checksumEntries = new Map<string, string>()
for (const line of checksums.split(/\r?\n/)) {
  if (!line.trim()) continue
  const match = line.match(/^([a-f0-9]{64})\s+(.+)$/i)
  if (!match) fail(`SHA256SUMS.txt contains a malformed line: ${line}`)
  const [, digest, filename] = match
  if (checksumEntries.has(filename)) fail(`SHA256SUMS.txt contains duplicate entry: ${filename}`)
  checksumEntries.set(filename, digest.toLowerCase())
}
for (const filename of requiredFiles.filter((file) => file !== 'SHA256SUMS.txt')) {
  const expectedDigest = checksumEntries.get(filename)
  if (!expectedDigest) fail(`SHA256SUMS.txt does not cover ${filename}`)
  const actualDigest = hash(path.join(dist, filename), 'sha256', 'hex')
  if (expectedDigest !== actualDigest) fail(`SHA256SUMS.txt has an invalid digest for ${filename}`)
}

console.log(`Verified stable updater artifacts for ${tag}.`)
