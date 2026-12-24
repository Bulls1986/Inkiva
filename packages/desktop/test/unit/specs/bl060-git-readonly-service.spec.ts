import { EventEmitter } from 'node:events'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'

const tempDirs: string[] = []

const makeTempDir = (): string => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'inkiva-bl060-'))
  tempDirs.push(dir)
  return dir
}

afterEach(() => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop()!
    fs.rmSync(dir, { recursive: true, force: true })
  }
})

interface MockChildSpec {
  exitCode?: number | null
  stdout?: string | Buffer
  stderr?: string
  error?: NodeJS.ErrnoException
  hang?: boolean
  chunkBytes?: number
  chunks?: number
}

const createMockSpawn = (handler: (cmd: string, args: string[], cwd: string) => MockChildSpec) => {
  const calls: Array<{ cmd: string; args: string[]; cwd: string; shell: unknown }> = []

  const spawnFn = vi.fn((cmd: string, args: string[], options: { cwd?: string; shell?: boolean }) => {
    const cwd = options?.cwd ?? ''
    calls.push({ cmd, args: [...args], cwd, shell: options?.shell })
    const spec = handler(cmd, args, cwd)
    const child = new EventEmitter() as EventEmitter & {
      stdout: EventEmitter
      stderr: EventEmitter
      kill: ReturnType<typeof vi.fn>
      killed: boolean
    }
    child.stdout = new EventEmitter()
    child.stderr = new EventEmitter()
    child.killed = false
    child.kill = vi.fn(() => {
      child.killed = true
      queueMicrotask(() => {
        child.emit('close', null, 'SIGTERM')
      })
      return true
    })

    if (!spec.hang) {
      queueMicrotask(() => {
        if (spec.error) {
          child.emit('error', spec.error)
          return
        }
        if (spec.chunkBytes && spec.chunks) {
          for (let i = 0; i < spec.chunks; i += 1) {
            if (child.killed) break
            child.stdout.emit('data', Buffer.alloc(spec.chunkBytes, 'a'))
          }
          if (!child.killed) {
            child.emit('close', spec.exitCode ?? 0, null)
          }
          return
        }
        if (spec.stdout !== undefined) {
          child.stdout.emit('data', Buffer.isBuffer(spec.stdout) ? spec.stdout : Buffer.from(spec.stdout, 'utf8'))
        }
        if (spec.stderr !== undefined) {
          child.stderr.emit('data', Buffer.from(spec.stderr, 'utf8'))
        }
        child.emit('close', spec.exitCode ?? 0, null)
      })
    }

    return child
  })

  return { spawnFn, calls }
}

