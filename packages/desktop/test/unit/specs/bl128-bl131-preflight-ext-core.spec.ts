import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { EventEmitter } from 'node:events'
import { PassThrough } from 'node:stream'
import type { ChildProcess } from 'node:child_process'
import { Context } from '@inkiva/kernel'
import { afterEach, describe, expect, it, vi } from 'vitest'
import {
  cleanClipboardHtmlToGfm,
  convertIpynbJsonToMarkdown,
  detectStructuredImportFormat,
  stripAnsiAndFixPdfPaste
} from '@shared/preflightExt/pasteAndImportConverter'
import {
  isExifStrippableExtension,
  stripAbsolutePathsFromMarkdown,
  stripImageMetadataBytes
} from '@shared/preflightExt/imageExifStripper'
import {
  INKIVA_RC_MAX_BYTES,
  validateInkivaRcPayload
} from '@shared/preflightExt/inkivaRcSchema'
import {
  createLocalHooksPlugin,
  LOCAL_HOOKS_SERVICE_NAME,
  type LocalHooksService
} from '@shared/plugins/localHooks'
import { type PREFLIGHT_EXT_CHANNELS } from '@shared/types/preflightExt'
import type { IpcInvokeChannels } from '@shared/types/ipc'
import { createAtomicUserDataSidecarStore } from '../../../src/main/documentState/sidecarMetadataStore'
import { documentEncryptionSessions } from '../../../src/main/encryption/encryptionSessionStore'
import { ExternalCliRunner, type SpawnImpl } from '../../../src/main/utils/externalCliRunner'
import {
  createSanitizedCleanCopy,
  stripImageExifInWorkspace
} from '../../../src/main/preflightExt/cleanCopyService'
import { loadProjectInkivaRc } from '../../../src/main/preflightExt/inkivaRcLoader'
import { createHookTrustStore, type TrustedHookDirRecord } from '../../../src/main/preflightExt/hookTrustStore'
import { LocalHookService } from '../../../src/main/preflightExt/localHookService'

function buildSyntheticJpegWithExif(): Uint8Array {
  const soi = Buffer.from([0xff, 0xd8])
  // APP0 JFIF segment
  const app0Payload = Buffer.from('JFIF\0\x01\x01\0\0\x01\0\x01\0\0', 'latin1')
  const app0Header = Buffer.from([0xff, 0xe0, 0x00, app0Payload.length + 2])
  // APP1 EXIF/GPS segment (must be stripped)
  const app1Payload = Buffer.from('Exif\0\0GPSLatitude=30.67N Camera=SonyA7M4', 'latin1')
  const app1Header = Buffer.from([0xff, 0xe1, 0x00, app1Payload.length + 2])
  // APP2 ICC/metadata segment (must be stripped)
  const app2Payload = Buffer.from('SECRET_APP2_METADATA', 'latin1')
  const app2Header = Buffer.from([0xff, 0xe2, 0x00, app2Payload.length + 2])
  // DQT + SOF0 + SOS + scan data + EOI (must all remain intact)
  const dqt = Buffer.from([0xff, 0xdb, 0x00, 0x05, 0x00, 0x10, 0x20])
  const sof0 = Buffer.from([0xff, 0xc0, 0x00, 0x05, 0x08, 0x00, 0x01])
  const sosAndScan = Buffer.from([0xff, 0xda, 0x00, 0x04, 0x01, 0x00, 0xaa, 0xbb, 0xff, 0x00, 0xcc, 0xff, 0xd9])
  return new Uint8Array(
    Buffer.concat([soi, app0Header, app0Payload, app1Header, app1Payload, app2Header, app2Payload, dqt, sof0, sosAndScan])
  )
}

function makePngChunk(type: string, data: Uint8Array): Buffer {
  const len = Buffer.alloc(4)
  len.writeUInt32BE(data.length, 0)
  const typeBuf = Buffer.from(type, 'ascii')
  const crc = Buffer.from([0x12, 0x34, 0x56, 0x78])
  return Buffer.concat([len, typeBuf, Buffer.from(data), crc])
}

