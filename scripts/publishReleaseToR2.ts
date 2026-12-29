import { execFileSync } from 'node:child_process'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

export const DEFAULT_R2_PUBLIC_BASE_URL = 'https://dl.inkiva.net'
export const IMMUTABLE_CACHE_CONTROL = 'public, max-age=31536000, immutable'
export const VERSIONED_METADATA_CACHE_CONTROL = 'public, max-age=3600'
export const LATEST_METADATA_CACHE_CONTROL = 'no-cache, max-age=0, must-revalidate'
export const KEEP_LATEST_WINDOWS_VERSIONS = 2

export type R2UploadOp = {
  phase: 1 | 2 | 3 | 4
  localPath: string
  filename: string
  key: string
  cacheControl: string
  contentType?: string
}

const isPointerMetadata = (filename: string): boolean =>
  filename === 'latest.yml' || filename === 'latest-mac.yml'

const isWindowsLatestMirrorFile = (filename: string, version: string): boolean =>
  filename === `inkiva-win-x64-${version}-setup.exe` ||
  filename === `inkiva-win-x64-${version}-setup.exe.blockmap`

const detectContentType = (filename: string): string | undefined => {
  if (filename.endsWith('.yml') || filename.endsWith('.yaml')) return 'text/yaml; charset=utf-8'
  if (filename.endsWith('.json')) return 'application/json; charset=utf-8'
  if (filename.endsWith('.txt')) return 'text/plain; charset=utf-8'
  if (filename.endsWith('.dmg')) return 'application/x-apple-diskimage'
  if (filename.endsWith('.zip')) return 'application/zip'
  if (filename.endsWith('.exe')) return 'application/octet-stream'
  if (filename.endsWith('.blockmap')) return 'application/octet-stream'
  return undefined
}

export const planR2UploadOperations = ({
  distDir,
  tag,
  updateLatest
}: {
  distDir: string
  tag: string
  updateLatest: boolean
}): R2UploadOp[] => {
  const version = tag.replace(/^v/, '')
  const entries = fs
    .readdirSync(distDir, { withFileTypes: true })
    .filter((entry) => entry.isFile())
    .map((entry) => entry.name)
    .sort()

  const phase1: R2UploadOp[] = []
  const phase2: R2UploadOp[] = []
  const phase3: R2UploadOp[] = []
  const phase4: R2UploadOp[] = []

  for (const filename of entries) {
    const localPath = path.join(distDir, filename)
    const contentType = detectContentType(filename)

    if (isPointerMetadata(filename)) {
      phase3.push({
        phase: 3,
        localPath,
        filename,
        key: `releases/${tag}/${filename}`,
        cacheControl: VERSIONED_METADATA_CACHE_CONTROL,
        contentType: 'text/yaml; charset=utf-8'
      })
      if (updateLatest) {
        phase4.push({
          phase: 4,
          localPath,
          filename,
          key: `releases/latest/${filename}`,
          cacheControl: LATEST_METADATA_CACHE_CONTROL,
          contentType: 'text/yaml; charset=utf-8'
        })
      }
      continue
    }

    phase1.push({
      phase: 1,
      localPath,
      filename,
      key: `releases/${tag}/${filename}`,
      cacheControl: IMMUTABLE_CACHE_CONTROL,
      ...(contentType ? { contentType } : {})
    })

    if (updateLatest && isWindowsLatestMirrorFile(filename, version)) {
      phase2.push({
        phase: 2,
        localPath,
        filename,
        key: `releases/latest/${filename}`,
        cacheControl: IMMUTABLE_CACHE_CONTROL,
        ...(contentType ? { contentType } : {})
      })
    }
  }

  return [...phase1, ...phase2, ...phase3, ...phase4]
}

const parseSimpleSemver = (version: string): [number, number, number] | null => {
  const match = version.match(/^(\d+)\.(\d+)\.(\d+)$/)
  if (!match) return null
  return [Number(match[1]), Number(match[2]), Number(match[3])]
}

const compareSemverDesc = (a: string, b: string): number => {
  const pa = parseSimpleSemver(a)
  const pb = parseSimpleSemver(b)
  if (!pa || !pb) return b.localeCompare(a)
  for (let i = 0; i < 3; i += 1) {
    if (pa[i] !== pb[i]) return pb[i] - pa[i]
  }
  return 0
}

