import crypto from 'node:crypto'
import { chmod, lstat, mkdir, open, readFile, rename, unlink } from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import {
  AI_BRIDGE_PROTOCOL_VERSION,
  type BridgeLockFile
} from '@inkiva/inkivaya/headless'

export const BRIDGE_LOCK_FILENAME = 'bridge.lock.json'
export const UNIX_SOCKET_MAX_PATH_BYTES = 100

export interface ResolvedBridgeEndpoint {
  readonly transport: 'unix' | 'named-pipe'
  readonly endpoint: string
  readonly socketDir: string | null
  readonly usedFallbackDir: boolean
}

export interface AcquireBridgeLockInput {
  readonly endpoint: string
  readonly transport: 'unix' | 'named-pipe'
  readonly workspaces: readonly string[]
  readonly pid?: number
  readonly token?: string
}

export function generateSessionToken(): string {
  return crypto.randomBytes(32).toString('hex')
}

export function resolveBridgeEndpoint(
  userDataPath: string,
  pid = process.pid,
  platform: NodeJS.Platform = process.platform,
  uid = typeof process.getuid === 'function' ? process.getuid() : 0,
  tmpDir = os.tmpdir()
): ResolvedBridgeEndpoint {
  if (platform === 'win32') {
    const userIdentity = `${os.userInfo().username}:${process.env.USERDOMAIN ?? ''}`
    const hash = crypto.createHash('sha256').update(userIdentity).digest('hex').slice(0, 12)
    return {
      transport: 'named-pipe',
      endpoint: `\\\\.\\pipe\\inkiva-bridge-${hash}-${pid}`,
      socketDir: null,
      usedFallbackDir: false
    }
  }

  const primaryDir = userDataPath
  const primarySock = path.join(primaryDir, `bridge-${pid}.sock`)
  if (Buffer.byteLength(primarySock, 'utf8') <= UNIX_SOCKET_MAX_PATH_BYTES) {
    return {
      transport: 'unix',
      endpoint: primarySock,
      socketDir: primaryDir,
      usedFallbackDir: false
    }
  }

  const fallbackDir = path.join(tmpDir, `inkiva-${uid}`)
  const fallbackSock = path.join(fallbackDir, `bridge-${pid}.sock`)
  return {
    transport: 'unix',
    endpoint: fallbackSock,
    socketDir: fallbackDir,
    usedFallbackDir: true
  }
}

export async function ensureSecureDir0700(
  dirPath: string,
  platform: NodeJS.Platform = process.platform,
  expectedUid = typeof process.getuid === 'function' ? process.getuid() : undefined
): Promise<void> {
  await mkdir(dirPath, { recursive: true, mode: 0o700 })
  const info = await lstat(dirPath)
  if (info.isSymbolicLink()) {
    throw new Error(`Refusing to use symlink directory: ${dirPath}`)
  }
  if (!info.isDirectory()) {
    throw new Error(`Expected directory at: ${dirPath}`)
  }
  if (platform !== 'win32') {
    if (expectedUid !== undefined && info.uid !== expectedUid) {
      throw new Error(`Directory owner mismatch at ${dirPath}: uid=${info.uid}, expected=${expectedUid}`)
    }
    await chmod(dirPath, 0o700)
    const verified = await lstat(dirPath)
    if ((verified.mode & 0o077) !== 0) {
      throw new Error(`Directory permissions are too permissive at ${dirPath}: ${(verified.mode & 0o777).toString(8)}`)
    }
  }
}

export async function assertNotSymlinkIfExists(targetPath: string): Promise<boolean> {
  try {
    const info = await lstat(targetPath)
    if (info.isSymbolicLink()) {
      throw new Error(`Refusing symlink target: ${targetPath}`)
    }
    return true
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code === 'ENOENT') {
      return false
    }
    throw err
  }
}

