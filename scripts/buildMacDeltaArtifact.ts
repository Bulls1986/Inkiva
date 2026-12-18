import { execFile as execFileCb } from 'node:child_process'
import { createHash } from 'node:crypto'
import { promises as fs } from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { promisify } from 'node:util'

const execFileAsync = promisify(execFileCb)

export type MacDeltaArch = 'x64' | 'arm64'

export interface MacDeltaBaseFingerprint {
  executableSha256: string
  frameworkSha256: string
  unpackedManifestSha256: string
}

export interface MacDeltaManifestFile {
  path: string
  sha256: string
}

export interface MacDeltaManifest {
  schemaVersion: 1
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

export interface BuildMacDeltaArtifactOptions {
  distDir: string
  arch: MacDeltaArch
  version: string
  electronVersion?: string
  extractZip?: (zipPath: string, targetDir: string) => Promise<void>
  createZip?: (sourceAppPath: string, outZipPath: string) => Promise<void>
}

export interface BuildMacDeltaArtifactResult {
  deltaZipPath: string
  manifestPath: string
  manifest: MacDeltaManifest
}

const compareCodeUnits = (left: string, right: string): number =>
  left < right ? -1 : left > right ? 1 : 0

const sha256Buffer = (value: Buffer | string): string =>
  createHash('sha256').update(value).digest('hex')

const hashFile = async(filePath: string): Promise<string> =>
  sha256Buffer(await fs.readFile(filePath))

const walkSortedEntries = async(
  rootDir: string,
  currentDir = rootDir
): Promise<Array<{ relPath: string; fullPath: string; isSymlink: boolean }>> => {
  const entries = await fs.readdir(currentDir, { withFileTypes: true })
  const sorted = [...entries].sort((a, b) => compareCodeUnits(a.name, b.name))
  const collected: Array<{ relPath: string; fullPath: string; isSymlink: boolean }> = []

  for (const entry of sorted) {
    const fullPath = path.join(currentDir, entry.name)
    const stat = await fs.lstat(fullPath)
    const relPath = path.relative(rootDir, fullPath).split(path.sep).join('/')
    if (stat.isSymbolicLink()) {
      collected.push({ relPath, fullPath, isSymlink: true })
    } else if (stat.isDirectory()) {
      collected.push(...(await walkSortedEntries(rootDir, fullPath)))
    } else if (stat.isFile()) {
      collected.push({ relPath, fullPath, isSymlink: false })
    }
  }

  return collected
}

export const computeAppBaseFingerprint = async(appPath: string): Promise<MacDeltaBaseFingerprint> => {
  const executablePath = path.join(appPath, 'Contents', 'MacOS', 'Inkiva')
  const frameworkPath = path.join(
    appPath,
    'Contents',
    'Frameworks',
    'Electron Framework.framework',
    'Versions',
    'A',
    'Electron Framework'
  )
  const unpackedDir = path.join(appPath, 'Contents', 'Resources', 'app.asar.unpacked')

  const [executableSha256, frameworkSha256] = await Promise.all([
    hashFile(executablePath),
    hashFile(frameworkPath)
  ])

  const unpackedStat = await fs.stat(unpackedDir).catch(() => null)
  if (!unpackedStat || !unpackedStat.isDirectory()) {
    throw new Error(`Missing unpacked resources directory: ${unpackedDir}`)
  }

  const unpackedEntries = await walkSortedEntries(unpackedDir)
  const lines: string[] = []
  for (const entry of unpackedEntries) {
    if (entry.isSymlink) {
      const target = await fs.readlink(entry.fullPath)
      lines.push(`${entry.relPath}\0symlink:${target}\n`)
    } else {
      const digest = await hashFile(entry.fullPath)
      lines.push(`${entry.relPath}\0${digest}\n`)
    }
  }

  return {
    executableSha256,
    frameworkSha256,
    unpackedManifestSha256: sha256Buffer(lines.join(''))
  }
}

const extractBundleZipDefault = async(zipPath: string, targetDir: string): Promise<void> => {
  if (process.platform === 'darwin') {
    await execFileAsync('ditto', ['-xk', zipPath, targetDir], { shell: false })
  } else {
    await execFileAsync('unzip', ['-q', zipPath, '-d', targetDir], { shell: false })
  }
}

const createDeltaZipDefault = async(sourceAppPath: string, outZipPath: string): Promise<void> => {
  if (process.platform === 'darwin') {
    await execFileAsync(
      'ditto',
      ['-c', '-k', '--norsrc', '--keepParent', sourceAppPath, outZipPath],
      { shell: false }
    )
  } else {
    await execFileAsync('zip', ['-rq', outZipPath, path.basename(sourceAppPath)], {
      cwd: path.dirname(sourceAppPath),
      shell: false
    })
  }
}

const extractPlistValue = (xml: string, key: string): string | null => {
  const escaped = key.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
  const match = xml.match(new RegExp(`<key>\\s*${escaped}\\s*</key>\\s*<string>\\s*([^<\\s]+)\\s*</string>`))
  return match ? match[1].trim() : null
}

const resolveElectronVersion = async(appPath: string, repoRoot: string): Promise<string> => {
  const desktopElectronPkg = path.join(repoRoot, 'packages', 'desktop', 'node_modules', 'electron', 'package.json')
  try {
    const raw = JSON.parse(await fs.readFile(desktopElectronPkg, 'utf8')) as { version?: unknown }
    if (typeof raw.version === 'string' && raw.version.trim().length > 0) {
      return raw.version.trim()
    }
  } catch {
    // Fallback to framework Info.plist or root package.json
  }

  const fwPlistPath = path.join(
    appPath,
    'Contents',
    'Frameworks',
    'Electron Framework.framework',
    'Versions',
    'A',
    'Resources',
    'Info.plist'
  )
  try {
    const plistXml = await fs.readFile(fwPlistPath, 'utf8')
    const fwVersion = extractPlistValue(plistXml, 'CFBundleVersion') ??
      extractPlistValue(plistXml, 'CFBundleShortVersionString')
    if (fwVersion) return fwVersion
  } catch {
    // Fallback to root package.json
  }

  const rootPkg = JSON.parse(await fs.readFile(path.join(repoRoot, 'package.json'), 'utf8')) as {
    devDependencies?: { electron?: unknown }
  }
  const spec = rootPkg.devDependencies?.electron
  if (typeof spec === 'string') {
    const normalized = spec.trim().replace(/^[~^]/, '')
    if (normalized) return normalized
  }

  throw new Error('Unable to resolve Electron version for macOS delta manifest')
}

const copyRegularTree = async(
  srcDir: string,
  destDir: string,
  contentsRelativeRoot: string,
  stagedFiles: MacDeltaManifestFile[]
): Promise<boolean> => {
  const stat = await fs.stat(srcDir).catch(() => null)
  if (!stat || !stat.isDirectory()) return false

  const entries = await walkSortedEntries(srcDir)
  for (const entry of entries) {
    if (entry.isSymlink) {
      throw new Error(`Unexpected symlink in delta resource directory: ${contentsRelativeRoot}/${entry.relPath}`)
    }
    const targetPath = path.join(destDir, entry.relPath)
    await fs.mkdir(path.dirname(targetPath), { recursive: true })
    const bytes = await fs.readFile(entry.fullPath)
    await fs.writeFile(targetPath, bytes)
    stagedFiles.push({
      path: `${contentsRelativeRoot}/${entry.relPath}`,
      sha256: sha256Buffer(bytes)
    })
  }
  return entries.length > 0
}

export const buildMacDeltaArtifact = async(
  options: BuildMacDeltaArtifactOptions
): Promise<BuildMacDeltaArtifactResult> => {
  const distDir = path.resolve(options.distDir)
  const { arch, version } = options
  if (arch !== 'x64' && arch !== 'arm64') {
    throw new Error(`Unsupported macOS delta arch: ${String(arch)}`)
  }
  if (!version) {
    throw new Error('Missing release version for macOS delta artifact')
  }

  const fullZipName = `inkiva-mac-${arch}-${version}.zip`
  const fullZipPath = path.join(distDir, fullZipName)
  const fullStat = await fs.stat(fullZipPath).catch(() => null)
  if (!fullStat || !fullStat.isFile()) {
    throw new Error(`Missing full macOS ZIP archive: ${fullZipPath}`)
  }

  const workDir = await fs.mkdtemp(path.join(os.tmpdir(), `inkiva-build-delta-${arch}-`))
  try {
    const extractDir = path.join(workDir, 'extracted')
    const stageRoot = path.join(workDir, 'delta-stage')
    const stageAppPath = path.join(stageRoot, 'Inkiva.app')
    await fs.mkdir(extractDir, { recursive: true })
    await fs.mkdir(path.join(stageAppPath, 'Contents', 'Resources'), { recursive: true })

    const extractZip = options.extractZip ?? extractBundleZipDefault
    await extractZip(fullZipPath, extractDir)

    const extractedAppPath = path.join(extractDir, 'Inkiva.app')
    const extractedStat = await fs.stat(extractedAppPath).catch(() => null)
    if (!extractedStat || !extractedStat.isDirectory()) {
      throw new Error(`Extracted archive ${fullZipName} does not contain Inkiva.app`)
    }

    const repoRoot = fileURLToPath(new URL('../', import.meta.url))
    const electronVersion =
      options.electronVersion ?? (await resolveElectronVersion(extractedAppPath, repoRoot))
    const baseFingerprint = await computeAppBaseFingerprint(extractedAppPath)

    const stagedFiles: MacDeltaManifestFile[] = []
    for (const relPath of ['Contents/Info.plist', 'Contents/Resources/app.asar']) {
      const srcPath = path.join(extractedAppPath, relPath)
      const bytes = await fs.readFile(srcPath)
      const destPath = path.join(stageAppPath, relPath)
      await fs.mkdir(path.dirname(destPath), { recursive: true })
      await fs.writeFile(destPath, bytes)
      stagedFiles.push({
        path: relPath,
        sha256: sha256Buffer(bytes)
      })
    }

    const replaceDirs: string[] = ['Contents/Resources/static']
    await copyRegularTree(
      path.join(extractedAppPath, 'Contents', 'Resources', 'static'),
      path.join(stageAppPath, 'Contents', 'Resources', 'static'),
      'Contents/Resources/static',
      stagedFiles
    )

    const hasIcons = await copyRegularTree(
      path.join(extractedAppPath, 'Contents', 'Resources', 'icons'),
      path.join(stageAppPath, 'Contents', 'Resources', 'icons'),
      'Contents/Resources/icons',
      stagedFiles
    )
    if (hasIcons) {
      replaceDirs.push('Contents/Resources/icons')
    }

    stagedFiles.sort((left, right) => compareCodeUnits(left.path, right.path))

    const deltaZipName = `inkiva-mac-${arch}-${version}-delta.zip`
    const deltaZipPath = path.join(distDir, deltaZipName)
    await fs.rm(deltaZipPath, { force: true })

    const createZip = options.createZip ?? createDeltaZipDefault
    await createZip(stageAppPath, deltaZipPath)

    const deltaZipBytes = await fs.readFile(deltaZipPath)
    const manifest: MacDeltaManifest = {
      schemaVersion: 1,
      version,
      arch,
      electronVersion,
      baseFingerprint,
      payload: {
        file: deltaZipName,
        sha256: sha256Buffer(deltaZipBytes),
        size: deltaZipBytes.length
      },
      replaceDirs,
      files: stagedFiles
    }

    const manifestName = `inkiva-mac-${arch}-${version}-delta.json`
    const manifestPath = path.join(distDir, manifestName)
    await fs.writeFile(manifestPath, `${JSON.stringify(manifest, null, 2)}\n`, 'utf8')

    return {
      deltaZipPath,
      manifestPath,
      manifest
    }
  } finally {
    await fs.rm(workDir, { recursive: true, force: true }).catch(() => {})
  }
}

export const isMainEntrypoint = (
  importMetaUrl: string,
  argv1: string | undefined = process.argv[1]
): boolean => {
  if (!argv1) return false
  return pathToFileURL(path.resolve(argv1)).href === importMetaUrl
}

const main = async(): Promise<void> => {
  const distDir = process.argv[2] ?? 'dist'
  const archArg = process.argv[3]
  if (archArg !== 'x64' && archArg !== 'arm64') {
    throw new Error('Usage: tsx scripts/buildMacDeltaArtifact.ts <distDir> <x64|arm64> [version]')
  }

  let version = process.argv[4]
  if (!version) {
    const repoRoot = fileURLToPath(new URL('../', import.meta.url))
    const desktopPkg = JSON.parse(
      await fs.readFile(path.join(repoRoot, 'packages', 'desktop', 'package.json'), 'utf8')
    ) as { version?: unknown }
    if (typeof desktopPkg.version !== 'string' || !desktopPkg.version.trim()) {
      throw new Error('Missing version in packages/desktop/package.json')
    }
    version = desktopPkg.version.trim()
  }

  const result = await buildMacDeltaArtifact({
    distDir,
    arch: archArg,
    version
  })
  console.log(
    `Built macOS delta artifact ${path.basename(result.deltaZipPath)} (${result.manifest.payload.size} bytes, ${result.manifest.files.length} files).`
  )
}

if (isMainEntrypoint(import.meta.url)) {
  main().catch((error) => {
    console.error(error instanceof Error ? error.message : String(error))
    process.exit(1)
  })
}
