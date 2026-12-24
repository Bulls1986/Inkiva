import { spawn, type ChildProcess } from 'node:child_process'
import fs from 'node:fs'
import fsPromises from 'node:fs/promises'
import path from 'node:path'
import type {
  GitFileBadge,
  GitHeadChangedEvent,
  GitHeadContentResult,
  GitRepoInfo,
  GitStatusResult
} from '@shared/types/git'

export const GIT_READ_ONLY_SUBCOMMAND_WHITELIST = ['rev-parse', 'status', 'show'] as const
export const GIT_PROBE_TIMEOUT_MS = 3_000
export const GIT_COMMAND_TIMEOUT_MS = 5_000
export const GIT_MAX_STDOUT_BYTES = 2 * 1024 * 1024
export const GIT_STATUS_DEBOUNCE_MS = 500
const GIT_META_MAX_BYTES = 4 * 1024
const GIT_SIGKILL_GRACE_MS = 1_500

const ALLOWED_SUBCOMMANDS = new Set<string>(GIT_READ_ONLY_SUBCOMMAND_WHITELIST)

/**
 * Guards every git invocation against write subcommands (add/commit/checkout/reset/stash/push).
 */
export function assertReadOnlyGitArgs(args: readonly string[]): void {
  const subcommand = args[0]
  if (!subcommand || !ALLOWED_SUBCOMMANDS.has(subcommand)) {
    throw new Error(`Forbidden non-read-only git subcommand: ${String(subcommand)}`)
  }
}

type SpawnLike = typeof spawn

export interface GitReadOnlyServiceOptions {
  gitBin?: string
  spawnFn?: SpawnLike
  probeTimeoutMs?: number
  commandTimeoutMs?: number
  maxStdoutBytes?: number
  onHeadChanged?: (event: GitHeadChangedEvent) => void
}

interface ExecResult {
  exitCode: number | null
  stdout: Buffer
  stderr: string
  enoent: boolean
  timedOut: boolean
  truncated: boolean
}

const normalizeCacheKey = (dirPath: string): string => {
  const resolved = path.resolve(dirPath)
  return process.platform === 'win32' ? resolved.toLowerCase() : resolved
}

const isContainedPath = (rootReal: string, targetReal: string): boolean => {
  const rel = path.relative(rootReal, targetReal)
  if (!rel || rel === '.' || rel.startsWith('..') || path.isAbsolute(rel)) {
    return false
  }
  return true
}

const toPosixRelativePath = (rootReal: string, targetReal: string): string | null => {
  if (!isContainedPath(rootReal, targetReal)) return null
  const rel = path.relative(rootReal, targetReal)
  if (!rel || rel.includes('\0')) return null
  return rel.split(path.sep).join('/')
}

const parseGitHeadBranch = (headRaw: string): string | null => {
  const trimmed = headRaw.trim()
  if (!trimmed) return null
  const refPrefix = 'ref:'
  if (trimmed.startsWith(refPrefix)) {
    const refTarget = trimmed.slice(refPrefix.length).trim()
    const headsPrefix = 'refs/heads/'
    if (refTarget.startsWith(headsPrefix)) {
      return refTarget.slice(headsPrefix.length) || null
    }
    return refTarget || null
  }
  return trimmed.slice(0, 7)
}

const resolveSafeGitHeadPath = async(repoRoot: string): Promise<string | null> => {
  try {
    const dotGitPath = path.join(repoRoot, '.git')
    const stat = await fsPromises.lstat(dotGitPath)
    if (stat.isSymbolicLink()) return null
    let gitDir = dotGitPath
    if (stat.isFile()) {
      if (stat.size > GIT_META_MAX_BYTES) return null
      const pointer = await fsPromises.readFile(dotGitPath, 'utf8')
      const match = /^gitdir:\s*(.+)$/m.exec(pointer)
      if (!match?.[1]) return null
      gitDir = path.resolve(repoRoot, match[1].trim())
      const gitDirStat = await fsPromises.lstat(gitDir)
      if (gitDirStat.isSymbolicLink() || !gitDirStat.isDirectory()) return null
    } else if (!stat.isDirectory()) {
      return null
    }
    const headPath = path.join(gitDir, 'HEAD')
    const headStat = await fsPromises.lstat(headPath)
    if (headStat.isSymbolicLink() || !headStat.isFile() || headStat.size > GIT_META_MAX_BYTES) {
      return null
    }
    const [realGitDir, realHeadPath] = await Promise.all([
      fsPromises.realpath(gitDir),
      fsPromises.realpath(headPath)
    ])
    if (!isContainedPath(realGitDir, realHeadPath)) return null
    return headPath
  } catch {
    return null
  }
}

