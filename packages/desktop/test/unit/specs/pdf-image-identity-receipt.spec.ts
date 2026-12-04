import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { describe, expect, it, vi } from 'vitest'
import { identityKey } from '../../../src/main/documentState/collapseStateStore'
import {
  atomicWriteWithIdentityReceipt,
  inspectPhysicalFile
} from '../../../src/main/filesystem/atomicSaveReceipt'

// Layer 1 contract: file identity & tmpfileCreated commit receipt (C-01, C-02, F-01 ~ F-08).

describe('Layer 1: C-01 strict non-zero triplet identityKey (F-02)', () => {
  it('returns null when dev <= 0n, ino <= 0n, or birthtimeNs <= 0n', () => {
    expect(identityKey({ dev: 7n, ino: 42n, birthtimeNs: 0n })).toBeNull()
    expect(identityKey({ dev: 7n, ino: 0n, birthtimeNs: 1000n })).toBeNull()
    expect(identityKey({ dev: 0n, ino: 42n, birthtimeNs: 1000n })).toBeNull()
    expect(identityKey({ dev: 7n, ino: 42n, birthtimeNs: 1000n })).toBe('7:42:1000')
  })

  it.skipIf(process.platform !== 'win32')(
    'F-03: rejects NTFS 15s tunneling unlink+create where birthtimeNs matches but ino changes',
    async() => {
      const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'inkiva-ntfs-tunnel-'))
      const file = path.join(dir, 'doc.md')
      try {
        await fs.writeFile(file, '# Initial\n', 'utf8')
        const stat1 = await fs.stat(file, { bigint: true })
        const key1 = identityKey({ dev: stat1.dev, ino: stat1.ino, birthtimeNs: stat1.birthtimeNs })

        await fs.unlink(file)
        await fs.writeFile(file, '# Recreated\n', 'utf8')
        const stat2 = await fs.stat(file, { bigint: true })
        const key2 = identityKey({ dev: stat2.dev, ino: stat2.ino, birthtimeNs: stat2.birthtimeNs })

        expect(key1).not.toBeNull()
        expect(key2).not.toBeNull()
        expect(stat2.ino).not.toBe(stat1.ino)
        expect(key2).not.toBe(key1)
      } finally {
        await fs.rm(dir, { recursive: true, force: true })
      }
    }
  )
})

