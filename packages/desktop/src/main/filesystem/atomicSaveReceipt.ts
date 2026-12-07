import { realpathSync, statSync } from 'node:fs'
import fs from 'node:fs/promises'
import path from 'node:path'
import { performance } from 'node:perf_hooks'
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

export type AtomicWriteReceiptRejectionReason =
  | 'pre_write_identity_missing'
  | 'pre_write_identity_changed'
  | 'tmpfile_receipt_missing'
  | 'tmpfile_dir_mismatch'
  | 'post_write_identity_missing'
  | 'post_write_realpath_changed'
  | 'post_write_key_unchanged'
  | 'post_write_key_mismatch'
  | 'post_write_size_mismatch'

export interface AtomicWriteIdentitySnapshot {
  key: string | null
  realpath: string | null
  dev: string
  ino: string
  birthtimeNs: string
  size: string
}

export interface AtomicWriteReceiptTimings {
  preInspectMs: number
  atomicWriteFsyncMs: number
  postInspectMs: number
  rekeyMs: number
  totalMs: number
}

export interface AtomicWriteReceiptDiagnostics {
  rejectionReason: AtomicWriteReceiptRejectionReason | null
  rekeyCallbackDegraded: boolean
  rekeyCallbackError: string | null
  expectedBytes: string
  captured: AtomicWriteIdentitySnapshot | null
  atWrite: AtomicWriteIdentitySnapshot | null
  tmpReceipt: TmpfileReceipt | null
  after: AtomicWriteIdentitySnapshot | null
  timings: AtomicWriteReceiptTimings
}

export interface AtomicWriteReceiptResult {
  rekeyed: boolean
  previousKey: string | null
  nextKey: string | null
  diagnostics: AtomicWriteReceiptDiagnostics
}

const toIdentitySnapshot = (
  identity: PhysicalFileIdentity | null
): AtomicWriteIdentitySnapshot | null => {
  if (!identity) return null
  return {
    key: identity.key,
    realpath: identity.realpath,
    dev: String(identity.dev),
    ino: String(identity.ino),
    birthtimeNs: String(identity.birthtimeNs),
    size: String(identity.size)
  }
}

const buildDiagnostics = (params: {
  rejectionReason: AtomicWriteReceiptRejectionReason | null
  rekeyCallbackDegraded?: boolean
  rekeyCallbackError?: string | null
  expectedBytes: bigint
  captured: PhysicalFileIdentity | null
  atWrite: PhysicalFileIdentity | null
  tmpReceipt: TmpfileReceipt | null
  after: PhysicalFileIdentity | null
  timings: AtomicWriteReceiptTimings
}): AtomicWriteReceiptDiagnostics => ({
  rejectionReason: params.rejectionReason,
  rekeyCallbackDegraded: params.rekeyCallbackDegraded ?? false,
  rekeyCallbackError: params.rekeyCallbackError ?? null,
  expectedBytes: String(params.expectedBytes),
  captured: toIdentitySnapshot(params.captured),
  atWrite: toIdentitySnapshot(params.atWrite),
  tmpReceipt: params.tmpReceipt,
  after: toIdentitySnapshot(params.after),
  timings: params.timings
})

