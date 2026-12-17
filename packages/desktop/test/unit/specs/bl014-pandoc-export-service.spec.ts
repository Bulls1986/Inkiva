import { afterEach, describe, expect, it } from 'vitest'
import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import {
  exportMarkdownViaPandoc,
  isPandocExportInFlight,
  resolvePandocCommand,
  PANDOC_STDERR_LIMIT_BYTES
} from '../../../src/main/export/pandocExportService'
import {
  deriveExportFileName,
  derivePortableZipFileName,
  ensureExportExtension,
  isPandocExportFormat,
  PANDOC_EXPORT_EXTENSIONS
} from '../../../src/main/utils/exportTarget'

const createdDirs: string[] = []
const savedEnv: Record<string, string | undefined> = {}

const makeTmpDir = async(prefix: string): Promise<string> => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), prefix))
  createdDirs.push(dir)
  return dir
}

const setFakeEnv = async(dir: string): Promise<{ argsOut: string; stdinOut: string }> => {
  const argsOut = path.join(dir, 'fake-args.txt')
  const stdinOut = path.join(dir, 'fake-stdin.txt')
  for (const [key, value] of Object.entries({ FAKE_ARGS_OUT: argsOut, FAKE_STDIN_OUT: stdinOut })) {
    if (!(key in savedEnv)) savedEnv[key] = process.env[key]
    process.env[key] = value
  }
  return { argsOut, stdinOut }
}

const writeFakePandoc = async(dir: string, script: string): Promise<string> => {
  const command = path.join(dir, 'fake-pandoc.sh')
  await fs.writeFile(command, `#!/bin/sh\n${script}\n`, 'utf8')
  await fs.chmod(command, 0o755)
  return command
}

const readArgLines = async(file: string): Promise<string[]> => {
  const raw = await fs.readFile(file, 'utf8')
  return raw.split('\n').filter((line) => line.length > 0)
}

const SUCCESS_SCRIPT = `
OUT=""
PREV=""
for A in "$@"; do
  if [ "$PREV" = "-o" ]; then OUT="$A"; fi
  PREV="$A"
done
printf '%s\\n' "$@" > "$FAKE_ARGS_OUT"
cat > "$FAKE_STDIN_OUT"
printf 'fake-docx-content' > "$OUT"
exit 0
`

afterEach(async() => {
  for (const [key, value] of Object.entries(savedEnv)) {
    if (value === undefined) {
      delete process.env[key]
    } else {
      process.env[key] = value
    }
  }
  for (const key of Object.keys(savedEnv)) delete savedEnv[key]
  await Promise.all(
    createdDirs.splice(0).map((dir) => fs.rm(dir, { recursive: true, force: true }))
  )
})