describe('BL-060 GitReadOnlyService', () => {
  it('enforces the read-only subcommand whitelist and blocks write commands', async() => {
    const {
      GIT_READ_ONLY_SUBCOMMAND_WHITELIST,
      assertReadOnlyGitArgs
    } = await import('main_renderer/git/gitReadOnlyService')

    expect([...GIT_READ_ONLY_SUBCOMMAND_WHITELIST]).toEqual(['rev-parse', 'status', 'show'])

    for (const forbidden of [
      ['add', '.'],
      ['commit', '-m', 'x'],
      ['checkout', '--', 'a.md'],
      ['reset', '--hard'],
      ['stash'],
      ['push'],
      ['pull'],
      ['rebase']
    ]) {
      expect(() => assertReadOnlyGitArgs(forbidden)).toThrow(/read-only/i)
    }

    expect(() => assertReadOnlyGitArgs(['rev-parse', '--show-toplevel'])).not.toThrow()
    expect(() => assertReadOnlyGitArgs(['status', '--porcelain=v1', '-z', '-uall'])).not.toThrow()
    expect(() => assertReadOnlyGitArgs(['show', 'HEAD:README.md'])).not.toThrow()
  })

  it('spawns git with shell:false and caches non-git directories with zero polling', async() => {
    const { GitReadOnlyService } = await import('main_renderer/git/gitReadOnlyService')
    const dir = makeTempDir()
    const { spawnFn, calls } = createMockSpawn(() => ({
      exitCode: 128,
      stderr: 'fatal: not a git repository'
    }))

    const service = new GitReadOnlyService({ spawnFn: spawnFn as never })
    const first = await service.probeRepo(dir)
    const second = await service.probeRepo(dir)

    expect(first).toEqual({ isGitRepo: false, repoRoot: null, branch: null })
    expect(second).toEqual({ isGitRepo: false, repoRoot: null, branch: null })
    expect(calls).toHaveLength(1)
    expect(calls[0]!.args).toEqual(['rev-parse', '--show-toplevel'])
    expect(calls[0]!.shell).toBe(false)

    // Invalidation clears non-git cache for workspace change / HEAD change
    service.invalidateRepoCache(dir)
    await service.probeRepo(dir)
    expect(calls).toHaveLength(2)
    service.dispose()
  })

  it('handles ENOENT (git not installed) silently and disables further git invocations until invalidated', async() => {
    const { GitReadOnlyService } = await import('main_renderer/git/gitReadOnlyService')
    const dir = makeTempDir()
    const enoent: NodeJS.ErrnoException = Object.assign(new Error('spawn git ENOENT'), { code: 'ENOENT' })
    const { spawnFn, calls } = createMockSpawn(() => ({ error: enoent }))

    const service = new GitReadOnlyService({ spawnFn: spawnFn as never })
    const probe = await service.probeRepo(dir)
    const status = await service.getStatus(dir)

    expect(probe).toEqual({ isGitRepo: false, repoRoot: null, branch: null })
    expect(status).toEqual({ isGitRepo: false, repoRoot: null, branch: null, files: {} })
    expect(calls).toHaveLength(1)
    service.dispose()
  })

  it('parses git status --porcelain=v1 -z -uall into M and U badges and coalesces concurrent calls', async() => {
    const { GitReadOnlyService } = await import('main_renderer/git/gitReadOnlyService')
    const repoDir = makeTempDir()
    const realRepoDir = fs.realpathSync(repoDir)
    fs.mkdirSync(path.join(realRepoDir, '.git'), { recursive: true })
    fs.writeFileSync(path.join(realRepoDir, '.git', 'HEAD'), 'ref: refs/heads/feat/wave2\n')

    const porcelainZ = [
      ' M docs/changed.md',
      'M  docs/staged.md',
      'R  docs/renamed.md',
      'docs/old.md',
      '?? docs/untracked.md',
      '!! ignored.md'
    ].join('\0') + '\0'

    const { spawnFn, calls } = createMockSpawn((_cmd, args) => {
      if (args[0] === 'rev-parse') {
        return { exitCode: 0, stdout: `${realRepoDir}\n` }
      }
      if (args[0] === 'status') {
        return { exitCode: 0, stdout: porcelainZ }
      }
      return { exitCode: 1 }
    })

    const service = new GitReadOnlyService({ spawnFn: spawnFn as never })
    const [resA, resB] = await Promise.all([
      service.getStatus(realRepoDir),
      service.getStatus(realRepoDir)
    ])

    // Single-flight coalescing ensures status runs once for concurrent requests
    const statusCalls = calls.filter((c) => c.args[0] === 'status')
    expect(statusCalls).toHaveLength(1)
    expect(statusCalls[0]!.args).toEqual(['status', '--porcelain=v1', '-z', '-uall'])

    expect(resA).toEqual(resB)
    expect(resA.isGitRepo).toBe(true)
    expect(resA.repoRoot).toBe(realRepoDir)
    expect(resA.branch).toBe('feat/wave2')
    expect(resA.files[path.resolve(realRepoDir, 'docs/changed.md')]).toBe('M')
    expect(resA.files[path.resolve(realRepoDir, 'docs/staged.md')]).toBe('M')
    expect(resA.files[path.resolve(realRepoDir, 'docs/renamed.md')]).toBe('M')
    expect(resA.files[path.resolve(realRepoDir, 'docs/old.md')]).toBeUndefined()
    expect(resA.files[path.resolve(realRepoDir, 'docs/untracked.md')]).toBe('U')
    expect(resA.files[path.resolve(realRepoDir, 'ignored.md')]).toBeUndefined()
    service.dispose()
  })

  it('blocks path traversal / symlink escape via fs.realpath in showHeadContent', async() => {
    const { GitReadOnlyService } = await import('main_renderer/git/gitReadOnlyService')
    const repoDir = makeTempDir()
    const outsideDir = makeTempDir()
    const outsideFile = path.join(outsideDir, 'secret.md')
    fs.writeFileSync(outsideFile, 'secret')

    const realRepoDir = fs.realpathSync(repoDir)
    const linkInside = path.join(realRepoDir, 'escape.md')
    try {
      fs.symlinkSync(outsideFile, linkInside)
    } catch {
      // Symlinks may be restricted on some setups; traversal test with .. still runs below.
    }

    const { spawnFn, calls } = createMockSpawn((_cmd, args) => {
      if (args[0] === 'rev-parse') {
        return { exitCode: 0, stdout: `${realRepoDir}\n` }
      }
      if (args[0] === 'show') {
        return { exitCode: 0, stdout: '# HEAD Content\n' }
      }
      return { exitCode: 1 }
    })

    const service = new GitReadOnlyService({ spawnFn: spawnFn as never })

    // Direct .. outside repo
    const escapedDirect = await service.getHeadContent(realRepoDir, path.join(realRepoDir, '..', path.basename(outsideDir), 'secret.md'))
    expect(escapedDirect.ok).toBe(false)
    expect(escapedDirect.content).toBeNull()

    // Symlink pointing outside repo
    if (fs.existsSync(linkInside)) {
      const escapedSymlink = await service.getHeadContent(realRepoDir, linkInside)
      expect(escapedSymlink.ok).toBe(false)
      expect(escapedSymlink.content).toBeNull()
    }

    // Valid inside file
    const insideFile = path.join(realRepoDir, 'note.md')
    fs.writeFileSync(insideFile, '# Local')
    const okRes = await service.getHeadContent(realRepoDir, insideFile)
    expect(okRes.ok).toBe(true)
    expect(okRes.status).toBe('found')
    expect(okRes.content).toBe('# HEAD Content\n')
    expect(okRes.relativePath).toBe('note.md')
    expect(calls.some((c) => c.args[0] === 'show' && c.args[1] === 'HEAD:note.md')).toBe(true)
    service.dispose()
  })

  it('degrades silently for untracked files in git show HEAD:<rel>', async() => {
    const { GitReadOnlyService } = await import('main_renderer/git/gitReadOnlyService')
    const repoDir = makeTempDir()
    const realRepoDir = fs.realpathSync(repoDir)
    const filePath = path.join(realRepoDir, 'draft.md')
    fs.writeFileSync(filePath, '# Draft')

    const { spawnFn } = createMockSpawn((_cmd, args) => {
      if (args[0] === 'rev-parse') {
        return { exitCode: 0, stdout: `${realRepoDir}\n` }
      }
      if (args[0] === 'show') {
        return {
          exitCode: 128,
          stderr: "fatal: path 'draft.md' exists on disk, but not in 'HEAD'"
        }
      }
      return { exitCode: 1 }
    })

    const service = new GitReadOnlyService({ spawnFn: spawnFn as never })
    const res = await service.getHeadContent(realRepoDir, filePath)

    expect(res.ok).toBe(true)
    expect(res.status).toBe('untracked')
    expect(res.content).toBeNull()
    service.dispose()
  })

  it('enforces command timeouts and 2 MB stdout cap', async() => {
    const { GitReadOnlyService, GIT_MAX_STDOUT_BYTES } = await import('main_renderer/git/gitReadOnlyService')
    const dir = makeTempDir()
    const realDir = fs.realpathSync(dir)

    // 1. Timeout test for rev-parse (using short test timeout override)
    const hangMock = createMockSpawn(() => ({ hang: true }))
    const timedService = new GitReadOnlyService({
      spawnFn: hangMock.spawnFn as never,
      probeTimeoutMs: 25,
      commandTimeoutMs: 25
    })
    const timedProbe = await timedService.probeRepo(realDir)
    expect(timedProbe).toEqual({ isGitRepo: false, repoRoot: null, branch: null })
    timedService.dispose()

    // 2. 2 MB stdout cap on git status
    expect(GIT_MAX_STDOUT_BYTES).toBe(2 * 1024 * 1024)
    const hugeMock = createMockSpawn((_cmd, args) => {
      if (args[0] === 'rev-parse') {
        return { exitCode: 0, stdout: `${realDir}\n` }
      }
      return {
        exitCode: 0,
        chunkBytes: 512 * 1024,
        chunks: 6 // 3 MB > 2 MB cap
      }
    })
    const cappedService = new GitReadOnlyService({ spawnFn: hugeMock.spawnFn as never })
    const status = await cappedService.getStatus(realDir)
    expect(status.truncated).toBe(true)
    cappedService.dispose()
  })

  it('does not leak fs.watch handle if dispose() runs before _ensureHeadWatcher resolves HEAD (R5-3-1)', async() => {
    const { GitReadOnlyService } = await import('main_renderer/git/gitReadOnlyService')
    const fsPromises = await import('node:fs/promises')
    const repoDir = makeTempDir()
    const realRepoDir = fs.realpathSync(repoDir)
    fs.mkdirSync(path.join(realRepoDir, '.git'), { recursive: true })
    fs.writeFileSync(path.join(realRepoDir, '.git', 'HEAD'), 'ref: refs/heads/main\n')

    const watchSpy = vi.spyOn(fs, 'watch').mockReturnValue({
      on: vi.fn(),
      close: vi.fn()
    } as never)
    const origLstat = fsPromises.default.lstat.bind(fsPromises.default)
    let releaseLstat!: () => void
    let headWatcherLstatEntered!: () => void
    const enteredPromise = new Promise<void>((resolve) => { headWatcherLstatEntered = resolve })
    const gatePromise = new Promise<void>((resolve) => { releaseLstat = resolve })
    let gatedOnce = false
    const lstatSpy = vi.spyOn(fsPromises.default, 'lstat').mockImplementation(async(targetPath: fs.PathLike) => {
      if (!gatedOnce && String(targetPath) === path.join(realRepoDir, '.git')) {
        // Let readBranchFromGitDir run first; gate the second .git lstat inside _ensureHeadWatcher.
        if (probeReturned) {
          gatedOnce = true
          headWatcherLstatEntered()
          await gatePromise
        }
      }
      return origLstat(targetPath)
    })

    let probeReturned = false
    const { spawnFn } = createMockSpawn((_cmd, args) => {
      if (args[0] === 'rev-parse') return { exitCode: 0, stdout: `${realRepoDir}\n` }
      return { exitCode: 0 }
    })

    try {
      const service = new GitReadOnlyService({ spawnFn: spawnFn as never })
      await service.probeRepo(realRepoDir)
      probeReturned = true
      // Trigger watcher lookup asynchronously while lstat is paused
      const ensurePromise = (service as unknown as { _ensureHeadWatcher: (r: string) => Promise<void> })._ensureHeadWatcher(realRepoDir)
      await enteredPromise
      service.dispose()
      releaseLstat()
      await ensurePromise
      expect(watchSpy).not.toHaveBeenCalled()
    } finally {
      releaseLstat()
      lstatSpy.mockRestore()
      watchSpy.mockRestore()
    }
  })

  it('rejects symlink .git, symlink HEAD, and oversized .git/HEAD files (R5-3-2)', async() => {
    const { GitReadOnlyService } = await import('main_renderer/git/gitReadOnlyService')
    const outsideDir = makeTempDir()
    const outsideGitDir = path.join(outsideDir, 'outside-git')
    fs.mkdirSync(outsideGitDir, { recursive: true })
    const outsideHead = path.join(outsideGitDir, 'HEAD')
    fs.writeFileSync(outsideHead, 'ref: refs/heads/leaked-branch\n')

    // Case 1: .git is a symlink to outside dir
    const symlinkDotGitRepo = fs.realpathSync(makeTempDir())
    try {
      fs.symlinkSync(outsideGitDir, path.join(symlinkDotGitRepo, '.git'))
    } catch {
      return
    }

    // Case 2: .git/HEAD is a symlink to outside file
    const symlinkHeadRepo = fs.realpathSync(makeTempDir())
    fs.mkdirSync(path.join(symlinkHeadRepo, '.git'), { recursive: true })
    fs.symlinkSync(outsideHead, path.join(symlinkHeadRepo, '.git', 'HEAD'))

    // Case 3: .git/HEAD exceeds 4 KB limit
    const hugeHeadRepo = fs.realpathSync(makeTempDir())
    fs.mkdirSync(path.join(hugeHeadRepo, '.git'), { recursive: true })
    fs.writeFileSync(path.join(hugeHeadRepo, '.git', 'HEAD'), `ref: refs/heads/${'a'.repeat(5000)}\n`)

    const watchSpy = vi.spyOn(fs, 'watch').mockReturnValue({
      on: vi.fn(),
      close: vi.fn()
    } as never)

    try {
      for (const dir of [symlinkDotGitRepo, symlinkHeadRepo, hugeHeadRepo]) {
        const { spawnFn } = createMockSpawn((_cmd, args) => {
          if (args[0] === 'rev-parse') return { exitCode: 0, stdout: `${dir}\n` }
          return { exitCode: 0 }
        })
        const service = new GitReadOnlyService({ spawnFn: spawnFn as never })
        const info = await service.probeRepo(dir)
        expect(info.branch).toBeNull()
        await new Promise((resolve) => setTimeout(resolve, 20))
        service.dispose()
      }
      expect(watchSpy).not.toHaveBeenCalled()
    } finally {
      watchSpy.mockRestore()
    }
  })

  it('escalates SIGTERM to SIGKILL after grace period on hung child and removes data listeners on close (R5-3-6)', async() => {
    vi.useFakeTimers()
    try {
      const { GitReadOnlyService } = await import('main_renderer/git/gitReadOnlyService')
      const dir = makeTempDir()
      const killSignals: Array<string | undefined> = []
      let lastChild!: EventEmitter & { stdout: EventEmitter; stderr: EventEmitter; kill: ReturnType<typeof vi.fn> }

      const spawnFn = vi.fn(() => {
        const child = new EventEmitter() as EventEmitter & {
          stdout: EventEmitter
          stderr: EventEmitter
          kill: ReturnType<typeof vi.fn>
        }
        child.stdout = new EventEmitter()
        child.stderr = new EventEmitter()
        child.kill = vi.fn((signal?: string) => {
          killSignals.push(signal)
          return true
        })
        lastChild = child
        return child
      })

      const service = new GitReadOnlyService({
        spawnFn: spawnFn as never,
        probeTimeoutMs: 20
      })

      const probePromise = service.probeRepo(dir)
      await vi.advanceTimersByTimeAsync(25)
      const res = await probePromise
      expect(res.isGitRepo).toBe(false)
      expect(killSignals).toEqual(['SIGTERM'])

      await vi.advanceTimersByTimeAsync(2000)
      expect(killSignals).toEqual(['SIGTERM', 'SIGKILL'])

      lastChild.emit('close', null, 'SIGKILL')
      expect(lastChild.stdout.listenerCount('data')).toBe(0)
      expect(lastChild.stderr.listenerCount('data')).toBe(0)
      service.dispose()
    } finally {
      vi.useRealTimers()
    }
  })
})
