import { createHash, timingSafeEqual } from 'node:crypto'
import * as nodeFs from 'node:fs'
import path from 'node:path'
import type { UpdateProgressInfo } from '../../shared/types/update'

/**
 * In Electron main processes `node:fs` patches `.asar` archives to look like virtual
 * directories. Prefer Electron's built-in `original-fs` so updater verification, hashing,
 * copying, and cleanup always treat `.asar` bundles as opaque regular files.
 */
export const getRawFsModule = (): typeof nodeFs => {
  const getBuiltinModule = (process as NodeJS.Process & {
    getBuiltinModule?: (id: string) => unknown
  }).getBuiltinModule
  if (typeof getBuiltinModule === 'function') {
    const rawFs = getBuiltinModule('original-fs') as typeof nodeFs | undefined
    if (rawFs?.promises && typeof rawFs.promises.lstat === 'function') {
      return rawFs
    }
  }
  return nodeFs
}

const getRawFsPromises = (): typeof nodeFs.promises => getRawFsModule().promises

export type MacDeltaArch = 'x64' | 'arm64'

export interface MacDeltaBaseFingerprint {
  executableSha256: string
  frameworkSha256: string
}

export interface MacDeltaManifestFile {
  path: string
  sha256: string
}

export interface MacDeltaManifest {
  schemaVersion: 2
  version: string
  arch: MacDeltaArch
  electronVersion: string
  baseFingerprint: MacDeltaBaseFingerprint
  payload: {
    file: string
    sha256: string
    size: number
  }
  replaceDirs: string[]
  files: MacDeltaManifestFile[]
}

export interface DeltaPreparedBundle {
  version: string
  targetAppPath: string
  stagedAppPath: string
  backupAppPath: string
  stagingDir: string
}

export interface DeltaFetchResponseLike {
  ok: boolean
  status: number
  url?: string
  headers?: { get(name: string): string | null }
  body?: unknown
  text?(): Promise<string>
}

export interface TryPrepareMacDeltaParams {
  version: string
  arch: MacDeltaArch
  targetAppPath: string
  workDir: string
  stagingDir: string
  deltaManifestName: string
  deltaManifestUrl: string
  deltaZipName: string
  deltaZipUrl: string
  checksumsUrl: string
  prefetchedChecksumsText?: string
  signal: AbortSignal
  onProgress: (percent: number, info?: UpdateProgressInfo) => void
  fetchImpl: (input: string, init?: RequestInit) => Promise<DeltaFetchResponseLike>
  execFileImpl: (file: string, args: string[], options?: { shell?: boolean }) => Promise<{
    stdout: string
    stderr: string
  }>
  assertAllowedDownloadUrl: (rawUrl: string) => URL
  parseSha256Sums: (content: string, targetFilename: string) => string | null
  downloadAndHash: (
    url: string,
    destPath: string,
    signal: AbortSignal,
    onProgress: (percent: number, info?: UpdateProgressInfo) => void
  ) => Promise<string>
  verifyStagedAppBundle: (stagingDir: string, expectedVersion: string) => Promise<string>
}

const REDIRECT_STATUS_CODES = new Set([301, 302, 303, 307, 308])
const MAX_UPDATE_REDIRECTS = 5