const readBranchFromGitDir = async(repoRoot: string): Promise<string | null> => {
  try {
    const headPath = await resolveSafeGitHeadPath(repoRoot)
    if (!headPath) return null
    const headRaw = await fsPromises.readFile(headPath, 'utf8')
    return parseGitHeadBranch(headRaw)
  } catch {
    return null
  }
}

const resolveGitHeadFilePath = async(repoRoot: string): Promise<string | null> => {
  try {
    const headPath = await resolveSafeGitHeadPath(repoRoot)
    if (!headPath) return null
    await fsPromises.access(headPath, fs.constants.R_OK)
    return headPath
  } catch {
    return null
  }
}

/**
 * Parses `git status --porcelain=v1 -z -uall` output into absolute path -> 'M' | 'U'.
 * In `-z` mode, entries are NUL-separated and renames/copies (`R`/`C`) emit an
 * extra NUL-terminated source path immediately following the destination entry.
 */
export function parsePorcelainZStatus(
  repoRoot: string,
  rawStdout: Buffer
): Record<string, GitFileBadge> {
  const files: Record<string, GitFileBadge> = {}
  const text = rawStdout.toString('utf8')
  const parts = text.split('\0')

  for (let i = 0; i < parts.length; i += 1) {
    const entry = parts[i]
    if (!entry || entry.length < 4) continue
    const x = entry[0] ?? ' '
    const y = entry[1] ?? ' '
    const relPosix = entry.slice(3)
    if (!relPosix) continue

    const isRenameOrCopy = x === 'R' || x === 'C' || y === 'R' || y === 'C'
    if (isRenameOrCopy) {
      i += 1
    }

    if (x === '!' && y === '!') continue
    const badge: GitFileBadge = x === '?' && y === '?' ? 'U' : 'M'
    const absPath = path.resolve(repoRoot, relPosix)
    files[absPath] = badge
  }

  return files
}

export class GitReadOnlyService {
  private readonly gitBin: string
  private readonly spawnFn: SpawnLike
  private readonly probeTimeoutMs: number
  private readonly commandTimeoutMs: number
  private readonly maxStdoutBytes: number
  private readonly onHeadChanged?: (event: GitHeadChangedEvent) => void

  private gitBinaryMissing = false
  private disposed = false
  private readonly repoCache = new Map<string, GitRepoInfo>()
  private readonly inFlightProbes = new Map<string, Promise<GitRepoInfo>>()
  private readonly inFlightStatuses = new Map<string, Promise<GitStatusResult>>()
  private readonly headWatchers = new Map<string, fs.FSWatcher>()

  constructor(options: GitReadOnlyServiceOptions = {}) {
    this.gitBin = options.gitBin ?? 'git'
    this.spawnFn = options.spawnFn ?? spawn
    this.probeTimeoutMs = options.probeTimeoutMs ?? GIT_PROBE_TIMEOUT_MS
    this.commandTimeoutMs = options.commandTimeoutMs ?? GIT_COMMAND_TIMEOUT_MS
    this.maxStdoutBytes = options.maxStdoutBytes ?? GIT_MAX_STDOUT_BYTES
    this.onHeadChanged = options.onHeadChanged
  }

