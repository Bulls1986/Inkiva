import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { mkdir, mkdtemp, rm, symlink, writeFile } from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { PassThrough } from 'node:stream'
import { test } from 'node:test'
import { fileURLToPath } from 'node:url'
import {
  createMcpRequestHandler,
  listSafeMarkdownFiles,
  resolveSafeDocPath,
  runStdioServer
} from '../src/index.ts'

const pkgDir = fileURLToPath(new URL('..', import.meta.url))

test('MCP security fence skips .git, node_modules, escaping symlinks, and >10MB files', async() => {
  const root = await mkdtemp(path.join(os.tmpdir(), 'inkiva-mcp-sec-'))
  const outside = await mkdtemp(path.join(os.tmpdir(), 'inkiva-mcp-outside-'))
  try {
    await mkdir(path.join(root, '.git'), { recursive: true })
    await mkdir(path.join(root, 'node_modules'), { recursive: true })
    await mkdir(path.join(root, 'docs'), { recursive: true })

    await writeFile(path.join(root, '.git', 'ignored.md'), '# Git', 'utf8')
    await writeFile(path.join(root, 'node_modules', 'dep.md'), '# Dep', 'utf8')
    await writeFile(path.join(root, 'docs', 'guide.md'), '# Guide\n\nHello world', 'utf8')
    await writeFile(path.join(root, 'docs', 'huge.md'), Buffer.alloc(10 * 1024 * 1024 + 8, 'a'))
    await writeFile(path.join(outside, 'secret.md'), '# Secret', 'utf8')
    await symlink(path.join(outside, 'secret.md'), path.join(root, 'docs', 'escape-link.md'))

    const docs = await listSafeMarkdownFiles(root)
    assert.deepEqual(
      docs.map((d) => d.relativePath),
      ['docs/guide.md']
    )

    await assert.rejects(resolveSafeDocPath(root, '../secret.md'), /escapes workspace root/)
    await assert.rejects(resolveSafeDocPath(root, 'docs/escape-link.md'), /escapes workspace root/)
    await assert.rejects(resolveSafeDocPath(root, 'docs/huge.md'), /10 MB limit/)
  } finally {
    await rm(root, { recursive: true, force: true })
    await rm(outside, { recursive: true, force: true })
  }
})

test('MCP request handler supports initialize, tools/list, and all 5 read-only tools', async() => {
  const root = await mkdtemp(path.join(os.tmpdir(), 'inkiva-mcp-tools-'))
  try {
    await mkdir(path.join(root, 'notes'), { recursive: true })
    await writeFile(
      path.join(root, 'notes', 'arch.md'),
      ['---', 'title: Arch', '---', '# Overview', 'Intro text', '## Storage', 'Sidecar store'].join('\n'),
      'utf8'
    )

    const handle = createMcpRequestHandler(root, {
      lockFilePath: path.join(root, 'no-bridge.lock')
    })
    const initRes = await handle({ jsonrpc: '2.0', id: 1, method: 'initialize' })
    assert.equal(initRes?.result && (initRes.result as { serverInfo: { name: string } }).serverInfo.name, 'inkiva-mcp')
    assert.equal(
      (initRes?.result as { serverInfo: { version: string } }).serverInfo.version,
      JSON.parse(await (await import('node:fs/promises')).readFile(path.join(pkgDir, 'package.json'), 'utf8')).version
    )

    const listRes = await handle({ jsonrpc: '2.0', id: 2, method: 'tools/list' })
    const tools = (listRes?.result as { tools: Array<{ name: string }> }).tools
    assert.deepEqual(
      tools.map((t) => t.name),
      [
        'list_docs',
        'get_outline',
        'read_section',
        'search_docs',
        'build_context_bundle',
        'replace_section',
        'insert_after_heading',
        'patch_block',
        'insert_blocks',
        'delete_block',
        'list_proposals',
        'resolve_proposal'
      ]
    )

    const callTool = async(id: number, name: string, args: Record<string, unknown>) => {
      const res = await handle({
        jsonrpc: '2.0',
        id,
        method: 'tools/call',
        params: { name, arguments: args }
      })
      const payload = res?.result as { content: Array<{ text: string }>; isError: boolean }
      return { isError: payload.isError, data: JSON.parse(payload.content[0].text) }
    }

    const docsRes = await callTool(3, 'list_docs', {})
    assert.equal(docsRes.isError, false)
    assert.equal(docsRes.data.total, 1)

    const outlineRes = await callTool(4, 'get_outline', { path: 'notes/arch.md' })
    assert.equal(outlineRes.data.sections.length, 2)

    const sectionRes = await callTool(5, 'read_section', { path: 'notes/arch.md', heading: 'Storage' })
    assert.match(sectionRes.data.section.content, /Sidecar store/)

    const searchRes = await callTool(6, 'search_docs', { query: 'Sidecar' })
    assert.equal(searchRes.data.matchCount, 1)

    const bundleRes = await callTool(7, 'build_context_bundle', {
      paths: ['notes/arch.md'],
      stripFrontmatter: true
    })
    assert.doesNotMatch(bundleRes.data.output, /title: Arch/)
    assert.match(bundleRes.data.output, /Sidecar store/)
  } finally {
    await rm(root, { recursive: true, force: true })
  }
})