export const fetchWithValidatedRedirects = async(
  fetchImpl: (input: string, init?: RequestInit) => Promise<DeltaFetchResponseLike>,
  rawUrl: string,
  options: {
    signal?: AbortSignal
    assertAllowedDownloadUrl: (url: string) => URL
    maxRedirects?: number
  }
): Promise<DeltaFetchResponseLike> => {
  const maxRedirects = options.maxRedirects ?? MAX_UPDATE_REDIRECTS
  let currentUrl = rawUrl
  for (let hop = 0; hop <= maxRedirects; hop += 1) {
    options.assertAllowedDownloadUrl(currentUrl)
    if (options.signal?.aborted) {
      throw Object.assign(new Error('Download cancelled'), { code: 'ERR_CANCELLED' })
    }
    const response = await fetchImpl(currentUrl, {
      signal: options.signal,
      redirect: 'manual'
    })
    if (response.url) {
      options.assertAllowedDownloadUrl(response.url)
    }
    if (REDIRECT_STATUS_CODES.has(response.status)) {
      await (response as { body?: { cancel?: () => Promise<unknown> } }).body?.cancel?.().catch(() => {})
      const location =
        response.headers?.get('location') ?? response.headers?.get('Location')
      if (!location) {
        throw Object.assign(
          new Error(`Redirect response HTTP ${response.status} is missing Location header`),
          { code: 'ERR_UPDATER_INVALID_UPDATE_INFO' }
        )
      }
      if (hop >= maxRedirects) {
        throw Object.assign(
          new Error(`Exceeded maximum update download redirects (${maxRedirects})`),
          { code: 'ERR_UPDATER_INVALID_UPDATE_INFO' }
        )
      }
      let nextUrl: string
      try {
        nextUrl = new URL(location, currentUrl).toString()
      } catch {
        throw Object.assign(
          new Error(`Invalid update redirect URL: ${location}`),
          { code: 'ERR_UPDATER_INVALID_UPDATE_INFO' }
        )
      }
      options.assertAllowedDownloadUrl(nextUrl)
      currentUrl = nextUrl
      continue
    }
    return response
  }
  throw Object.assign(
    new Error(`Exceeded maximum update download redirects (${maxRedirects})`),
    { code: 'ERR_UPDATER_INVALID_UPDATE_INFO' }
  )
}

const HEX64_REGEXP = /^[a-f0-9]{64}$/i
const ALLOWED_REPLACE_DIRS = new Set([
  'Contents/Resources/static',
  'Contents/Resources/icons',
  'Contents/Resources/app.asar.unpacked'
])
const ALLOWED_ZIP_DIRS = new Set([
  'Inkiva.app',
  'Inkiva.app/Contents',
  'Inkiva.app/Contents/Resources',
  'Inkiva.app/Contents/Resources/static',
  'Inkiva.app/Contents/Resources/icons',
  'Inkiva.app/Contents/Resources/app.asar.unpacked'
])

const compareCodeUnits = (left: string, right: string): number =>
  left < right ? -1 : left > right ? 1 : 0

export const verifySha256Hex = (actualHex: string, expectedHex: string): boolean => {
  const actualBuf = Buffer.from(actualHex.toLowerCase(), 'utf8')
  const expectedBuf = Buffer.from(expectedHex.toLowerCase(), 'utf8')
  if (actualBuf.length !== expectedBuf.length || actualBuf.length !== 64) return false
  return timingSafeEqual(actualBuf, expectedBuf)
}

const sha256Buffer = (value: Buffer | string): string =>
  createHash('sha256').update(value).digest('hex')

const hashFile = async(filePath: string): Promise<string> =>
  sha256Buffer(await getRawFsPromises().readFile(filePath))