describe('Layer 1: C-02 four-point tmpfileCreated commit receipt (F-01, F-04 ~ F-08)', () => {
  it('F-01: real filesystem 5 consecutive atomic saves migrate key continuously', async() => {
    const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'inkiva-receipt-real-'))
    const file = path.join(dir, 'doc.md')
    try {
      await fs.writeFile(file, '# Round 0\n', 'utf8')
      const keys: string[] = []
      const initial = await inspectPhysicalFile(file)
      expect(initial?.key).toBeTruthy()
      keys.push(initial!.key!)

      for (let i = 1; i <= 5; i += 1) {
        const rekeys: Array<[string, string]> = []
        const result = await atomicWriteWithIdentityReceipt({
          pathname: file,
          content: `# Round ${i}\n`,
          encoding: 'utf8',
          onVerifiedRekey: (prev, next) => {
            rekeys.push([prev, next])
          }
        })
        expect(result.rekeyed).toBe(true)
        expect(result.diagnostics.rejectionReason).toBeNull()
        expect(result.diagnostics.rekeyCallbackDegraded).toBe(false)
        expect(result.diagnostics.captured?.key).toBe(rekeys[0][0])
        expect(result.diagnostics.after?.key).toBe(rekeys[0][1])
        expect(result.diagnostics.tmpReceipt?.tmpKey).toBe(rekeys[0][1])
        expect(rekeys).toHaveLength(1)
        expect(rekeys[0][0]).toBe(keys[keys.length - 1])
        expect(rekeys[0][1]).not.toBe(rekeys[0][0])
        keys.push(rekeys[0][1])
      }
      expect(new Set(keys).size).toBe(6)
    } finally {
      await fs.rm(dir, { recursive: true, force: true })
    }
  })

  it('F-06: blocks rekey in race 4a when external file swaps after rename before post-stat', async() => {
    const rekeySpy = vi.fn()
    let inspectCalls = 0
    const result = await atomicWriteWithIdentityReceipt({
      pathname: '/docs/a.md',
      content: 'hello',
      encoding: 'utf8',
      onVerifiedRekey: rekeySpy,
      deps: {
        inspect: async() => {
          inspectCalls += 1
          if (inspectCalls <= 2) {
            return { key: '1:10:100', realpath: '/docs/a.md', dev: 1n, ino: 10n, birthtimeNs: 100n, size: 5n }
          }
          // Post-write stat sees external swap to ino=99 while tmpReceipt was ino=20.
          return { key: '1:99:200', realpath: '/docs/a.md', dev: 1n, ino: 99n, birthtimeNs: 200n, size: 5n }
        },
        atomicWrite: async(_f, _d, opts) => {
          opts.tmpfileCreated?.('/docs/.a.md.tmp')
        },
        inspectTmpfileSync: () => ({ tmpDirReal: '/docs', tmpKey: '1:20:150' })
      }
    })
    expect(result.rekeyed).toBe(false)
    expect(result.diagnostics.rejectionReason).toBe('post_write_key_mismatch')
    expect(result.diagnostics.after?.key).toBe('1:99:200')
    expect(result.diagnostics.tmpReceipt?.tmpKey).toBe('1:20:150')
    expect(rekeySpy).not.toHaveBeenCalled()
  })

  it('F-04: rejects migration when postStat.size mismatches expected written bytes even if triplet collides', async() => {
    const rekeySpy = vi.fn()
    let inspectCalls = 0
    const result = await atomicWriteWithIdentityReceipt({
      pathname: '/docs/a.md',
      content: 'exact-payload',
      encoding: 'utf8',
      onVerifiedRekey: rekeySpy,
      deps: {
        inspect: async() => {
          inspectCalls += 1
          if (inspectCalls <= 2) {
            return { key: '1:10:100', realpath: '/docs/a.md', dev: 1n, ino: 10n, birthtimeNs: 100n, size: 4n }
          }
          return { key: '1:20:150', realpath: '/docs/a.md', dev: 1n, ino: 20n, birthtimeNs: 150n, size: 999n }
        },
        atomicWrite: async(_f, _d, opts) => {
          opts.tmpfileCreated?.('/docs/.a.md.tmp')
        },
        inspectTmpfileSync: () => ({ tmpDirReal: '/docs', tmpKey: '1:20:150' })
      }
    })
    expect(result.rekeyed).toBe(false)
    expect(result.diagnostics.rejectionReason).toBe('post_write_size_mismatch')
    expect(result.diagnostics.expectedBytes).toBe(String(Buffer.byteLength('exact-payload', 'utf8')))
    expect(result.diagnostics.after?.size).toBe('999')
    expect(rekeySpy).not.toHaveBeenCalled()
  })

  it('F-05: rejects migration on symlink swap (realpathAfter !== realpathBefore or tmpdir mismatch)', async() => {
    const rekeySpy = vi.fn()
    let inspectCalls = 0
    const r1 = await atomicWriteWithIdentityReceipt({
      pathname: '/links/doc.md',
      content: 'abc',
      encoding: 'utf8',
      onVerifiedRekey: rekeySpy,
      deps: {
        inspect: async() => {
          inspectCalls += 1
          if (inspectCalls <= 2) {
            return { key: '1:10:100', realpath: '/dirA/doc.md', dev: 1n, ino: 10n, birthtimeNs: 100n, size: 3n }
          }
          // Even if postStat matches tmpReceipt, realpath shifted to /dirB/doc.md!
          return { key: '1:20:150', realpath: '/dirB/doc.md', dev: 1n, ino: 20n, birthtimeNs: 150n, size: 3n }
        },
        atomicWrite: async(_f, _d, opts) => {
          opts.tmpfileCreated?.('/dirB/.doc.md.tmp')
        },
        inspectTmpfileSync: () => ({ tmpDirReal: '/dirB', tmpKey: '1:20:150' })
      }
    })
    expect(r1.rekeyed).toBe(false)
    expect(r1.diagnostics.rejectionReason).toBe('tmpfile_dir_mismatch')
    expect(rekeySpy).not.toHaveBeenCalled()
  })

  it('F-08: discards receipt without rekey when writeFileAtomic rejects with EPERM/EACCES after tmpfileCreated', async() => {
    const rekeySpy = vi.fn()
    await expect(
      atomicWriteWithIdentityReceipt({
        pathname: '/docs/a.md',
        content: 'hello',
        encoding: 'utf8',
        onVerifiedRekey: rekeySpy,
        deps: {
          inspect: async() => ({
            key: '1:10:100',
            realpath: '/docs/a.md',
            dev: 1n,
            ino: 10n,
            birthtimeNs: 100n,
            size: 5n
          }),
          atomicWrite: async(_f, _d, opts) => {
            opts.tmpfileCreated?.('/docs/.a.md.tmp')
            throw Object.assign(new Error('EPERM: operation not permitted, rename'), { code: 'EPERM' })
          },
          inspectTmpfileSync: () => ({ tmpDirReal: '/docs', tmpKey: '1:20:150' })
        }
      })
    ).rejects.toThrow(/EPERM/)
    expect(rekeySpy).not.toHaveBeenCalled()
  })

  it('degrades silently when onVerifiedRekey throws synchronously or rejects asynchronously after write', async() => {
    const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'inkiva-receipt-rekey-err-'))
    const file = path.join(dir, 'doc.md')
    try {
      await fs.writeFile(file, '# Initial\n', 'utf8')
      const syncErr = await atomicWriteWithIdentityReceipt({
        pathname: file,
        content: '# Sync throw\n',
        encoding: 'utf8',
        onVerifiedRekey: () => {
          throw new Error('app is undefined')
        }
      })
      expect(syncErr.rekeyed).toBe(true)
      expect(syncErr.diagnostics.rejectionReason).toBeNull()
      expect(syncErr.diagnostics.rekeyCallbackDegraded).toBe(true)
      expect(syncErr.diagnostics.rekeyCallbackError).toContain('app is undefined')
      expect(await fs.readFile(file, 'utf8')).toBe('# Sync throw\n')

      const asyncErr = await atomicWriteWithIdentityReceipt({
        pathname: file,
        content: '# Async reject\n',
        encoding: 'utf8',
        onVerifiedRekey: async() => {
          throw new Error('async store failure')
        }
      })
      expect(asyncErr.rekeyed).toBe(true)
      expect(asyncErr.diagnostics.rejectionReason).toBeNull()
      expect(asyncErr.diagnostics.rekeyCallbackDegraded).toBe(true)
      expect(asyncErr.diagnostics.rekeyCallbackError).toContain('async store failure')
      expect(await fs.readFile(file, 'utf8')).toBe('# Async reject\n')
    } finally {
      await fs.rm(dir, { recursive: true, force: true })
    }
  })

  it('PR-A-Q5: reports structured rejectionReason and four-point snapshots on pre-write and tmpfile/key rejections', async() => {
    let calls1 = 0
    const preMissing = await atomicWriteWithIdentityReceipt({
      pathname: '/docs/a.md',
      content: 'abc',
      deps: {
        inspect: async() => {
          calls1 += 1
          return calls1 === 1
            ? null
            : { key: '1:10:100', realpath: '/docs/a.md', dev: 1n, ino: 10n, birthtimeNs: 100n, size: 3n }
        },
        atomicWrite: async() => {}
      }
    })
    expect(preMissing.rekeyed).toBe(false)
    expect(preMissing.diagnostics.rejectionReason).toBe('pre_write_identity_missing')
    expect(preMissing.diagnostics.captured).toBeNull()

    let calls2 = 0
    const preChanged = await atomicWriteWithIdentityReceipt({
      pathname: '/docs/a.md',
      content: 'abc',
      deps: {
        inspect: async() => {
          calls2 += 1
          return calls2 === 1
            ? { key: '1:10:100', realpath: '/docs/a.md', dev: 1n, ino: 10n, birthtimeNs: 100n, size: 3n }
            : { key: '1:11:101', realpath: '/docs/a.md', dev: 1n, ino: 11n, birthtimeNs: 101n, size: 3n }
        },
        atomicWrite: async() => {}
      }
    })
    expect(preChanged.rekeyed).toBe(false)
    expect(preChanged.diagnostics.rejectionReason).toBe('pre_write_identity_changed')

    const tmpMissing = await atomicWriteWithIdentityReceipt({
      pathname: '/docs/a.md',
      content: 'abc',
      deps: {
        inspect: async() => ({
          key: '1:10:100',
          realpath: '/docs/a.md',
          dev: 1n,
          ino: 10n,
          birthtimeNs: 100n,
          size: 3n
        }),
        atomicWrite: async() => {}
      }
    })
    expect(tmpMissing.rekeyed).toBe(false)
    expect(tmpMissing.diagnostics.rejectionReason).toBe('tmpfile_receipt_missing')

    const keyUnchanged = await atomicWriteWithIdentityReceipt({
      pathname: '/docs/a.md',
      content: 'abc',
      deps: {
        inspect: async() => ({
          key: '1:10:100',
          realpath: '/docs/a.md',
          dev: 1n,
          ino: 10n,
          birthtimeNs: 100n,
          size: 3n
        }),
        atomicWrite: async(_f, _d, opts) => {
          opts.tmpfileCreated?.('/docs/.a.md.tmp')
        },
        inspectTmpfileSync: () => ({ tmpDirReal: '/docs', tmpKey: '1:10:100' })
      }
    })
    expect(keyUnchanged.rekeyed).toBe(false)
    expect(keyUnchanged.diagnostics.rejectionReason).toBe('post_write_key_unchanged')

    // Architect counterexample 1: post-write inspect returns null (e.g. transient lock or unlinked after rename)
    let calls3 = 0
    const postMissing = await atomicWriteWithIdentityReceipt({
      pathname: '/docs/a.md',
      content: 'abc',
      deps: {
        inspect: async() => {
          calls3 += 1
          return calls3 <= 2
            ? { key: '1:10:100', realpath: '/docs/a.md', dev: 1n, ino: 10n, birthtimeNs: 100n, size: 3n }
            : null
        },
        atomicWrite: async(_f, _d, opts) => {
          opts.tmpfileCreated?.('/docs/.a.md.tmp')
        },
        inspectTmpfileSync: () => ({ tmpDirReal: '/docs', tmpKey: '1:20:150' })
      }
    })
    expect(postMissing.rekeyed).toBe(false)
    expect(postMissing.previousKey).toBe('1:10:100')
    expect(postMissing.nextKey).toBeNull()
    expect(postMissing.diagnostics.rejectionReason).toBe('post_write_identity_missing')

    // Architect counterexample 2: post-write realpath changed even though key matches tmpKey
    let calls4 = 0
    const postRealpathChanged = await atomicWriteWithIdentityReceipt({
      pathname: '/links/doc.md',
      content: 'abc',
      deps: {
        inspect: async() => {
          calls4 += 1
          return calls4 <= 2
            ? { key: '1:10:100', realpath: '/dirA/doc.md', dev: 1n, ino: 10n, birthtimeNs: 100n, size: 3n }
            : { key: '1:20:150', realpath: '/dirB/doc.md', dev: 1n, ino: 20n, birthtimeNs: 150n, size: 3n }
        },
        atomicWrite: async(_f, _d, opts) => {
          opts.tmpfileCreated?.('/dirA/.doc.md.tmp')
        },
        inspectTmpfileSync: () => ({ tmpDirReal: '/dirA', tmpKey: '1:20:150' })
      }
    })
    expect(postRealpathChanged.rekeyed).toBe(false)
    expect(postRealpathChanged.diagnostics.rejectionReason).toBe('post_write_realpath_changed')

    // Architect counterexample 3: post_write_key_unchanged takes precedence over post_write_key_mismatch when after.key === captured.key && tmpKey !== captured.key
    let calls5 = 0
    const unchangedPrecedence = await atomicWriteWithIdentityReceipt({
      pathname: '/docs/a.md',
      content: 'abc',
      deps: {
        inspect: async() => {
          calls5 += 1
          return calls5 <= 2
            ? { key: '1:10:100', realpath: '/docs/a.md', dev: 1n, ino: 10n, birthtimeNs: 100n, size: 3n }
            : { key: '1:10:100', realpath: '/docs/a.md', dev: 1n, ino: 10n, birthtimeNs: 100n, size: 3n }
        },
        atomicWrite: async(_f, _d, opts) => {
          opts.tmpfileCreated?.('/docs/.a.md.tmp')
        },
        inspectTmpfileSync: () => ({ tmpDirReal: '/docs', tmpKey: '1:20:150' })
      }
    })
    expect(unchangedPrecedence.rekeyed).toBe(false)
    expect(unchangedPrecedence.diagnostics.rejectionReason).toBe('post_write_key_unchanged')
  })
})