describe('BL-014a: pandocExportService', () => {
  it('exports DOCX via stdin with safe array args and atomically lands the artifact', async() => {
    const dir = await makeTmpDir('inkiva-bl014-ok-')
    const { argsOut, stdinOut } = await setFakeEnv(dir)
    const command = await writeFakePandoc(dir, SUCCESS_SCRIPT)
    const targetPath = path.join(dir, '报告 final.docx')
    await fs.writeFile(targetPath, 'OLD CONTENT', 'utf8')

    const result = await exportMarkdownViaPandoc({
      format: 'docx',
      targetPath,
      markdown: '# 标题\n\n未保存的草稿内容\n',
      docDir: dir,
      pandocCommand: command
    })

    expect(result.ok).toBe(true)
    expect(result.errorCode).toBeUndefined()
    expect(result.filePath).toBe(targetPath)
    expect(result.sizeBytes).toBe('fake-docx-content'.length)

    const args = await readArgLines(argsOut)
    expect(args).toContain('-f')
    const formatIndex = args.indexOf('-f')
    expect(args[formatIndex + 1]).toBe('gfm+tex_math_dollars+yaml_metadata_block')
    const targetFlagIndex = args.indexOf('-t')
    expect(args[targetFlagIndex + 1]).toBe('docx')
    const outIndex = args.indexOf('-o')
    expect(outIndex).toBeGreaterThan(-1)
    const tmpOutput = args[outIndex + 1]!
    expect(path.dirname(tmpOutput)).toBe(dir)
    expect(tmpOutput).not.toBe(targetPath)
    const resourcePathArg = args.find((arg) => arg.startsWith('--resource-path='))
    expect(resourcePathArg).toBeDefined()
    expect(resourcePathArg!.slice('--resource-path='.length)).toContain(dir)

    // stdin received the latest (unsaved) markdown
    expect(await fs.readFile(stdinOut, 'utf8')).toBe('# 标题\n\n未保存的草稿内容\n')
    // Atomic replacement: old content is gone, no temp leftovers
    expect(await fs.readFile(targetPath, 'utf8')).toBe('fake-docx-content')
    const leftovers = (await fs.readdir(dir)).filter((name) => name.includes('.tmp'))
    expect(leftovers).toEqual([])
  })

  it('passes -t odt for ODT exports', async() => {
    const dir = await makeTmpDir('inkiva-bl014-odt-')
    const { argsOut } = await setFakeEnv(dir)
    const command = await writeFakePandoc(dir, SUCCESS_SCRIPT)
    const result = await exportMarkdownViaPandoc({
      format: 'odt',
      targetPath: path.join(dir, 'out.odt'),
      markdown: '# Hi\n',
      pandocCommand: command
    })
    expect(result.ok).toBe(true)
    const args = await readArgLines(argsOut)
    expect(args[args.indexOf('-t') + 1]).toBe('odt')
  })

  it('falls back to cwd in --resource-path for unnamed documents', async() => {
    const dir = await makeTmpDir('inkiva-bl014-nodir-')
    const { argsOut } = await setFakeEnv(dir)
    const command = await writeFakePandoc(dir, SUCCESS_SCRIPT)
    const result = await exportMarkdownViaPandoc({
      format: 'docx',
      targetPath: path.join(dir, 'out.docx'),
      markdown: '# Hi\n',
      pandocCommand: command
    })
    expect(result.ok).toBe(true)
    const args = await readArgLines(argsOut)
    const resourcePathArg = args.find((arg) => arg.startsWith('--resource-path='))!
    expect(resourcePathArg).toContain(process.cwd())
  })

  it('returns nonzero-exit, preserves the original target and cleans temp files on failure', async() => {
    const dir = await makeTmpDir('inkiva-bl014-fail-')
    await setFakeEnv(dir)
    const command = await writeFakePandoc(
      dir,
      'echo "ERR: broken image reference" 1>&2\nexit 3\n'
    )
    const targetPath = path.join(dir, 'keepme.docx')
    await fs.writeFile(targetPath, 'ORIGINAL', 'utf8')

    const result = await exportMarkdownViaPandoc({
      format: 'docx',
      targetPath,
      markdown: '# Hi\n',
      pandocCommand: command
    })

    expect(result.ok).toBe(false)
    expect(result.errorCode).toBe('nonzero-exit')
    expect(result.exitCode).toBe(3)
    expect(result.stderr).toContain('broken image reference')
    // No corrupt 0-byte overwrite and no temp leftovers
    expect(await fs.readFile(targetPath, 'utf8')).toBe('ORIGINAL')
    const leftovers = (await fs.readdir(dir)).filter((name) => name.includes('.tmp'))
    expect(leftovers).toEqual([])
  })

  it('cleans the temp artifact when pandoc writes partial output before a non-zero exit', async() => {
    const dir = await makeTmpDir('inkiva-bl014-partialfail-')
    await setFakeEnv(dir)
    const command = await writeFakePandoc(
      dir,
      [
        'OUT=""',
        'PREV=""',
        'for A in "$@"; do',
        '  if [ "$PREV" = "-o" ]; then OUT="$A"; fi',
        '  PREV="$A"',
        'done',
        'printf \'partial-docx-bytes\' > "$OUT"',
        'echo "ERR: failed mid-write" 1>&2',
        'exit 7'
      ].join('\n')
    )
    const targetPath = path.join(dir, 'keepme.docx')
    await fs.writeFile(targetPath, 'ORIGINAL', 'utf8')

    const result = await exportMarkdownViaPandoc({
      format: 'docx',
      targetPath,
      markdown: '# Hi\n',
      pandocCommand: command
    })

    expect(result.ok).toBe(false)
    expect(result.errorCode).toBe('nonzero-exit')
    expect(result.exitCode).toBe(7)
    expect(result.stderr).toContain('failed mid-write')
    // The original target is untouched and no partial temp artifact is left behind
    expect(await fs.readFile(targetPath, 'utf8')).toBe('ORIGINAL')
    const leftovers = (await fs.readdir(dir)).filter((name) => name.includes('.tmp'))
    expect(leftovers).toEqual([])
  })

  it('aborts with the timeout error code and kills the process when pandoc hangs', async() => {
    const dir = await makeTmpDir('inkiva-bl014-timeout-')
    await setFakeEnv(dir)
    const command = await writeFakePandoc(dir, 'exec sleep 30\n')
    const targetPath = path.join(dir, 'out.docx')

    const started = Date.now()
    const result = await exportMarkdownViaPandoc({
      format: 'docx',
      targetPath,
      markdown: '# Hi\n',
      timeoutMs: 300,
      pandocCommand: command
    })
    const elapsed = Date.now() - started

    expect(result.ok).toBe(false)
    expect(result.errorCode).toBe('timeout')
    expect(elapsed).toBeLessThan(10_000)
    expect(await fs.stat(targetPath).catch(() => null)).toBe(null)
    const leftovers = (await fs.readdir(dir)).filter((name) => name.includes('.tmp'))
    expect(leftovers).toEqual([])
    expect(isPandocExportInFlight(targetPath)).toBe(false)
  })

  it('truncates oversized stderr at 16KB and flags truncation', async() => {
    const dir = await makeTmpDir('inkiva-bl014-stderr-')
    const { argsOut } = await setFakeEnv(dir)
    const command = await writeFakePandoc(
      dir,
      'yes AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA | head -n 2500 1>&2\n' + SUCCESS_SCRIPT.replace(/^\n/, '')
    )
    const result = await exportMarkdownViaPandoc({
      format: 'docx',
      targetPath: path.join(dir, 'out.docx'),
      markdown: '# Hi\n',
      pandocCommand: command
    })
    expect(result.ok).toBe(true)
    expect(result.stderrTruncated).toBe(true)
    expect(Buffer.byteLength(result.stderr ?? '', 'utf8')).toBeLessThanOrEqual(
      PANDOC_STDERR_LIMIT_BYTES
    )
    // argsOut still written by the success tail of the script
    expect(await readArgLines(argsOut)).toContain('-o')
  })

  it('reports pandoc-missing when the command cannot be spawned', async() => {
    const dir = await makeTmpDir('inkiva-bl014-missing-')
    await setFakeEnv(dir)
    const result = await exportMarkdownViaPandoc({
      format: 'docx',
      targetPath: path.join(dir, 'out.docx'),
      markdown: '# Hi\n',
      pandocCommand: path.join(dir, 'definitely-not-a-pandoc-binary')
    })
    expect(result.ok).toBe(false)
    expect(result.errorCode).toBe('pandoc-missing')
  })

  it('reports io-error when pandoc exits 0 without producing an artifact', async() => {
    const dir = await makeTmpDir('inkiva-bl014-empty-')
    await setFakeEnv(dir)
    const command = await writeFakePandoc(dir, 'exit 0\n')
    const result = await exportMarkdownViaPandoc({
      format: 'docx',
      targetPath: path.join(dir, 'out.docx'),
      markdown: '# Hi\n',
      pandocCommand: command
    })
    expect(result.ok).toBe(false)
    expect(result.errorCode).toBe('io-error')
    expect(result.stderr).toBeUndefined()
  })

  it('blocks concurrent exports to the same target with busy and releases the guard after', async() => {
    const dir = await makeTmpDir('inkiva-bl014-busy-')
    await setFakeEnv(dir)
    const command = await writeFakePandoc(dir, 'sleep 1\n' + SUCCESS_SCRIPT.replace(/^\n/, ''))
    const targetPath = path.join(dir, 'out.docx')

    const first = exportMarkdownViaPandoc({
      format: 'docx',
      targetPath,
      markdown: '# First\n',
      pandocCommand: command
    })
    await new Promise((resolve) => setTimeout(resolve, 150))
    expect(isPandocExportInFlight(targetPath)).toBe(true)

    const second = await exportMarkdownViaPandoc({
      format: 'docx',
      targetPath,
      markdown: '# Second\n',
      pandocCommand: command
    })
    expect(second.ok).toBe(false)
    expect(second.errorCode).toBe('busy')

    const firstResult = await first
    expect(firstResult.ok).toBe(true)
    expect(isPandocExportInFlight(targetPath)).toBe(false)
  })

  it('honors INKIVA_PANDOC when resolving the pandoc command', async() => {
    const dir = await makeTmpDir('inkiva-bl014-env-')
    const fake = await writeFakePandoc(dir, 'exit 0\n')
    if (!('INKIVA_PANDOC' in savedEnv)) savedEnv.INKIVA_PANDOC = process.env.INKIVA_PANDOC
    process.env.INKIVA_PANDOC = fake
    expect(resolvePandocCommand()).toBe(fake)
    delete process.env.INKIVA_PANDOC
    expect(resolvePandocCommand()).toBe('pandoc')
  })

  it('rejects unknown export formats at the type guard level', () => {
    expect(isPandocExportFormat('docx')).toBe(true)
    expect(isPandocExportFormat('odt')).toBe(true)
    expect(isPandocExportFormat('pdf')).toBe(false)
    expect(PANDOC_EXPORT_EXTENSIONS.docx).toBe('.docx')
    expect(PANDOC_EXPORT_EXTENSIONS.odt).toBe('.odt')
  })
})

describe('BL-014: exportTarget default-name derivation', () => {
  it('derives safe default export file names', () => {
    expect(deriveExportFileName('My Doc', '.docx')).toBe('My Doc.docx')
    expect(deriveExportFileName('bad:name/x|y', '.odt')).toBe('bad_name_x_y.odt')
    expect(deriveExportFileName('', '.docx')).toBe('Untitled.docx')
    expect(deriveExportFileName('文档 名称', '.zip')).toBe('文档 名称.zip')
    expect(derivePortableZipFileName('Report')).toBe('Report.zip')
  })

  it('does not double-append an existing extension (case-insensitive)', () => {
    expect(ensureExportExtension('out.docx', '.docx')).toBe('out.docx')
    expect(ensureExportExtension('out.DOCX', '.docx')).toBe('out.DOCX')
    expect(ensureExportExtension('out', '.zip')).toBe('out.zip')
  })
})