test('MCP stdio server handles Content-Length framing and exits cleanly on stdin EOF', async() => {
  const root = await mkdtemp(path.join(os.tmpdir(), 'inkiva-mcp-stdio-'))
  try {
    await writeFile(path.join(root, 'readme.md'), '# Hello\nWorld', 'utf8')
    const stdin = new PassThrough()
    const stdout = new PassThrough()
    const stderr = new PassThrough()
    const chunks: Buffer[] = []
    stdout.on('data', (c: Buffer) => chunks.push(c))

    const serverDone = runStdioServer({ rootDir: root, stdin, stdout, stderr })
    const req = JSON.stringify({ jsonrpc: '2.0', id: 10, method: 'tools/list' })
    stdin.write(`Content-Length: ${Buffer.byteLength(req, 'utf8')}\r\n\r\n${req}`)
    stdin.end()

    await serverDone
    const rawOut = Buffer.concat(chunks).toString('utf8')
    assert.match(rawOut, /^Content-Length: \d+\r\n\r\n/)
    assert.match(rawOut, /"build_context_bundle"/)

    // Spawn real child process to verify EOF exit code 0
    const child = spawn(process.execPath, ['dist/index.mjs', '--root', root], {
      cwd: pkgDir,
      stdio: ['pipe', 'pipe', 'pipe']
    })
    const outChunks: Buffer[] = []
    child.stdout.on('data', (c: Buffer) => outChunks.push(c))
    child.stdin.write(`${JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'initialize' })}\n`)
    child.stdin.end()

    const exitCode = await new Promise<number | null>((resolve) => {
      child.once('close', (code) => resolve(code))
    })
    assert.equal(exitCode, 0)
    const childOut = Buffer.concat(outChunks).toString('utf8')
    assert.match(childOut, /"inkiva-mcp"/)

    // Spawn dist/index.mjs via a temporary symlink to verify realpathSync isMainEntry
    const linkPath = path.join(root, 'inkiva-mcp-link')
    await symlink(path.join(pkgDir, 'dist', 'index.mjs'), linkPath)
    const linkChild = spawn(process.execPath, [linkPath, '--root', root], {
      cwd: root,
      stdio: ['pipe', 'pipe', 'pipe']
    })
    const linkOut: Buffer[] = []
    linkChild.stdout.on('data', (c: Buffer) => linkOut.push(c))
    linkChild.stdin.write(`${JSON.stringify({ jsonrpc: '2.0', id: 2, method: 'ping' })}\n`)
    linkChild.stdin.end()
    const linkExit = await new Promise<number | null>((resolve) => {
      linkChild.once('close', (code) => resolve(code))
    })
    assert.equal(linkExit, 0)
    assert.match(Buffer.concat(linkOut).toString('utf8'), /"id":2/)
  } finally {
    await rm(root, { recursive: true, force: true })
  }
})