export const selectStaleLatestWindowsKeys = (
  keys: readonly string[],
  currentVersion: string,
  keepCount = KEEP_LATEST_WINDOWS_VERSIONS
): string[] => {
  const winFileRe = /^releases\/latest\/inkiva-win-x64-(\d+\.\d+\.\d+)-setup\.exe(?:\.blockmap)?$/
  const versions = new Set<string>([currentVersion])
  const matched: Array<{ key: string; version: string }> = []

  for (const key of keys) {
    const match = key.match(winFileRe)
    if (!match) continue
    versions.add(match[1])
    matched.push({ key, version: match[1] })
  }

  const keepVersions = new Set(
    [...versions].sort(compareSemverDesc).slice(0, Math.max(1, keepCount))
  )
  keepVersions.add(currentVersion)

  return matched
    .filter((item) => !keepVersions.has(item.version))
    .map((item) => item.key)
    .sort()
}

export const parseMetadataVersion = (yamlText: string): string | null => {
  const match = yamlText.match(/^version:\s*['"]?([^'"\r\n]+)['"]?\s*$/m)
  return match ? match[1].trim() : null
}

type CliOptions = {
  distDir: string
  tag: string
  updateLatest: boolean
  dryRun: boolean
  skipVerify: boolean
  publicBaseUrl: string
}

export const parseArgs = (argv: readonly string[]): CliOptions => {
  let distDir = path.resolve(process.cwd(), process.env.UPDATE_ARTIFACTS_DIR ?? 'dist')
  let tag = (process.env.GITHUB_REF_NAME ?? '').trim()
  let explicitUpdateLatest: boolean | undefined
  let dryRun = false
  let skipVerify = false
  let publicBaseUrl = (process.env.R2_PUBLIC_BASE_URL ?? DEFAULT_R2_PUBLIC_BASE_URL)
    .trim()
    .replace(/\/+$/, '')

  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i]
    if (arg === '--dist' && argv[i + 1]) {
      distDir = path.resolve(process.cwd(), argv[++i])
    } else if (arg === '--tag' && argv[i + 1]) {
      tag = argv[++i].trim()
    } else if (arg === '--public-base-url' && argv[i + 1]) {
      publicBaseUrl = argv[++i].trim().replace(/\/+$/, '')
    } else if (arg === '--update-latest') {
      explicitUpdateLatest = true
    } else if (arg === '--no-update-latest') {
      explicitUpdateLatest = false
    } else if (arg === '--dry-run') {
      dryRun = true
    } else if (arg === '--skip-verify') {
      skipVerify = true
    } else {
      throw new Error(`Unknown argument: ${arg}`)
    }
  }

  if (!tag || !/^v\d+\.\d+\.\d+/.test(tag)) {
    throw new Error(`Invalid or missing release tag: '${tag}' (expected vX.Y.Z[-prerelease])`)
  }

  const isPrerelease = tag.includes('-')
  if (isPrerelease && explicitUpdateLatest === true) {
    throw new Error(`Refusing to update releases/latest/ for prerelease tag '${tag}'`)
  }
  const updateLatest = isPrerelease ? false : (explicitUpdateLatest ?? true)

  return { distDir, tag, updateLatest, dryRun, skipVerify, publicBaseUrl }
}

const runAws = (args: string[], endpointUrl: string, env: NodeJS.ProcessEnv): string => {
  return execFileSync('aws', [...args, '--endpoint-url', endpointUrl, '--region', 'auto'], {
    env,
    encoding: 'utf8',
    stdio: ['ignore', 'pipe', 'inherit']
  })
}