  async probeRepo(dirPath: string): Promise<GitRepoInfo> {
    if (!dirPath || this.gitBinaryMissing) {
      return { isGitRepo: false, repoRoot: null, branch: null }
    }

    const key = normalizeCacheKey(dirPath)
    const cached = this.repoCache.get(key)
    if (cached) return cached

    const existing = this.inFlightProbes.get(key)
    if (existing) return existing

    const task = this._probeRepoUncached(dirPath, key).finally(() => {
      this.inFlightProbes.delete(key)
    })
    this.inFlightProbes.set(key, task)
    return task
  }

  private async _probeRepoUncached(dirPath: string, key: string): Promise<GitRepoInfo> {
    const res = await this._execGit(dirPath, ['rev-parse', '--show-toplevel'], this.probeTimeoutMs)
    if (res.enoent) {
      this.gitBinaryMissing = true
      const miss: GitRepoInfo = { isGitRepo: false, repoRoot: null, branch: null }
      this.repoCache.set(key, miss)
      return miss
    }
    if (res.timedOut || res.exitCode !== 0) {
      const nonGit: GitRepoInfo = { isGitRepo: false, repoRoot: null, branch: null }
      this.repoCache.set(key, nonGit)
      return nonGit
    }

    const rawTopLevel = res.stdout.toString('utf8').trim()
    if (!rawTopLevel) {
      const nonGit: GitRepoInfo = { isGitRepo: false, repoRoot: null, branch: null }
      this.repoCache.set(key, nonGit)
      return nonGit
    }

    let repoRoot = path.resolve(rawTopLevel)
    try {
      repoRoot = await fsPromises.realpath(repoRoot)
    } catch {
      // Fall back to resolved path when realpath is unavailable in test mocks.
    }

    const branch = await readBranchFromGitDir(repoRoot)
    const info: GitRepoInfo = { isGitRepo: true, repoRoot, branch }
    this.repoCache.set(key, info)
    this.repoCache.set(normalizeCacheKey(repoRoot), info)
    void this._ensureHeadWatcher(repoRoot)
    return info
  }

  async getStatus(targetDir: string): Promise<GitStatusResult> {
    const repoInfo = await this.probeRepo(targetDir)
    if (!repoInfo.isGitRepo || !repoInfo.repoRoot) {
      return { isGitRepo: false, repoRoot: null, branch: null, files: {} }
    }

    const repoKey = normalizeCacheKey(repoInfo.repoRoot)
    const existing = this.inFlightStatuses.get(repoKey)
    if (existing) return existing

    const task = this._getStatusUncached(repoInfo.repoRoot).finally(() => {
      this.inFlightStatuses.delete(repoKey)
    })
    this.inFlightStatuses.set(repoKey, task)
    return task
  }

  private async _getStatusUncached(repoRoot: string): Promise<GitStatusResult> {
    const [execRes, branch] = await Promise.all([
      this._execGit(repoRoot, ['status', '--porcelain=v1', '-z', '-uall'], this.commandTimeoutMs),
      readBranchFromGitDir(repoRoot)
    ])

    if (execRes.enoent) {
      this.gitBinaryMissing = true
      return { isGitRepo: false, repoRoot: null, branch: null, files: {} }
    }

    if (execRes.timedOut || (execRes.exitCode !== 0 && !execRes.truncated)) {
      return { isGitRepo: true, repoRoot, branch, files: {}, truncated: execRes.truncated }
    }

    const files = parsePorcelainZStatus(repoRoot, execRes.stdout)
    return {
      isGitRepo: true,
      repoRoot,
      branch,
      files,
      ...(execRes.truncated ? { truncated: true } : {})
    }
  }