test('MCP tools reject .env, .git/config, .git/ignored.md, and node_modules/dep.md on direct path calls', async() => {
  const root = await mkdtemp(path.join(os.tmpdir(), 'inkiva-mcp-direct-block-'))
  try {
    await mkdir(path.join(root, '.git'), { recursive: true })
    await mkdir(path.join(root, 'node_modules'), { recursive: true })
    await writeFile(path.join(root, '.env'), 'SECRET=123', 'utf8')
    await writeFile(path.join(root, '.git', 'config'), '[core]\n\trepositoryformatversion = 0\n', 'utf8')
    await writeFile(path.join(root, '.git', 'ignored.md'), '# Hidden', 'utf8')
    await writeFile(path.join(root, 'node_modules', 'dep.md'), '# Dep', 'utf8')

    const handle = createMcpRequestHandler(root, {
      lockFilePath: path.join(root, 'no-bridge.lock')
    })
    const blockedPaths = ['.env', '.git/config', '.git/ignored.md', 'node_modules/dep.md']

    for (const targetPath of blockedPaths) {
      const outlineRes = await handle({
        jsonrpc: '2.0',
        id: 1,
        method: 'tools/call',
        params: { name: 'get_outline', arguments: { path: targetPath } }
      })
      assert.equal((outlineRes?.result as { isError: boolean }).isError, true, `get_outline must reject ${targetPath}`)

      const sectionRes = await handle({
        jsonrpc: '2.0',
        id: 2,
        method: 'tools/call',
        params: { name: 'read_section', arguments: { path: targetPath, heading: 'Hidden' } }
      })
      assert.equal((sectionRes?.result as { isError: boolean }).isError, true, `read_section must reject ${targetPath}`)

      const bundleRes = await handle({
        jsonrpc: '2.0',
        id: 3,
        method: 'tools/call',
        params: { name: 'build_context_bundle', arguments: { paths: [targetPath] } }
      })
      assert.equal((bundleRes?.result as { isError: boolean }).isError, true, `build_context_bundle must reject ${targetPath}`)
    }
  } finally {
    await rm(root, { recursive: true, force: true })
  }
})

test('MCP skips encrypted envelopes in search_docs and rejects explicit reads without leaking ciphertext (P1-5)', async() => {
  const root = await mkdtemp(path.join(os.tmpdir(), 'inkiva-mcp-enc-'))
  try {
    const envelope = [
      '-----BEGIN INKIVA ENCRYPTED DOCUMENT-----',
      'Version: INKIVA-ENC-v1',
      'KDF: scrypt;N=16384;r=8;p=1;dkLen=32',
      'Cipher: aes-256-gcm',
      'Salt: AAAA',
      'IV: BBBB',
      'Tag: CCCC',
      '',
      'SECRET_BASE64_CIPHERTEXT_INKIVA',
      '-----END INKIVA ENCRYPTED DOCUMENT-----'
    ].join('\n')
    await writeFile(path.join(root, 'plain.md'), '# Public\nINKIVA visible line\n', 'utf8')
    await writeFile(path.join(root, 'secret.md'), envelope, 'utf8')

    const handler = createMcpRequestHandler(root, {
      lockFilePath: path.join(root, 'no-bridge.lock')
    })
    const searchRes = await handler({
      jsonrpc: '2.0',
      id: 1,
      method: 'tools/call',
      params: { name: 'search_docs', arguments: { query: 'INKIVA' } }
    })
    const searchPayload = JSON.parse(
      (searchRes?.result as { content: Array<{ text: string }> }).content[0].text
    ) as { matchCount: number; matches: Array<{ path: string; preview: string }> }
    assert.equal(searchPayload.matchCount, 1)
    assert.equal(searchPayload.matches[0]?.path, 'plain.md')

    for (const [name, args] of [
      ['get_outline', { path: 'secret.md' }],
      ['read_section', { path: 'secret.md', heading: 'Public' }],
      ['build_context_bundle', { paths: ['secret.md'] }]
    ] as const) {
      const res = await handler({
        jsonrpc: '2.0',
        id: 2,
        method: 'tools/call',
        params: { name, arguments: args }
      })
      const result = res?.result as { isError: boolean; content: Array<{ text: string }> }
      assert.equal(result.isError, true, `${name} must reject encrypted envelope`)
      assert.match(result.content[0].text, /encrypted/i)
      assert.doesNotMatch(result.content[0].text, /SECRET_BASE64_CIPHERTEXT/)
    }
  } finally {
    await rm(root, { recursive: true, force: true })
  }
})
