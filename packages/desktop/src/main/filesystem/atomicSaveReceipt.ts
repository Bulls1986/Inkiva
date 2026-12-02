import { realpathSync, statSync } from 'node:fs'
import fs from 'node:fs/promises'
import path from 'node:path'
import writeFileAtomic from 'write-file-atomic'

export interface PhysicalFileIdentity {
  key: string | null
  realpath: string | null
  dev: bigint
  ino: bigint
  birthtimeNs: bigint
  size: bigint
}

export interface TmpfileReceipt {
  tmpDirReal: string | null
  tmpKey: string | null
}

/**
 * Identity key for a file, or null when the identity cannot be confirmed.
 *
 * Requires strictly positive `dev`, `ino`, and `birthtimeNs` (C-01 / F-02).
 * Filesystems without birth time (drvfs/NFS) or without stable positive
 * inodes (FUSE without `use_ino`, virtual mounts) return null so no cross-save
 * or cross-session record is attached to a weaker fallback key.
 */
export const identityKey = (stat: {
  dev: bigint
  ino: bigint
  birthtimeNs: bigint
}): string | null => {
  if (stat.dev <= 0n || stat.ino <= 0n || stat.birthtimeNs <= 0n) return null
  return String(stat.dev) + ':' + String(stat.ino) + ':' + String(stat.birthtimeNs)
}

export const inspectPhysicalFile = async(pathname: string): Promise<PhysicalFileIdentity | null> => {
  try {
    const resolvedPath = await fs.realpath(pathname)
    const stat = await fs.stat(resolvedPath, { bigint: true })
    if (!stat.isFile()) return null
    return {
      key: identityKey({ dev: stat.dev, ino: stat.ino, birthtimeNs: stat.birthtimeNs }),
      realpath: resolvedPath,
      dev: stat.dev,
      ino: stat.ino,
      birthtimeNs: stat.birthtimeNs,
      size: stat.size
    }
  } catch {
    return null
  }
}

export const inspectPhysicalFileSync = (pathname: string): PhysicalFileIdentity | null => {
  try {
    const resolvedPath = realpathSync(pathname)
    const stat = statSync(resolvedPath, { bigint: true })
    if (!stat.isFile()) return null
    return {
      key: identityKey({ dev: stat.dev, ino: stat.ino, birthtimeNs: stat.birthtimeNs }),
      realpath: resolvedPath,
      dev: stat.dev,
      ino: stat.ino,
      birthtimeNs: stat.birthtimeNs,
      size: stat.size
    }
  } catch {
    return null
  }
}

const defaultInspectTmpfileSync = (tmpfile: string): TmpfileReceipt => {
  try {
    const tmpDirReal = realpathSync(path.dirname(tmpfile))
    const stat = statSync(tmpfile, { bigint: true })
    if (!stat.isFile()) return { tmpDirReal, tmpKey: null }
    return {
      tmpDirReal,
      tmpKey: identityKey({ dev: stat.dev, ino: stat.ino, birthtimeNs: stat.birthtimeNs })
    }
  } catch {
    return { tmpDirReal: null, tmpKey: null }
  }
}

export interface AtomicWriteReceiptDeps {
  inspect?: (pathname: string) => Promise<PhysicalFileIdentity | null>
  atomicWrite?: (
    filename: string,
    data: string | Buffer,
    options: { encoding?: BufferEncoding, tmpfileCreated?: (tmpfile: string) => void }
  ) => Promise<void>
  inspectTmpfileSync?: (tmpfile: string) => TmpfileReceipt
}

export interface AtomicWriteReceiptInput {
  pathname: string
  content: string | Buffer
  encoding?: BufferEncoding
  onVerifiedRekey?: (previousKey: string, nextKey: string) => Promise<void> | void
  deps?: AtomicWriteReceiptDeps
}

export interface AtomicWriteReceiptResult {
  rekeyed: boolean
  previousKey: string | null
  nextKey: string | null
}

/**
 * Perform an atomic write with a four-point `tmpfileCreated` physical identity
 * receipt check (C-02 / F-01..F-08):
 *   1. `captured === atWrite` (key and realpath unchanged before write);
 *   2. `tmpfileCreated` collects `tmpKey` inside `dirname(realpathBefore)` without rekeying early;
 *   3. `writeFileAtomic` resolves without error (EPERM/EACCES drops the receipt);
 *   4. Post-write `realpathAfter === realpathBefore`, `after.key === tmpKey`, and `after.size === expectedBytes`.
 */
export const atomicWriteWithIdentityReceipt = async(
  input: AtomicWriteReceiptInput
): Promise<AtomicWriteReceiptResult> => {
  const { pathname, content, encoding = 'utf-8', onVerifiedRekey, deps } = input
  const inspect = deps?.inspect ?? inspectPhysicalFile
  const inspectTmpfile = deps?.inspectTmpfileSync ?? defaultInspectTmpfileSync
  const atomicWrite = deps?.atomicWrite ?? ((
    filename: string,
    data: string | Buffer,
    options: { encoding?: BufferEncoding, tmpfileCreated?: (tmpfile: string) => void }
  ) => writeFileAtomic(filename, data, options))

  const expectedBytes = Buffer.isBuffer(content)
    ? BigInt(content.byteLength)
    : BigInt(Buffer.byteLength(content, encoding))

  const captured = await inspect(pathname)
  const atWrite = await inspect(pathname)

  let receipt: TmpfileReceipt | null = null
  await atomicWrite(pathname, content, {
    encoding,
    tmpfileCreated: (tmpfile: string) => {
      // Never rekey inside tmpfileCreated (F-08): rename may still fail with EPERM/EACCES.
      receipt = inspectTmpfile(tmpfile)
    }
  })

  if (
    !captured?.key ||
    !atWrite?.key ||
    !captured.realpath ||
    !atWrite.realpath ||
    captured.key !== atWrite.key ||
    captured.realpath !== atWrite.realpath
  ) {
    return { rekeyed: false, previousKey: captured?.key ?? null, nextKey: null }
  }

  const capturedReceipt = receipt as TmpfileReceipt | null
  if (
    !capturedReceipt?.tmpKey ||
    !capturedReceipt.tmpDirReal ||
    capturedReceipt.tmpDirReal !== path.dirname(atWrite.realpath)
  ) {
    return { rekeyed: false, previousKey: captured.key, nextKey: null }
  }

  const after = await inspect(pathname)
  if (
    !after?.key ||
    !after.realpath ||
    after.realpath !== atWrite.realpath ||
    after.key !== capturedReceipt.tmpKey ||
    after.key === captured.key ||
    after.size !== expectedBytes
  ) {
    return { rekeyed: false, previousKey: captured.key, nextKey: after?.key ?? null }
  }

  try {
    await onVerifiedRekey?.(captured.key, after.key)
  } catch {
    // Verified rekey bookkeeping must never turn an already written
    // document into a failed save; degrade silently.
  }
  return { rekeyed: true, previousKey: captured.key, nextKey: after.key }
}