  async getHeadContent(workspaceOrDir: string, filePath: string): Promise<GitHeadContentResult> {
    if (!filePath || this.gitBinaryMissing) {
      return {
        ok: false,
        status: 'not-git',
        content: null,
        repoRoot: null,
        relativePath: null,
        branch: null
      }
    }

    const probeTarget = workspaceOrDir || path.dirname(filePath)
    const repoInfo = await this.probeRepo(probeTarget)
    if (!repoInfo.isGitRepo || !repoInfo.repoRoot) {
      return {
        ok: false,
        status: 'not-git',
        content: null,
        repoRoot: null,
        relativePath: null,
        branch: null
      }
    }

    let rootReal: string
    let fileReal: string
    try {
      rootReal = await fsPromises.realpath(repoInfo.repoRoot)
      fileReal = await fsPromises.realpath(filePath)
    } catch {
      return {
        ok: false,
        status: 'error',
        content: null,
        repoRoot: repoInfo.repoRoot,
        relativePath: null,
        branch: repoInfo.branch
      }
    }

    const posixRelPath = toPosixRelativePath(rootReal, fileReal)
    if (!posixRelPath) {
      return {
        ok: false,
        status: 'error',
        content: null,
        repoRoot: rootReal,
        relativePath: null,
        branch: repoInfo.branch
      }
    }

    const res = await this._execGit(rootReal, ['show', `HEAD:${posixRelPath}`], this.commandTimeoutMs)
    if (res.enoent) {
      this.gitBinaryMissing = true
      return {
        ok: false,
        status: 'not-git',
        content: null,
        repoRoot: null,
        relativePath: null,
        branch: null
      }
    }

    if (res.truncated) {
      return {
        ok: false,
        status: 'error',
        content: null,
        repoRoot: rootReal,
        relativePath: posixRelPath,
        branch: repoInfo.branch,
        truncated: true
      }
    }

    if (res.timedOut) {
      return {
        ok: false,
        status: 'error',
        content: null,
        repoRoot: rootReal,
        relativePath: posixRelPath,
        branch: repoInfo.branch
      }
    }

    if (res.exitCode !== 0) {
      const lowerErr = res.stderr.toLowerCase()
      const isUntrackedOrMissingInHead =
        lowerErr.includes('not in') ||
        lowerErr.includes('does not exist') ||
        lowerErr.includes('bad revision') ||
        lowerErr.includes('invalid object name')
      if (isUntrackedOrMissingInHead) {
        return {
          ok: true,
          status: 'untracked',
          content: null,
          repoRoot: rootReal,
          relativePath: posixRelPath,
          branch: repoInfo.branch
        }
      }
      return {
        ok: false,
        status: 'error',
        content: null,
        repoRoot: rootReal,
        relativePath: posixRelPath,
        branch: repoInfo.branch
      }
    }

    return {
      ok: true,
      status: 'found',
      content: res.stdout.toString('utf8'),
      repoRoot: rootReal,
      relativePath: posixRelPath,
      branch: repoInfo.branch
    }
  }

  invalidateRepoCache(dirPath?: string): void {
    if (!dirPath) {
      this.gitBinaryMissing = false
      this.repoCache.clear()
      return
    }
    this.gitBinaryMissing = false
    const key = normalizeCacheKey(dirPath)
    const cached = this.repoCache.get(key)
    this.repoCache.delete(key)
    if (cached?.repoRoot) {
      this.repoCache.delete(normalizeCacheKey(cached.repoRoot))
    }
  }

  dispose(): void {
    this.disposed = true
    for (const watcher of this.headWatchers.values()) {
      try {
        watcher.close()
      } catch {
        // ignore close failures
      }
    }
    this.headWatchers.clear()
    this.repoCache.clear()
    this.inFlightProbes.clear()
    this.inFlightStatuses.clear()
  }

  private async _ensureHeadWatcher(repoRoot: string): Promise<void> {
    if (this.disposed) return
    const key = normalizeCacheKey(repoRoot)
    if (this.headWatchers.has(key)) return

    const headPath = await resolveGitHeadFilePath(repoRoot)
    if (this.disposed || !headPath || this.headWatchers.has(key)) return

    try {
      // Zero polling: only subscribe to OS-native .git/HEAD updates so branch
      // switches or commits invalidate cached repo metadata without timers.
      const watcher = fs.watch(headPath, () => {
        if (this.disposed) return
        this.invalidateRepoCache(repoRoot)
        void readBranchFromGitDir(repoRoot).then((branch) => {
          if (!this.disposed) {
            this.onHeadChanged?.({ repoRoot, branch })
          }
        })
      })
      watcher.on('error', () => {
        this.headWatchers.delete(key)
        try {
          watcher.close()
        } catch {
          // ignore
        }
      })
      this.headWatchers.set(key, watcher)
    } catch {
      // Watcher is best-effort; cache invalidates on workspace switch too.
    }
  }