export const isAllowedDeltaRelativePath = (relPath: string): boolean => {
  if (
    !relPath ||
    relPath.startsWith('/') ||
    relPath.includes('\\') ||
    relPath.includes('\0') ||
    /^[A-Za-z]:/.test(relPath)
  ) {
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

const isAllowedDeltaDirEntry = (rawEntryName: string): boolean => {
  const trimmed = rawEntryName.replace(/\/+$/, '')
  if (!trimmed || trimmed.startsWith('/') || trimmed.includes('\\') || trimmed.includes('\0')) {
    return false
  }
  const segments = trimmed.split('/')
  if (segments.some((segment) => segment === '' || segment === '.' || segment === '..')) {
    return false
  }
  if (ALLOWED_ZIP_DIRS.has(trimmed)) return true
  return (
    trimmed.startsWith('Inkiva.app/Contents/Resources/static/') ||
    trimmed.startsWith('Inkiva.app/Contents/Resources/icons/') ||
    trimmed.startsWith('Inkiva.app/Contents/Resources/app.asar.unpacked/')
  )
}

const walkSortedEntries = async(
  rootDir: string,
  currentDir = rootDir
): Promise<Array<{ relPath: string; fullPath: string; isSymlink: boolean }>> => {
  const fs = getRawFsPromises()
  const entries = await fs.readdir(currentDir, { withFileTypes: true })
  const sorted = [...entries].sort((left, right) => compareCodeUnits(left.name, right.name))
  const collected: Array<{ relPath: string; fullPath: string; isSymlink: boolean }> = []

  for (const entry of sorted) {
    const fullPath = path.posix.join(currentDir, entry.name)
    const stat = await fs.lstat(fullPath)
    const relPath = path.posix.relative(rootDir, fullPath)
    if (stat.isSymbolicLink()) {
      collected.push({ relPath, fullPath, isSymlink: true })
    } else if (stat.isDirectory()) {
      collected.push(...(await walkSortedEntries(rootDir, fullPath)))
    } else if (stat.isFile()) {
      collected.push({ relPath, fullPath, isSymlink: false })
    } else {
      throw new Error(`Unsupported filesystem entry in bundle: ${relPath}`)
    }
  }

  return collected
}

export const computeAppBaseFingerprint = async(appPath: string): Promise<MacDeltaBaseFingerprint> => {
  const executablePath = path.posix.join(appPath, 'Contents', 'MacOS', 'Inkiva')
  const frameworkPath = path.posix.join(
    appPath,
    'Contents',
    'Frameworks',
    'Electron Framework.framework',
    'Versions',
    'A',
    'Electron Framework'
  )

  const [executableSha256, frameworkSha256] = await Promise.all([
    hashFile(executablePath),
    hashFile(frameworkPath)
  ])

  return {
    executableSha256,
    frameworkSha256
  }
}

export const inspectDeltaZipEntries = async(zipPath: string): Promise<void> => {
  const bytes = await getRawFsPromises().readFile(zipPath)
  const eocdOffset = bytes.lastIndexOf(Buffer.from([0x50, 0x4b, 0x05, 0x06]))
  if (eocdOffset < 0 || eocdOffset + 22 > bytes.length) {
    throw new Error('Invalid macOS delta ZIP: missing end-of-central-directory')
  }
  const eocdCommentLen = bytes.readUInt16LE(eocdOffset + 20)
  if (eocdOffset + 22 + eocdCommentLen !== bytes.length) {
    throw new Error('Invalid macOS delta ZIP: invalid end-of-central-directory comment length')
  }

  const totalEntries = bytes.readUInt16LE(eocdOffset + 10)
  const cdSize = bytes.readUInt32LE(eocdOffset + 12)
  const cdOffset = bytes.readUInt32LE(eocdOffset + 16)
  if (cdOffset + cdSize > eocdOffset) {
    throw new Error('Invalid macOS delta ZIP: truncated central directory')
  }

  const seenEntries = new Set<string>()
  let cursor = cdOffset
  for (let index = 0; index < totalEntries; index += 1) {
    if (cursor + 46 > eocdOffset || bytes.readUInt32LE(cursor) !== 0x02014b50) {
      throw new Error('Invalid macOS delta ZIP: malformed central directory entry')
    }

    const flags = bytes.readUInt16LE(cursor + 8)
    const nameLen = bytes.readUInt16LE(cursor + 28)
    const extraLen = bytes.readUInt16LE(cursor + 30)
    const commentLen = bytes.readUInt16LE(cursor + 32)
    const externalAttrs = bytes.readUInt32LE(cursor + 38)

    if (cursor + 46 + nameLen + extraLen + commentLen > eocdOffset) {
      throw new Error('Invalid macOS delta ZIP: central directory entry out of bounds')
    }

    const rawName = bytes.subarray(cursor + 46, cursor + 46 + nameLen).toString('utf8')
    const normalizedKey = rawName.replace(/\/+$/, '')
    if (seenEntries.has(normalizedKey)) {
      throw new Error(`Duplicate entry in delta ZIP: ${rawName}`)
    }
    seenEntries.add(normalizedKey)
    const fileType = (externalAttrs >>> 16) & 0o170000
    if (fileType === 0o120000) {
      throw new Error(`Disallowed symlink entry in delta ZIP: ${rawName}`)
    }
    if (fileType !== 0 && fileType !== 0o100000 && fileType !== 0o040000) {
      throw new Error(`Disallowed special file entry in delta ZIP: ${rawName}`)
    }
    if ((flags & 0x0001) !== 0) {
      throw new Error(`Disallowed encrypted entry in delta ZIP: ${rawName}`)
    }

    const isDirEntry = rawName.endsWith('/') || fileType === 0o040000
    if (isDirEntry) {
      if (!isAllowedDeltaDirEntry(rawName)) {
        throw new Error(`Disallowed directory entry in delta ZIP: ${rawName}`)
      }
    } else {
      if (!rawName.startsWith('Inkiva.app/')) {
        throw new Error(`Disallowed root entry in delta ZIP: ${rawName}`)
      }
      const relInsideApp = rawName.slice('Inkiva.app/'.length)
      if (!isAllowedDeltaRelativePath(relInsideApp)) {
        throw new Error(`Disallowed file path in delta ZIP: ${rawName}`)
      }
    }

    cursor += 46 + nameLen + extraLen + commentLen
  }
}

const parseAndValidateManifest = (
  rawJson: string,
  expected: {
    version: string
    arch: MacDeltaArch
    deltaZipName: string
    expectedDeltaZipSha256: string
  }
): MacDeltaManifest => {
  const parsed = JSON.parse(rawJson) as Partial<MacDeltaManifest>
  if (!parsed || typeof parsed !== 'object') {
    throw new Error('Malformed macOS delta manifest JSON')
  }
  if (parsed.schemaVersion !== 2) {
    throw new Error(`Unsupported macOS delta schemaVersion: ${String(parsed.schemaVersion)}`)
  }
  if (parsed.version !== expected.version) {
    throw new Error(`Delta manifest version mismatch: ${String(parsed.version)}`)
  }
  if (parsed.arch !== expected.arch) {
    throw new Error(`Delta manifest arch mismatch: ${String(parsed.arch)}`)
  }
  if (typeof parsed.electronVersion !== 'string' || !parsed.electronVersion.trim()) {
    throw new Error('Delta manifest is missing electronVersion')
  }

  const fp = parsed.baseFingerprint
  if (
    !fp ||
    typeof fp.executableSha256 !== 'string' ||
    !HEX64_REGEXP.test(fp.executableSha256) ||
    typeof fp.frameworkSha256 !== 'string' ||
    !HEX64_REGEXP.test(fp.frameworkSha256)
  ) {
    throw new Error('Delta manifest has invalid baseFingerprint')
  }

  const payload = parsed.payload
  if (
    !payload ||
    payload.file !== expected.deltaZipName ||
    typeof payload.sha256 !== 'string' ||
    !HEX64_REGEXP.test(payload.sha256) ||
    !verifySha256Hex(payload.sha256, expected.expectedDeltaZipSha256) ||
    typeof payload.size !== 'number' ||
    !Number.isInteger(payload.size) ||
    payload.size <= 0
  ) {
    throw new Error('Delta manifest payload metadata failed validation')
  }

  if (
    !Array.isArray(parsed.replaceDirs) ||
    parsed.replaceDirs.length === 0 ||
    parsed.replaceDirs.some((dir) => typeof dir !== 'string' || !ALLOWED_REPLACE_DIRS.has(dir)) ||
    !parsed.replaceDirs.includes('Contents/Resources/app.asar.unpacked')
  ) {
    throw new Error('Delta manifest contains invalid replaceDirs')
  }

  if (!Array.isArray(parsed.files) || parsed.files.length === 0) {
    throw new Error('Delta manifest contains no file entries')
  }

  const seenPaths = new Set<string>()
  for (const entry of parsed.files) {
    if (
      !entry ||
      typeof entry.path !== 'string' ||
      !isAllowedDeltaRelativePath(entry.path) ||
      typeof entry.sha256 !== 'string' ||
      !HEX64_REGEXP.test(entry.sha256)
    ) {
      throw new Error(`Delta manifest contains disallowed file path: ${String(entry?.path)}`)
    }
    if (seenPaths.has(entry.path)) {
      throw new Error(`Delta manifest contains duplicate file path: ${entry.path}`)
    }
    seenPaths.add(entry.path)
  }

  if (!seenPaths.has('Contents/Info.plist') || !seenPaths.has('Contents/Resources/app.asar')) {
    throw new Error('Delta manifest must include Contents/Info.plist and Contents/Resources/app.asar')
  }
  if (![...seenPaths].some((entryPath) => entryPath.startsWith('Contents/Resources/app.asar.unpacked/'))) {
    throw new Error('Delta manifest must include Contents/Resources/app.asar.unpacked entries')
  }

  return parsed as MacDeltaManifest
}

const assertAdhocOrUnsignedBundle = async(
  targetAppPath: string,
  execFileImpl: TryPrepareMacDeltaParams['execFileImpl']
): Promise<void> => {
  let output: string
  try {
    const res = await execFileImpl('/usr/bin/codesign', ['-dv', '--verbose=2', targetAppPath], {
      shell: false
    })
    output = `${res.stdout}\n${res.stderr}`
  } catch (error) {
    const err = error as { stdout?: unknown; stderr?: unknown; message?: unknown }
    const combined = [err.stdout, err.stderr, err.message]
      .filter((value): value is string => typeof value === 'string')
      .join('\n')
    if (/code object is not signed at all/i.test(combined)) {
      return
    }
    throw new Error(`Unable to verify bundle signature mode: ${combined || String(error)}`, {
      cause: error
    })
  }

  if (/^Authority=/im.test(output)) {
    throw new Error('Installed app carries a certificate Authority signature; falling back to full archive')
  }
}

const cloneTargetAppBundle = async(
  targetAppPath: string,
  stagedAppPath: string,
  execFileImpl: TryPrepareMacDeltaParams['execFileImpl']
): Promise<void> => {
  try {
    await execFileImpl('cp', ['-cR', targetAppPath, stagedAppPath], { shell: false })
    return
  } catch {
    await getRawFsPromises().rm(stagedAppPath, { recursive: true, force: true }).catch(() => {})
  }
  await execFileImpl('ditto', [targetAppPath, stagedAppPath], { shell: false })
}

export const tryPrepareMacDeltaUpdate = async(
  params: TryPrepareMacDeltaParams
): Promise<{ prepared: DeltaPreparedBundle; checksumsText: string }> => {
  const fs = getRawFsPromises()
  const {
    version,
    arch,
    targetAppPath,
    workDir,
    stagingDir,
    deltaManifestName,
    deltaManifestUrl,
    deltaZipName,
    deltaZipUrl,
    checksumsUrl,
    signal,
    onProgress,
    fetchImpl,
    execFileImpl,
    assertAllowedDownloadUrl,
    parseSha256Sums,
    downloadAndHash,
    verifyStagedAppBundle
  } = params

  if (signal.aborted) {
    throw Object.assign(new Error('Download cancelled'), { code: 'ERR_CANCELLED' })
  }

  assertAllowedDownloadUrl(deltaManifestUrl)
  assertAllowedDownloadUrl(deltaZipUrl)
  assertAllowedDownloadUrl(checksumsUrl)

  const targetStat = await fs.stat(targetAppPath).catch(() => null)
  if (!targetStat || !targetStat.isDirectory()) {
    throw new Error(`Target application bundle missing for delta update: ${targetAppPath}`)
  }

  await assertAdhocOrUnsignedBundle(targetAppPath, execFileImpl)

  let checksumsText = params.prefetchedChecksumsText
  if (!checksumsText) {
    const checksumsResponse = await fetchWithValidatedRedirects(fetchImpl, checksumsUrl, {
      signal,
      assertAllowedDownloadUrl
    })
    if (!checksumsResponse.ok || typeof checksumsResponse.text !== 'function') {
      throw new Error(`Failed to fetch SHA256SUMS.txt: HTTP ${checksumsResponse.status}`)
    }
    checksumsText = await checksumsResponse.text()
  }

  const expectedManifestSha256 = parseSha256Sums(checksumsText, deltaManifestName)
  const expectedDeltaZipSha256 = parseSha256Sums(checksumsText, deltaZipName)
  if (!expectedManifestSha256 || !expectedDeltaZipSha256) {
    throw new Error(`SHA256SUMS.txt does not cover macOS delta assets (${deltaManifestName}, ${deltaZipName})`)
  }

  const manifestResponse = await fetchWithValidatedRedirects(fetchImpl, deltaManifestUrl, {
    signal,
    assertAllowedDownloadUrl
  })
  if (!manifestResponse.ok || typeof manifestResponse.text !== 'function') {
    throw new Error(`Failed to fetch macOS delta manifest: HTTP ${manifestResponse.status}`)
  }
  const manifestRaw = await manifestResponse.text()
  const actualManifestSha256 = sha256Buffer(Buffer.from(manifestRaw, 'utf8'))
  if (!verifySha256Hex(actualManifestSha256, expectedManifestSha256)) {
    throw Object.assign(new Error(`SHA-256 mismatch for ${deltaManifestName}`), {
      code: 'ERR_CHECKSUM_MISMATCH'
    })
  }

  const manifest = parseAndValidateManifest(manifestRaw, {
    version,
    arch,
    deltaZipName,
    expectedDeltaZipSha256
  })

  const localFingerprint = await computeAppBaseFingerprint(targetAppPath)
  if (
    !verifySha256Hex(localFingerprint.executableSha256, manifest.baseFingerprint.executableSha256) ||
    !verifySha256Hex(localFingerprint.frameworkSha256, manifest.baseFingerprint.frameworkSha256)
  ) {
    throw new Error('Local Inkiva.app runtime/framework fingerprint differs from target delta base')
  }

  await fs.mkdir(workDir, { recursive: true, mode: 0o700 })
  const deltaZipPath = path.posix.join(workDir, deltaZipName)
  const actualDeltaZipSha256 = await downloadAndHash(deltaZipUrl, deltaZipPath, signal, onProgress)

  const deltaZipStat = await fs.stat(deltaZipPath)
  if (deltaZipStat.size !== manifest.payload.size) {
    throw Object.assign(
      new Error(`Delta archive size mismatch: expected ${manifest.payload.size}, got ${deltaZipStat.size}`),
      { code: 'ERR_CHECKSUM_MISMATCH' }
    )
  }
  if (
    !verifySha256Hex(actualDeltaZipSha256, expectedDeltaZipSha256) ||
    !verifySha256Hex(actualDeltaZipSha256, manifest.payload.sha256)
  ) {
    throw Object.assign(new Error(`SHA-256 verification failed for ${deltaZipName}`), {
      code: 'ERR_CHECKSUM_MISMATCH'
    })
  }

  await inspectDeltaZipEntries(deltaZipPath)

  const deltaExtractDir = path.posix.join(workDir, 'delta-extract')
  await fs.mkdir(deltaExtractDir, { recursive: true })
  await execFileImpl('ditto', ['-xk', deltaZipPath, deltaExtractDir], { shell: false })

  const topEntries = await fs.readdir(deltaExtractDir, { withFileTypes: true })
  if (topEntries.length !== 1 || !topEntries[0].isDirectory() || topEntries[0].name !== 'Inkiva.app') {
    throw new Error('Extracted delta archive must contain only Inkiva.app')
  }

  const extractedAppRoot = path.posix.join(deltaExtractDir, 'Inkiva.app')
  const extractedEntries = await walkSortedEntries(extractedAppRoot)
  const extractedMap = new Map<string, string>()
  for (const entry of extractedEntries) {
    if (entry.isSymlink) {
      throw new Error(`Extracted delta archive contains disallowed symlink: ${entry.relPath}`)
    }
    if (!isAllowedDeltaRelativePath(entry.relPath)) {
      throw new Error(`Extracted delta archive contains disallowed path: ${entry.relPath}`)
    }
    extractedMap.set(entry.relPath, entry.fullPath)
  }

  if (extractedMap.size !== manifest.files.length) {
    throw new Error(
      `Extracted delta file count (${extractedMap.size}) does not match manifest (${manifest.files.length})`
    )
  }

  for (const expectedFile of manifest.files) {
    const extractedFilePath = extractedMap.get(expectedFile.path)
    if (!extractedFilePath) {
      throw new Error(`Extracted delta archive is missing manifest file: ${expectedFile.path}`)
    }
    const actualDigest = await hashFile(extractedFilePath)
    if (!verifySha256Hex(actualDigest, expectedFile.sha256)) {
      throw Object.assign(
        new Error(`SHA-256 mismatch for extracted delta file ${expectedFile.path}`),
        { code: 'ERR_CHECKSUM_MISMATCH' }
      )
    }
  }

  await fs.mkdir(stagingDir, { recursive: true })
  const stagedAppPath = path.posix.join(stagingDir, 'Inkiva.app')
  await cloneTargetAppBundle(targetAppPath, stagedAppPath, execFileImpl)

  for (const dirRelPath of manifest.replaceDirs) {
    if (!ALLOWED_REPLACE_DIRS.has(dirRelPath)) {
      throw new Error(`Disallowed replaceDir: ${dirRelPath}`)
    }
    await fs.rm(path.posix.join(stagedAppPath, dirRelPath), { recursive: true, force: true })
  }

  for (const fileEntry of manifest.files) {
    const srcPath = extractedMap.get(fileEntry.path)
    if (!srcPath) {
      throw new Error(`Missing staged source for ${fileEntry.path}`)
    }
    const destPath = path.posix.join(stagedAppPath, fileEntry.path)
    await fs.mkdir(path.posix.dirname(destPath), { recursive: true })
    const srcStat = await fs.lstat(srcPath)
    const existingDestStat = await fs.lstat(destPath).catch(() => null)
    if (existingDestStat?.isSymbolicLink()) {
      await fs.unlink(destPath)
    }
    await fs.copyFile(srcPath, destPath)
    await fs.chmod(destPath, srcStat.mode & 0o777)
    const destDigest = await hashFile(destPath)
    if (!verifySha256Hex(destDigest, fileEntry.sha256)) {
      throw Object.assign(
        new Error(`SHA-256 mismatch after copying staged file ${fileEntry.path}`),
        { code: 'ERR_CHECKSUM_MISMATCH' }
      )
    }
  }

  const verifiedStagedPath = await verifyStagedAppBundle(stagingDir, version)

  await fs.rm(path.posix.join(verifiedStagedPath, 'Contents', '_CodeSignature'), {
    recursive: true,
    force: true
  })
  await execFileImpl(
    '/usr/bin/codesign',
    ['--force', '--deep', '--sign', '-', verifiedStagedPath],
    { shell: false }
  )
  await execFileImpl(
    '/usr/bin/codesign',
    ['--verify', '--deep', '--strict', verifiedStagedPath],
    { shell: false }
  )

  const backupAppPath = path.posix.join(stagingDir, `${path.posix.basename(targetAppPath)}.backup`)
  return {
    prepared: {
      version,
      targetAppPath,
      stagedAppPath: verifiedStagedPath,
      backupAppPath,
      stagingDir
    },
    checksumsText
  }
}
