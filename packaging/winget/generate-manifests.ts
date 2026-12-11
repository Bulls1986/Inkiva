import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const TEMPLATE_FILES = [
  'Bulls1986.Inkiva.yaml',
  'Bulls1986.Inkiva.installer.yaml',
  'Bulls1986.Inkiva.locale.en-US.yaml'
] as const

export const extractInstallerSha256 = (checksumsContent: string, version: string): string => {
  const targetFilename = `inkiva-win-x64-${version}-setup.exe`
  for (const line of checksumsContent.split(/\r?\n/)) {
    const trimmed = line.trim()
    if (!trimmed) continue
    const match = trimmed.match(/^([a-f0-9]{64})\s+(.+)$/i)
    if (match && match[2].trim() === targetFilename) {
      return match[1].toUpperCase()
    }
  }
  throw new Error(`Could not find SHA-256 entry for ${targetFilename} in SHA256SUMS.txt`)
}

export type GenerateWingetOptions = {
  version: string
  sha256: string
  templatesDir: string
  outputDir: string
}

export const generateWingetManifests = ({
  version,
  sha256,
  templatesDir,
  outputDir
}: GenerateWingetOptions): string[] => {
  if (!/^\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?$/.test(version)) {
    throw new Error(`Invalid SemVer version for WinGet manifest: ${version}`)
  }
  const normalizedSha256 = sha256.trim().toUpperCase()
  if (!/^[A-F0-9]{64}$/.test(normalizedSha256)) {
    throw new Error(`Invalid InstallerSha256 (expected 64 hex chars): ${sha256}`)
  }

  fs.mkdirSync(outputDir, { recursive: true })
  const writtenFiles: string[] = []

  for (const filename of TEMPLATE_FILES) {
    const templatePath = path.join(templatesDir, filename)
    const raw = fs.readFileSync(templatePath, 'utf8')
    const rendered = raw
      .replaceAll('__VERSION__', version)
      .replaceAll('__SHA256__', normalizedSha256)

    if (rendered.includes('__VERSION__') || rendered.includes('__SHA256__')) {
      throw new Error(`Unreplaced placeholder remained in generated ${filename}`)
    }

    const outPath = path.join(outputDir, filename)
    fs.writeFileSync(outPath, rendered, 'utf8')
    writtenFiles.push(outPath)
  }

  return writtenFiles
}

const parseArgs = (argv: string[]): Map<string, string> => {
  const args = new Map<string, string>()
  for (let i = 0; i < argv.length; i += 1) {
    const token = argv[i]
    if (!token.startsWith('--')) continue
    const key = token.slice(2)
    const value = argv[i + 1]
    if (!value || value.startsWith('--')) {
      throw new Error(`Missing value for argument --${key}`)
    }
    args.set(key, value)
    i += 1
  }
  return args
}

export const isMainEntrypoint = (
  moduleUrl: string,
  argv1: string | undefined = process.argv[1],
  windowsMode = process.platform === 'win32'
): boolean => {
  if (!argv1) return false
  const pathImpl = windowsMode ? path.win32 : path
  return pathImpl.resolve(argv1) === pathImpl.resolve(fileURLToPath(moduleUrl, { windows: windowsMode }))
}

if (isMainEntrypoint(import.meta.url)) {
  try {
    const args = parseArgs(process.argv.slice(2))
    const repoRoot = process.cwd()
    const version =
      args.get('version') ??
      (JSON.parse(fs.readFileSync(path.join(repoRoot, 'packages/desktop/package.json'), 'utf8')) as {
        version: string
      }).version

    let sha256 = args.get('sha256')
    const checksumsPath = args.get('checksums')
    if (!sha256 && checksumsPath) {
      sha256 = extractInstallerSha256(fs.readFileSync(path.resolve(checksumsPath), 'utf8'), version)
    }
    if (!sha256) {
      throw new Error('Provide either --sha256 <64-hex> or --checksums <path/to/SHA256SUMS.txt>')
    }

    const templatesDir = path.join(repoRoot, 'packaging/winget/templates')
    const outputDir = path.resolve(
      args.get('out') ?? path.join(repoRoot, 'packaging/winget/manifests/b/Bulls1986/Inkiva', version)
    )
    const written = generateWingetManifests({ version, sha256, templatesDir, outputDir })
    console.log(`Generated ${written.length} WinGet manifest files in ${outputDir}`)
  } catch (error) {
    console.error(error instanceof Error ? error.message : String(error))
    process.exit(1)
  }
}