const verifyPublishedUrls = async({
  publicBaseUrl,
  tag,
  updateLatest
}: {
  publicBaseUrl: string
  tag: string
  updateLatest: boolean
}): Promise<void> => {
  const version = tag.replace(/^v/, '')
  const headUrls = [
    `${publicBaseUrl}/releases/${tag}/inkiva-win-x64-${version}-setup.exe`,
    `${publicBaseUrl}/releases/${tag}/inkiva-mac-arm64-${version}.dmg`,
    `${publicBaseUrl}/releases/${tag}/inkiva-mac-x64-${version}.dmg`
  ]

  for (const url of headUrls) {
    const res = await fetch(url, {
      method: 'HEAD',
      signal: AbortSignal.timeout(15_000)
    })
    if (!res.ok) {
      throw new Error(`R2 HEAD probe failed for ${url}: HTTP ${res.status}`)
    }
    console.log(`[r2-verify] HEAD ${res.status} ${url}`)
  }

  if (updateLatest) {
    for (const filename of ['latest.yml', 'latest-mac.yml']) {
      const url = `${publicBaseUrl}/releases/latest/${filename}`
      const res = await fetch(url, {
        method: 'GET',
        headers: { 'Cache-Control': 'no-cache' },
        signal: AbortSignal.timeout(15_000)
      })
      if (!res.ok) {
        throw new Error(`R2 GET probe failed for ${url}: HTTP ${res.status}`)
      }
      const body = await res.text()
      const foundVersion = parseMetadataVersion(body)
      if (foundVersion !== version) {
        throw new Error(
          `R2 metadata version mismatch at ${url}: expected ${version}, got ${foundVersion ?? 'none'}`
        )
      }
      console.log(`[r2-verify] GET ${res.status} ${url} (version=${foundVersion})`)
    }
  }
}

export const main = async(argv: readonly string[] = process.argv.slice(2)): Promise<void> => {
  const opts = parseArgs(argv)
  const ops = planR2UploadOperations({
    distDir: opts.distDir,
    tag: opts.tag,
    updateLatest: opts.updateLatest
  })

  if (ops.length === 0) {
    throw new Error(`No release files found in ${opts.distDir}`)
  }

  if (opts.dryRun) {
    console.log(JSON.stringify({
      tag: opts.tag,
      updateLatest: opts.updateLatest,
      publicBaseUrl: opts.publicBaseUrl,
      operations: ops.map(({ localPath: _localPath, ...rest }) => rest)
    }, null, 2))
    return
  }

  const accountId = process.env.R2_ACCOUNT_ID?.trim()
  const accessKeyId = process.env.R2_ACCESS_KEY_ID?.trim()
  const secretAccessKey = process.env.R2_SECRET_ACCESS_KEY?.trim()
  const bucket = process.env.R2_BUCKET?.trim()
  if (!accountId || !accessKeyId || !secretAccessKey || !bucket) {
    throw new Error(
      'Missing required R2 environment variables: R2_ACCOUNT_ID, R2_ACCESS_KEY_ID, R2_SECRET_ACCESS_KEY, R2_BUCKET'
    )
  }

  const endpointUrl = `https://${accountId}.r2.cloudflarestorage.com`
  const awsEnv: NodeJS.ProcessEnv = {
    ...process.env,
    AWS_ACCESS_KEY_ID: accessKeyId,
    AWS_SECRET_ACCESS_KEY: secretAccessKey,
    AWS_DEFAULT_REGION: 'auto',
    AWS_EC2_METADATA_DISABLED: 'true'
  }

  for (const op of ops) {
    const args = [
      's3',
      'cp',
      op.localPath,
      `s3://${bucket}/${op.key}`,
      '--cache-control',
      op.cacheControl,
      '--only-show-errors'
    ]
    if (op.contentType) {
      args.push('--content-type', op.contentType)
    }
    console.log(`[r2-upload] phase=${op.phase} ${op.key} (${op.cacheControl})`)
    runAws(args, endpointUrl, awsEnv)
  }

  if (!opts.skipVerify) {
    await verifyPublishedUrls({
      publicBaseUrl: opts.publicBaseUrl,
      tag: opts.tag,
      updateLatest: opts.updateLatest
    })
  }

  if (opts.updateLatest) {
    const version = opts.tag.replace(/^v/, '')
    const listOutput = runAws(
      [
        's3api',
        'list-objects-v2',
        '--bucket',
        bucket,
        '--prefix',
        'releases/latest/',
        '--query',
        'Contents[].Key',
        '--output',
        'json'
      ],
      endpointUrl,
      awsEnv
    )
    const keys = (JSON.parse(listOutput || '[]') ?? []) as string[]
    const staleKeys = selectStaleLatestWindowsKeys(keys, version, KEEP_LATEST_WINDOWS_VERSIONS)
    for (const staleKey of staleKeys) {
      console.log(`[r2-prune] removing stale ${staleKey}`)
      runAws(['s3', 'rm', `s3://${bucket}/${staleKey}`, '--only-show-errors'], endpointUrl, awsEnv)
    }
  }
}

const isMain = process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)
if (isMain) {
  main().catch((error: unknown) => {
    console.error(`::error::${error instanceof Error ? error.message : String(error)}`)
    process.exit(1)
  })
}