export const roundDurationMs = (durationMs: number): number =>
  Math.max(0, Math.round(durationMs * 1000) / 1000)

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

  const totalStart = performance.now()
  const preInspectStart = totalStart
  const captured = await inspect(pathname)
  const atWrite = await inspect(pathname)
  const preInspectMs = roundDurationMs(performance.now() - preInspectStart)

  let receipt: TmpfileReceipt | null = null
  const atomicWriteStart = performance.now()
  await atomicWrite(pathname, content, {
    encoding,
    tmpfileCreated: (tmpfile: string) => {
      // Never rekey or throw inside tmpfileCreated (F-08): rename may still fail with EPERM/EACCES.
      try {
        receipt = inspectTmpfile(tmpfile)
      } catch {
        receipt = { tmpDirReal: null, tmpKey: null }
      }
    }
  })
  const atomicWriteFsyncMs = roundDurationMs(performance.now() - atomicWriteStart)

  if (
    !captured?.key ||
    !atWrite?.key ||
    !captured.realpath ||
    !atWrite.realpath ||
    captured.key !== atWrite.key ||
    captured.realpath !== atWrite.realpath
  ) {
    const rejectionReason: AtomicWriteReceiptRejectionReason =
      !captured?.key || !atWrite?.key || !captured.realpath || !atWrite.realpath
        ? 'pre_write_identity_missing'
        : 'pre_write_identity_changed'
    return {
      rekeyed: false,
      previousKey: captured?.key ?? null,
      nextKey: null,
      diagnostics: buildDiagnostics({
        rejectionReason,
        expectedBytes,
        captured,
        atWrite,
        tmpReceipt: receipt,
        after: null,
        timings: {
          preInspectMs,
          atomicWriteFsyncMs,
          postInspectMs: 0,
          rekeyMs: 0,
          totalMs: roundDurationMs(performance.now() - totalStart)
        }
      })
    }
  }

  const capturedReceipt = receipt as TmpfileReceipt | null
  if (
    !capturedReceipt?.tmpKey ||
    !capturedReceipt.tmpDirReal ||
    capturedReceipt.tmpDirReal !== path.dirname(atWrite.realpath)
  ) {
    const rejectionReason: AtomicWriteReceiptRejectionReason =
      !capturedReceipt?.tmpKey || !capturedReceipt.tmpDirReal
        ? 'tmpfile_receipt_missing'
        : 'tmpfile_dir_mismatch'
    return {
      rekeyed: false,
      previousKey: captured.key,
      nextKey: null,
      diagnostics: buildDiagnostics({
        rejectionReason,
        expectedBytes,
        captured,
        atWrite,
        tmpReceipt: capturedReceipt,
        after: null,
        timings: {
          preInspectMs,
          atomicWriteFsyncMs,
          postInspectMs: 0,
          rekeyMs: 0,
          totalMs: roundDurationMs(performance.now() - totalStart)
        }
      })
    }
  }

  const postInspectStart = performance.now()
  const after = await inspect(pathname)
  const postInspectMs = roundDurationMs(performance.now() - postInspectStart)
  if (
    !after?.key ||
    !after.realpath ||
    after.realpath !== atWrite.realpath ||
    after.key === captured.key ||
    after.key !== capturedReceipt.tmpKey ||
    after.size !== expectedBytes
  ) {
    let rejectionReason: AtomicWriteReceiptRejectionReason
    if (!after?.key || !after.realpath) {
      rejectionReason = 'post_write_identity_missing'
    } else if (after.realpath !== atWrite.realpath) {
      rejectionReason = 'post_write_realpath_changed'
    } else if (after.key === captured.key) {
      rejectionReason = 'post_write_key_unchanged'
    } else if (after.key !== capturedReceipt.tmpKey) {
      rejectionReason = 'post_write_key_mismatch'
    } else {
      rejectionReason = 'post_write_size_mismatch'
    }
    return {
      rekeyed: false,
      previousKey: captured.key,
      nextKey: after?.key ?? null,
      diagnostics: buildDiagnostics({
        rejectionReason,
        expectedBytes,
        captured,
        atWrite,
        tmpReceipt: capturedReceipt,
        after,
        timings: {
          preInspectMs,
          atomicWriteFsyncMs,
          postInspectMs,
          rekeyMs: 0,
          totalMs: roundDurationMs(performance.now() - totalStart)
        }
      })
    }
  }

  let rekeyCallbackDegraded = false
  let rekeyCallbackError: string | null = null
  const rekeyStart = performance.now()
  try {
    await onVerifiedRekey?.(captured.key, after.key)
  } catch (error) {
    // Verified rekey bookkeeping must never turn an already written
    // document into a failed save; degrade silently while recording diagnostics.
    rekeyCallbackDegraded = true
    rekeyCallbackError = error instanceof Error ? error.message : String(error)
  }
  const rekeyMs = roundDurationMs(performance.now() - rekeyStart)
  return {
    rekeyed: true,
    previousKey: captured.key,
    nextKey: after.key,
    diagnostics: buildDiagnostics({
      rejectionReason: null,
      rekeyCallbackDegraded,
      rekeyCallbackError,
      expectedBytes,
      captured,
      atWrite,
      tmpReceipt: capturedReceipt,
      after,
      timings: {
        preInspectMs,
        atomicWriteFsyncMs,
        postInspectMs,
        rekeyMs,
        totalMs: roundDurationMs(performance.now() - totalStart)
      }
    })
  }
}