  private _execGit(cwd: string, args: readonly string[], timeoutMs: number): Promise<ExecResult> {
    assertReadOnlyGitArgs(args)

    return new Promise<ExecResult>((resolve) => {
      let settled = false
      let timedOut = false
      let truncated = false
      const stdoutChunks: Buffer[] = []
      let stdoutBytes = 0
      const stderrChunks: string[] = []
      let child: ChildProcess | undefined
      let killTimer: ReturnType<typeof setTimeout> | null = null

      const scheduleForceKill = (): void => {
        if (killTimer !== null) return
        try {
          child?.kill('SIGTERM')
        } catch {
          // ignore
        }
        killTimer = setTimeout(() => {
          killTimer = null
          try {
            child?.kill('SIGKILL')
          } catch {
            // ignore
          }
        }, GIT_SIGKILL_GRACE_MS)
        killTimer.unref?.()
      }

      const cleanupChild = (): void => {
        if (killTimer !== null) {
          clearTimeout(killTimer)
          killTimer = null
        }
        child?.stdout?.removeListener('data', onStdoutData)
        child?.stderr?.removeListener('data', onStderrData)
      }

      const finish = (result: ExecResult): void => {
        if (settled) return
        settled = true
        clearTimeout(timer)
        resolve(result)
      }

      const timer = setTimeout(() => {
        timedOut = true
        scheduleForceKill()
        finish({
          exitCode: null,
          stdout: Buffer.concat(stdoutChunks),
          stderr: stderrChunks.join(''),
          enoent: false,
          timedOut: true,
          truncated
        })
      }, timeoutMs)

      const onStdoutData = (chunk: Buffer | string): void => {
        if (settled || truncated) return
        const buf = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk, 'utf8')
        if (stdoutBytes + buf.length > this.maxStdoutBytes) {
          const remaining = Math.max(0, this.maxStdoutBytes - stdoutBytes)
          if (remaining > 0) {
            stdoutChunks.push(buf.subarray(0, remaining))
            stdoutBytes += remaining
          }
          truncated = true
          scheduleForceKill()
          return
        }
        stdoutChunks.push(buf)
        stdoutBytes += buf.length
      }

      const onStderrData = (chunk: Buffer | string): void => {
        if (stderrChunks.length < 16) {
          stderrChunks.push(Buffer.isBuffer(chunk) ? chunk.toString('utf8') : chunk)
        }
      }

      try {
        child = this.spawnFn(this.gitBin, [...args], {
          cwd,
          shell: false,
          stdio: ['ignore', 'pipe', 'pipe']
        })
      } catch (err) {
        cleanupChild()
        const enoent = (err as NodeJS.ErrnoException | null)?.code === 'ENOENT'
        finish({
          exitCode: null,
          stdout: Buffer.alloc(0),
          stderr: err instanceof Error ? err.message : String(err),
          enoent,
          timedOut: false,
          truncated: false
        })
        return
      }

      child.stdout?.on('data', onStdoutData)
      child.stderr?.on('data', onStderrData)

      child.on('error', (err: NodeJS.ErrnoException) => {
        cleanupChild()
        finish({
          exitCode: null,
          stdout: Buffer.concat(stdoutChunks),
          stderr: err.message,
          enoent: err.code === 'ENOENT',
          timedOut,
          truncated
        })
      })

      child.on('close', (code) => {
        cleanupChild()
        finish({
          exitCode: code,
          stdout: Buffer.concat(stdoutChunks),
          stderr: stderrChunks.join(''),
          enoent: false,
          timedOut,
          truncated
        })
      })
    })
  }
}