function buildSyntheticPngWithExif(): Uint8Array {
  const sig = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])
  const ihdr = makePngChunk('IHDR', Buffer.from([0, 0, 0, 1, 0, 0, 0, 1, 8, 2, 0, 0, 0]))
  const exif = makePngChunk('eXIf', Buffer.from('MM\0*GPS_LAT_30_67', 'latin1'))
  const text = makePngChunk('tEXt', Buffer.from('Software\0SecretEditor', 'latin1'))
  const itxt = makePngChunk('iTXt', Buffer.from('XML:com.adobe.xmp\0\0\0\0\0<xmp/>', 'latin1'))
  const idat = makePngChunk('IDAT', Buffer.from([0x78, 0x9c, 0x63, 0x00, 0x01]))
  const iend = makePngChunk('IEND', Buffer.alloc(0))
  return new Uint8Array(Buffer.concat([sig, ihdr, exif, text, itxt, idat, iend]))
}

function createMockChildSpawn(options: {
  stdout?: string
  stderr?: string
  exitCode?: number
  delayMs?: number
  capture?: Array<{ command: string; args: readonly string[]; shell: unknown }>
}): SpawnImpl {
  return (command, args, spawnOpts) => {
    options.capture?.push({
      command,
      args,
      shell: spawnOpts.shell
    })

    const child = new EventEmitter() as ChildProcess & { killedSignal?: string }
    const stdin = new PassThrough()
    const stdout = new PassThrough()
    const stderr = new PassThrough()
    child.stdin = stdin
    child.stdout = stdout
    child.stderr = stderr
    child.kill = ((signal?: NodeJS.Signals | number) => {
      child.killedSignal = String(signal ?? 'SIGTERM')
      setTimeout(() => {
        stdout.end()
        stderr.end()
        child.emit('close', null, signal ?? 'SIGTERM')
      }, 5)
      return true
    }) as ChildProcess['kill']

    setTimeout(() => {
      if (child.killedSignal) return
      if (options.stdout) stdout.write(options.stdout)
      if (options.stderr) stderr.write(options.stderr)
      stdout.end()
      stderr.end()
      child.emit('close', options.exitCode ?? 0, null)
    }, options.delayMs ?? 5)

    return child
  }
}