export async function atomicWriteFileWithMode(
  targetPath: string,
  content: string,
  mode: number
): Promise<void> {
  const fileMode = mode & 0o777
  await assertNotSymlinkIfExists(targetPath)
  const dir = path.dirname(targetPath)
  const tmpPath = path.join(
    dir,
    `.${path.basename(targetPath)}.tmp-${process.pid}-${crypto.randomBytes(4).toString('hex')}`
  )
  let handle: Awaited<ReturnType<typeof open>> | null = null
  try {
    handle = await open(tmpPath, 'wx', fileMode)
    await handle.writeFile(content, 'utf8')
    await handle.sync()
    await handle.close()
    handle = null
    if (process.platform !== 'win32') {
      await chmod(tmpPath, fileMode)
    }
    await rename(tmpPath, targetPath)
    if (process.platform !== 'win32') {
      await chmod(targetPath, fileMode)
    }
  } catch (err) {
    if (handle) {
      try {
        await handle.close()
      } catch {
        // ignore close failure
      }
    }
    try {
      await unlink(tmpPath)
    } catch {
      // ignore temp cleanup failure
    }
    throw err
  }
}

export async function atomicWriteFile0600(targetPath: string, content: string): Promise<void> {
  return atomicWriteFileWithMode(targetPath, content, 0o600)
}

export function isProcessAlive(pid: number): boolean {
  if (!Number.isInteger(pid) || pid <= 0) return false
  try {
    process.kill(pid, 0)
    return true
  } catch (err) {
    return (err as NodeJS.ErrnoException).code === 'EPERM'
  }
}

async function unlinkIfNotSymlink(filePath: string): Promise<void> {
  try {
    const info = await lstat(filePath)
    if (info.isSymbolicLink() || info.isDirectory()) return
    await unlink(filePath)
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code !== 'ENOENT') {
      throw err
    }
  }
}

export async function assertBridgeLockCanAcquire(
  userDataPath: string,
  pid = process.pid
): Promise<void> {
  const lockPath = path.join(userDataPath, BRIDGE_LOCK_FILENAME)
  const exists = await assertNotSymlinkIfExists(lockPath)
  if (!exists) return
  let existing: Partial<BridgeLockFile> | null
  try {
    existing = JSON.parse(await readFile(lockPath, 'utf8')) as Partial<BridgeLockFile>
  } catch {
    existing = null
  }
  if (existing && typeof existing.pid === 'number' && existing.pid !== pid && isProcessAlive(existing.pid)) {
    throw new Error(`Bridge lock is held by live process pid=${existing.pid}`)
  }
}

export async function acquireBridgeLock(
  userDataPath: string,
  input: AcquireBridgeLockInput
): Promise<BridgeLockFile> {
  await ensureSecureDir0700(userDataPath)
  const lockPath = path.join(userDataPath, BRIDGE_LOCK_FILENAME)
  const pid = input.pid ?? process.pid

  const exists = await assertNotSymlinkIfExists(lockPath)
  if (exists) {
    let existing: Partial<BridgeLockFile> | null
    try {
      existing = JSON.parse(await readFile(lockPath, 'utf8')) as Partial<BridgeLockFile>
    } catch {
      existing = null
    }
    if (existing && typeof existing.pid === 'number' && existing.pid !== pid && isProcessAlive(existing.pid)) {
      throw new Error(`Bridge lock is held by live process pid=${existing.pid}`)
    }
    // Dead/zombie or corrupt lock: clean up stale socket and lock file
    if (existing?.transport === 'unix' && typeof existing.endpoint === 'string' && existing.endpoint.endsWith('.sock')) {
      await unlinkIfNotSymlink(existing.endpoint)
    }
    await unlinkIfNotSymlink(lockPath)
  }

  const lock: BridgeLockFile = {
    protocolVersion: AI_BRIDGE_PROTOCOL_VERSION,
    pid,
    startedAt: new Date().toISOString(),
    transport: input.transport,
    endpoint: input.endpoint,
    token: input.token ?? generateSessionToken(),
    workspaces: [...input.workspaces]
  }
  await atomicWriteFile0600(lockPath, JSON.stringify(lock, null, 2) + '\n')
  return lock
}

export async function releaseBridgeLock(
  userDataPath: string,
  expectedPid: number,
  expectedToken: string
): Promise<boolean> {
  const lockPath = path.join(userDataPath, BRIDGE_LOCK_FILENAME)
  const exists = await assertNotSymlinkIfExists(lockPath)
  if (!exists) return false
  try {
    const existing = JSON.parse(await readFile(lockPath, 'utf8')) as Partial<BridgeLockFile>
    if (existing.pid !== expectedPid || existing.token !== expectedToken) {
      return false
    }
    await unlink(lockPath)
    return true
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code === 'ENOENT') return false
    throw err
  }
}