describe('Wave 8F Preflight Ext Core (BL-128 / BL-129 / BL-130 / BL-131)', () => {
  const tempDirs: string[] = []

  afterEach(() => {
    vi.restoreAllMocks()
    documentEncryptionSessions.clearAll()
    for (const dir of tempDirs.splice(0)) {
      fs.rmSync(dir, { recursive: true, force: true })
    }
  })

  it('BL-128: cleans HTML to GFM, fixes PDF/ANSI paste, converts .ipynb, and probes import formats', () => {
    const html = `
      <div class="notion-block" style="color:red">
        <script>alert("xss")</script>
        <style>.foo{display:none}</style>
        <h1>Architecture Notes</h1>
        <p>Read <a href="https://inkiva.app/docs?utm_source=paste&fbclid=123&tab=core">the guide</a> and <strong>apply</strong> <em>cleanly</em>.</p>
        <pre><code class="language-ts">const x = 1;</code></pre>
        <table>
          <thead><tr><th>Key</th><th>Value</th></tr></thead>
          <tbody><tr><td>Mode</td><td>Offline</td></tr></tbody>
        </table>
      </div>
    `
    const gfm = cleanClipboardHtmlToGfm(html)
    expect(gfm.markdown).not.toContain('alert("xss")')
    expect(gfm.markdown).not.toContain('utm_source')
    expect(gfm.markdown).not.toContain('fbclid')
    expect(gfm.markdown).toContain('# Architecture Notes')
    expect(gfm.markdown).toContain('[the guide](https://inkiva.app/docs?tab=core)')
    expect(gfm.markdown).toContain('**apply**')
    expect(gfm.markdown).toContain('*cleanly*')
    expect(gfm.markdown).toContain('```ts\nconst x = 1;\n```')
    expect(gfm.markdown).toContain('| Key | Value |')
    expect(gfm.markdown).toContain('| Mode | Offline |')

    const dirtyPaste =
      '\u001b[32mPASS\u001b[0m build done\n\nThis sentence was copy-\npasted across a hard\nPDF column break.\n\n- Keep list item 1\n- Keep list item 2'
    const cleanedText = stripAnsiAndFixPdfPaste(dirtyPaste)
    expect(cleanedText.hadAnsi).toBe(true)
    expect(cleanedText.fixedLineBreaks).toBe(true)
    expect(cleanedText.markdown).not.toContain('\u001b[32m')
    expect(cleanedText.markdown).toContain('PASS build done')
    expect(cleanedText.markdown).toContain('copypasted across a hard PDF column break.')
    expect(cleanedText.markdown).toContain('- Keep list item 1\n- Keep list item 2')

    const ipynb = JSON.stringify({
      metadata: { language_info: { name: 'python' } },
      cells: [
        { cell_type: 'markdown', source: ['# Experiment 1\n', 'Summary line.'] },
        {
          cell_type: 'code',
          source: ['print("hello")'],
          outputs: [{ output_type: 'stream', name: 'stdout', text: ['\u001b[36mhello\u001b[0m\n'] }]
        }
      ]
    })
    const converted = convertIpynbJsonToMarkdown(ipynb)
    expect(converted.ok).toBe(true)
    expect(converted.language).toBe('python')
    expect(converted.cellCount).toBe(2)
    expect(converted.markdown).toContain('# Experiment 1')
    expect(converted.markdown).toContain('```python\nprint("hello")\n```')
    expect(converted.markdown).toContain('hello')
    expect(converted.markdown).not.toContain('\u001b[36m')

    expect(convertIpynbJsonToMarkdown('{bad json').errorCode).toBe('invalid-json')
    expect(convertIpynbJsonToMarkdown('{"cells":[]}', { maxBytes: 5 }).errorCode).toBe('size-limit')
    expect(detectStructuredImportFormat('/tmp/demo.ipynb')).toBe('ipynb')
    expect(detectStructuredImportFormat('/tmp/demo.docx')).toBe('docx')
    expect(detectStructuredImportFormat('/tmp/demo.epub')).toBe('epub')
    expect(detectStructuredImportFormat('/tmp/demo.txt')).toBe('unsupported')
  })

  it('BL-129: strips JPEG/PNG EXIF metadata safely, skips GIF/SVG, and creates clean sanitized workspace copies', async() => {
    const rawJpeg = buildSyntheticJpegWithExif()
    const jpegResult = stripImageMetadataBytes(rawJpeg, '.jpg')
    expect(jpegResult.ok).toBe(true)
    expect(jpegResult.skipped).toBe(false)
    expect(jpegResult.removedCount).toBeGreaterThanOrEqual(2)
    const strippedJpegText = Buffer.from(jpegResult.bytes).toString('latin1')
    expect(strippedJpegText).toContain('JFIF')
    expect(strippedJpegText).not.toContain('GPSLatitude')
    expect(strippedJpegText).not.toContain('SonyA7M4')
    expect(strippedJpegText).not.toContain('SECRET_APP2_METADATA')
    expect(jpegResult.bytes[0]).toBe(0xff)
    expect(jpegResult.bytes[1]).toBe(0xd8)
    expect(jpegResult.bytes[jpegResult.bytes.length - 2]).toBe(0xff)
    expect(jpegResult.bytes[jpegResult.bytes.length - 1]).toBe(0xd9)

    const rawPng = buildSyntheticPngWithExif()
    const pngResult = stripImageMetadataBytes(rawPng, 'image/png')
    expect(pngResult.ok).toBe(true)
    expect(pngResult.removedCount).toBe(3)
    const strippedPngText = Buffer.from(pngResult.bytes).toString('latin1')
    expect(strippedPngText).toContain('IHDR')
    expect(strippedPngText).toContain('IDAT')
    expect(strippedPngText).toContain('IEND')
    expect(strippedPngText).not.toContain('eXIf')
    expect(strippedPngText).not.toContain('SecretEditor')
    expect(strippedPngText).not.toContain('adobe.xmp')

    const gifCheck = isExifStrippableExtension('anim.gif')
    expect(gifCheck.strippable).toBe(false)
    expect(gifCheck.skipReason).toBe('animated-or-vector')
    const svgSkip = stripImageMetadataBytes(Buffer.from('<svg></svg>'), '.svg')
    expect(svgSkip.ok).toBe(true)
    expect(svgSkip.skipped).toBe(true)
    expect(svgSkip.skipReason).toBe('animated-or-vector')

    // Main-process workspace boundaries, symlink escape block, BL-075 & BL-058 blocks, and clean copy
    const workspace = fs.mkdtempSync(path.join(os.tmpdir(), 'inkiva-bl129-ws-'))
    const outsideDir = fs.mkdtempSync(path.join(os.tmpdir(), 'inkiva-bl129-out-'))
    tempDirs.push(workspace, outsideDir)

    const assetsDir = path.join(workspace, '.assets')
    fs.mkdirSync(assetsDir, { recursive: true })
    const imgPath = path.join(assetsDir, 'photo.jpg')
    fs.writeFileSync(imgPath, rawJpeg)

    const outsideImg = path.join(outsideDir, 'escape.jpg')
    fs.writeFileSync(outsideImg, rawJpeg)
    const symlinkImg = path.join(assetsDir, 'sym-escape.jpg')
    fs.symlinkSync(outsideImg, symlinkImg)

    const symlinkBlocked = await stripImageExifInWorkspace({
      workspaceRoot: workspace,
      targetPath: symlinkImg
    })
    expect(symlinkBlocked.ok).toBe(false)
    expect(symlinkBlocked.errorCode).toBe('OUTSIDE_WORKSPACE')

    const readOnlyBlocked = await stripImageExifInWorkspace({
      workspaceRoot: workspace,
      targetPath: imgPath,
      readOnly: true
    })
    expect(readOnlyBlocked.ok).toBe(false)
    expect(readOnlyBlocked.errorCode).toBe('READ_ONLY_BLOCKED')

    const docPath = path.join(workspace, 'secret.md')
    fs.writeFileSync(docPath, '# Draft')
    documentEncryptionSessions.markEncryptedPath(docPath)
    const encryptedBlocked = await stripImageExifInWorkspace({
      workspaceRoot: workspace,
      targetPath: imgPath,
      documentPath: docPath
    })
    expect(encryptedBlocked.ok).toBe(false)
    expect(encryptedBlocked.errorCode).toBe('ENCRYPTION_BLOCKED')
    documentEncryptionSessions.unmarkEncryptedPath(docPath)

    const strippedDisk = await stripImageExifInWorkspace({
      workspaceRoot: workspace,
      targetPath: imgPath
    })
    expect(strippedDisk.ok).toBe(true)
    const updatedDiskText = fs.readFileSync(imgPath).toString('latin1')
    expect(updatedDiskText).not.toContain('GPSLatitude')

    const mdRedacted = stripAbsolutePathsFromMarkdown(
      `![Shot](${workspace}/.assets/photo.jpg)\nSee /Users/alice/private/secret.txt and file:///home/bob/notes.md`,
      workspace
    )
    expect(mdRedacted.redactedCount).toBeGreaterThanOrEqual(3)
    expect(mdRedacted.markdown).toContain('(./.assets/photo.jpg)')
    expect(mdRedacted.markdown).not.toContain('/Users/alice')
    expect(mdRedacted.markdown).not.toContain('/home/bob')

    const cleanCopy = await createSanitizedCleanCopy({
      workspaceRoot: workspace,
      markdown: '# Report\nPath: /Users/alice/token.txt',
      outputPath: path.join(workspace, 'report.clean.md')
    })
    expect(cleanCopy.ok).toBe(true)
    const writtenClean = fs.readFileSync(path.join(workspace, 'report.clean.md'), 'utf8')
    expect(writtenClean).not.toContain('/Users/alice')

    // Symlink escape on non-existent subdir must block BEFORE creating any external directory
    const symDirLink = path.join(workspace, 'link')
    fs.symlinkSync(outsideDir, symDirLink)
    const blockedClean = await createSanitizedCleanCopy({
      workspaceRoot: workspace,
      markdown: '# Report',
      outputPath: path.join(symDirLink, 'new-sub', 'out.md')
    })
    expect(blockedClean.ok).toBe(false)
    expect(blockedClean.errorCode).toBe('OUTSIDE_WORKSPACE')
    expect(fs.existsSync(path.join(outsideDir, 'new-sub'))).toBe(false)
  })

  it('BL-130: safely loads .inkivarc.json within size/symlink limits and blocks hook/gate privilege escalation', async() => {
    const workspace = fs.mkdtempSync(path.join(os.tmpdir(), 'inkiva-bl130-ws-'))
    const outsideDir = fs.mkdtempSync(path.join(os.tmpdir(), 'inkiva-bl130-out-'))
    tempDirs.push(workspace, outsideDir)

    const missing = await loadProjectInkivaRc(workspace)
    expect(missing.ok).toBe(true)
    expect(missing.found).toBe(false)
    expect(missing.config).toBeNull()

    fs.writeFileSync(
      path.join(workspace, '.inkivarc.json'),
      JSON.stringify({
        version: 1,
        imageCompression: { quality: 82 },
        imageNaming: '{docName}-{seq}',
        glossary: { terms: [{ preferred: 'Inkiva', aliases: ['inkiva-app'] }] },
        exportPreset: 'academic-clean'
      })
    )
    const loaded = await loadProjectInkivaRc(workspace)
    expect(loaded.ok).toBe(true)
    expect(loaded.found).toBe(true)
    expect(loaded.config?.imageCompression?.quality).toBe(82)
    expect(loaded.config?.exportPreset).toBe('academic-clean')

    // Reject privilege escalation keys
    for (const forbidden of [
      { hooks: [{ id: 'x', command: 'echo' }] },
      { localHooks: { enabled: true } },
      { bypassPreflightGate: true },
      { offlineMode: false }
    ]) {
      const check = validateInkivaRcPayload(JSON.stringify(forbidden))
      expect(check.ok).toBe(false)
      expect(check.errorCode).toBe('forbidden-security-key')
    }

    // Reject oversized file (> 256 KB)
    fs.writeFileSync(path.join(workspace, '.inkivarc.json'), ' '.repeat(INKIVA_RC_MAX_BYTES + 32))
    const oversized = await loadProjectInkivaRc(workspace)
    expect(oversized.ok).toBe(false)
    expect(oversized.errorCode).toBe('size-limit')

    // Reject symlink pointing outside workspace
    fs.unlinkSync(path.join(workspace, '.inkivarc.json'))
    const outsideRc = path.join(outsideDir, 'evil.json')
    fs.writeFileSync(outsideRc, '{"version":1}')
    fs.symlinkSync(outsideRc, path.join(workspace, '.inkivarc.json'))
    const symEscape = await loadProjectInkivaRc(workspace)
    expect(symEscape.ok).toBe(false)
    expect(symEscape.errorCode).toBe('symlink-escape')
  })

  it('BL-131: enforces disabled-by-default kernel plugin, dir trust allowlist, shell:false, timeout & BL-075 block', async() => {
    const capture: Array<{ command: string; args: readonly string[]; shell: unknown }> = []
    const workspace = fs.mkdtempSync(path.join(os.tmpdir(), 'inkiva-bl131-ws-'))
    const stateDir = fs.mkdtempSync(path.join(os.tmpdir(), 'inkiva-bl131-state-'))
    tempDirs.push(workspace, stateDir)

    const sidecar = createAtomicUserDataSidecarStore<TrustedHookDirRecord>({
      filePath: path.join(stateDir, 'hook-trusted-dirs.json'),
      validateEntry: (v): v is TrustedHookDirRecord =>
        Boolean(v && typeof v === 'object' && typeof (v as { trustedAt?: unknown }).trustedAt === 'number'),
      cloneEntry: (v) => ({ ...v })
    })
    const trustStore = createHookTrustStore({ store: sidecar })
    const fastRunner = new ExternalCliRunner({
      spawnImpl: createMockChildSpawn({ stdout: 'hook ok\n', exitCode: 0, capture })
    })
    const service = new LocalHookService({
      trustStore,
      runner: fastRunner
    })

    // Plugin defaults to disabled and performs zero startup probing
    const ctx = new Context()
    const plugin = createLocalHooksPlugin()
    ctx.plugin(plugin)
    const kernelService = ctx.get(LOCAL_HOOKS_SERVICE_NAME) as LocalHooksService
    expect(kernelService.isEnabled()).toBe(false)
    expect(capture).toHaveLength(0)

    const disabledRun = await kernelService.runHook({
      hookId: 'after-export',
      trigger: 'onAfterExport',
      executable: '/usr/bin/env',
      args: ['node', '-v']
    })
    expect(disabledRun.ok).toBe(false)
    expect(disabledRun.errorCode).toBe('HOOKS_DISABLED')

    // Untrusted workspace must be blocked even in main service
    const untrustedRun = await service.runHook({
      workspaceRoot: workspace,
      hookId: 'after-export',
      trigger: 'onAfterExport',
      executable: '/usr/bin/true',
      args: []
    })
    expect(untrustedRun.ok).toBe(false)
    expect(untrustedRun.errorCode).toBe('UNTRUSTED_WORKSPACE')
    expect(capture).toHaveLength(0)

    // Trust canonical realpath directory then execute with shell:false
    await trustStore.trustWorkspace(workspace)
    const trustedRun = await service.runHook({
      workspaceRoot: workspace,
      hookId: 'after-export',
      trigger: 'onAfterExport',
      executable: '/usr/bin/printf',
      args: ['ok']
    })
    expect(trustedRun.ok).toBe(true)
    expect(trustedRun.stdout.trim()).toBe('hook ok')
    expect(capture).toHaveLength(1)
    expect(capture[0].shell).toBe(false)

    // BL-075 encrypted document blocks hook execution
    const encDoc = path.join(workspace, 'locked.md')
    fs.writeFileSync(encDoc, '# Secret')
    documentEncryptionSessions.markEncryptedPath(encDoc)
    const encBlocked = await service.runHook({
      workspaceRoot: workspace,
      documentPath: encDoc,
      hookId: 'after-export',
      trigger: 'manual',
      executable: '/usr/bin/true',
      args: []
    })
    expect(encBlocked.ok).toBe(false)
    expect(encBlocked.errorCode).toBe('ENCRYPTION_BLOCKED')

    // Timeout force-kills hanging hook
    const slowRunner = new ExternalCliRunner({
      spawnImpl: createMockChildSpawn({ delayMs: 250, stdout: 'late' })
    })
    const timeoutService = new LocalHookService({ trustStore, runner: slowRunner })
    const timedOut = await timeoutService.runHook({
      workspaceRoot: workspace,
      hookId: 'slow',
      trigger: 'manual',
      executable: '/usr/bin/sleep',
      args: ['5'],
      timeoutMs: 25
    })
    expect(timedOut.ok).toBe(false)
    expect(timedOut.errorCode).toBe('TIMEOUT')

    ctx.dispose()

    // Type-level IPC contract verification
    type RunHookArgs = IpcInvokeChannels[typeof PREFLIGHT_EXT_CHANNELS.runLocalHook]['args']
    const typedArg: RunHookArgs = [{ hookId: 'h1', trigger: 'manual', executable: 'echo', args: ['hi'] }]
    expect(typedArg[0].hookId).toBe('h1')
  })

  it('reads only a bounded prefix via fs.open instead of whole-file readFile when checking encryption (R5-6-5)', async() => {
    const fsPromises = await import('node:fs/promises')
    const workspace = fs.mkdtempSync(path.join(os.tmpdir(), 'inkiva-r565-ws-'))
    const stateDir = fs.mkdtempSync(path.join(os.tmpdir(), 'inkiva-r565-state-'))
    tempDirs.push(workspace, stateDir)
    const docPath = path.join(workspace, 'plain.md')
    fs.writeFileSync(docPath, '# Plain document\n\nBody text.\n', 'utf8')
    const realDocPath = fs.realpathSync(docPath)

    const readFileSpy = vi.spyOn(fsPromises.default, 'readFile')
    try {
      const copyRes = await createSanitizedCleanCopy({
        workspaceRoot: workspace,
        documentPath: docPath,
        markdown: '# Plain\n',
        outputPath: path.join(workspace, 'clean.md')
      })
      expect(copyRes.ok).toBe(true)
      const callsOnDoc = readFileSpy.mock.calls.filter(([p]) => {
        const s = String(p)
        return s === docPath || s === realDocPath
      })
      expect(callsOnDoc).toHaveLength(0)

      readFileSpy.mockClear()
      const sidecar = createAtomicUserDataSidecarStore<TrustedHookDirRecord>({
        filePath: path.join(stateDir, 'hook-trusted-dirs.json'),
        validateEntry: (v): v is TrustedHookDirRecord =>
          Boolean(v && typeof v === 'object' && typeof (v as { trustedAt?: unknown }).trustedAt === 'number'),
        cloneEntry: (v) => ({ ...v })
      })
      const trustStore = createHookTrustStore({ store: sidecar })
      await trustStore.trustWorkspace(workspace)
      const runner = new ExternalCliRunner({
        spawnImpl: createMockChildSpawn({ stdout: 'ok', exitCode: 0 })
      })
      const service = new LocalHookService({ trustStore, runner })
      const hookRes = await service.runHook({
        workspaceRoot: workspace,
        documentPath: docPath,
        hookId: 'check-head',
        trigger: 'manual',
        executable: '/usr/bin/true',
        args: []
      })
      expect(hookRes.ok).toBe(true)
      const hookCallsOnDoc = readFileSpy.mock.calls.filter(([p]) => {
        const s = String(p)
        return s === docPath || s === realDocPath
      })
      expect(hookCallsOnDoc).toHaveLength(0)
    } finally {
      readFileSpy.mockRestore()
    }
  })
})
