import assert from 'node:assert/strict'
import { mkdir, mkdtemp, rm, symlink, writeFile } from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { test } from 'node:test'
import {
  createMcpRequestHandler,
  listSafeMarkdownFiles,
  loadWorkspaceScope,
  resolveSafeDocPath
} from '../src/index.ts'

test('AC-BL056-01: .inkivaignore + --allow/--deny with deny-first precedence and hard-ignored dirs', async() => {
  const root = await mkdtemp(path.join(os.tmpdir(), 'inkiva-scope-ac01-'))
  try {
    await mkdir(path.join(root, '.git'), { recursive: true })
    await mkdir(path.join(root, 'node_modules'), { recursive: true })
    await mkdir(path.join(root, 'docs', 'public'), { recursive: true })
    await mkdir(path.join(root, 'docs', 'private'), { recursive: true })
    await mkdir(path.join(root, 'notes'), { recursive: true })

    await writeFile(path.join(root, '.git', 'head.md'), '# git', 'utf8')
    await writeFile(path.join(root, 'node_modules', 'pkg.md'), '# nm', 'utf8')
    await writeFile(path.join(root, 'docs', 'public', 'readme.md'), '# Public', 'utf8')
    await writeFile(path.join(root, 'docs', 'private', 'secret.md'), '# Secret', 'utf8')
    await writeFile(path.join(root, 'docs', 'draft.secret.md'), '# Draft Secret', 'utf8')
    await writeFile(path.join(root, 'notes', 'todo.md'), '# Todo', 'utf8')
    await writeFile(path.join(root, 'root.md'), '# Root', 'utf8')

    // .inkivaignore with comments, blank lines, directory rule, and glob rule
    await writeFile(
      path.join(root, '.inkivaignore'),
      [
        '# Ignore private docs',
        '',
        'docs/private/',
        '*.secret.md'
      ].join('\n'),
      'utf8'
    )

    // --allow docs/** and notes/**, --deny notes/**
    // deny and .inkivaignore MUST override --allow
    const scope = await loadWorkspaceScope(root, {
      allow: ['docs/**', 'notes/**', '.git/**', 'node_modules/**'],
      deny: ['notes/**']
    })

    const docs = await listSafeMarkdownFiles(root, scope)
    assert.deepEqual(
      docs.map((d) => d.relativePath),
      ['docs/public/readme.md']
    )

    // Direct access to denied paths must fail with readable permission error
    await assert.rejects(
      resolveSafeDocPath(root, 'docs/private/secret.md', scope),
      /permission denied|excluded by scope/i
    )
    await assert.rejects(
      resolveSafeDocPath(root, 'docs/draft.secret.md', scope),
      /permission denied|excluded by scope/i
    )
    await assert.rejects(
      resolveSafeDocPath(root, 'notes/todo.md', scope),
      /permission denied|excluded by scope/i
    )
    await assert.rejects(
      resolveSafeDocPath(root, 'root.md', scope),
      /permission denied|outside allowed scope/i
    )
  } finally {
    await rm(root, { recursive: true, force: true })
  }
})

test('AC-BL056-01: negation (!) patterns are forbidden in .inkivaignore, --allow, and --deny', async() => {
  const root = await mkdtemp(path.join(os.tmpdir(), 'inkiva-scope-neg-'))
  try {
    await assert.rejects(
      loadWorkspaceScope(root, { allow: ['!docs/secret.md'] }),
      /negation|!/i
    )
    await assert.rejects(
      loadWorkspaceScope(root, { deny: ['!docs/public.md'] }),
      /negation|!/i
    )

    await writeFile(path.join(root, '.inkivaignore'), 'docs/private/\n!docs/private/keep.md\n', 'utf8')
    await assert.rejects(loadWorkspaceScope(root), /negation|!/i)
  } finally {
    await rm(root, { recursive: true, force: true })
  }
})

test('AC-BL056-02: dual-path (logicalRel + realRel) blocks symlinks escaping allowlist or into denied dirs', async() => {
  const root = await mkdtemp(path.join(os.tmpdir(), 'inkiva-scope-ac02-'))
  const outside = await mkdtemp(path.join(os.tmpdir(), 'inkiva-scope-out-'))
  try {
    await mkdir(path.join(root, 'docs'), { recursive: true })
    await mkdir(path.join(root, 'private'), { recursive: true })
    await mkdir(path.join(root, 'other'), { recursive: true })

    await writeFile(path.join(root, 'docs', 'ok.md'), '# OK\nSafe content', 'utf8')
    await writeFile(path.join(root, 'private', 'secret.md'), '# Secret\nTOP_SECRET_TOKEN', 'utf8')
    await writeFile(path.join(root, 'other', 'internal.md'), '# Internal\nINTERNAL_ONLY', 'utf8')
    await writeFile(path.join(outside, 'ext.md'), '# External\nEXT_SECRET', 'utf8')

    // Symlink inside docs/ pointing to denied private/secret.md
    await symlink(path.join(root, 'private', 'secret.md'), path.join(root, 'docs', 'link-to-private.md'))
    // Symlink inside docs/ pointing to other/internal.md (outside --allow docs/**)
    await symlink(path.join(root, 'other', 'internal.md'), path.join(root, 'docs', 'link-to-other.md'))
    // Symlink inside docs/ pointing outside workspace root
    await symlink(path.join(outside, 'ext.md'), path.join(root, 'docs', 'link-to-outside.md'))

    const scope = await loadWorkspaceScope(root, {
      allow: ['docs/**'],
      deny: ['private/**']
    })

    // Only docs/ok.md should be listed
    const listed = await listSafeMarkdownFiles(root, scope)
    assert.deepEqual(
      listed.map((d) => d.relativePath),
      ['docs/ok.md']
    )

    // All three symlinks and .. traversal must be rejected via MCP request handler without leaking content
    const handle = createMcpRequestHandler(root, { scope })
    const blocked = [
      'docs/link-to-private.md',
      'docs/link-to-other.md',
      'docs/link-to-outside.md',
      '../ext.md',
      'docs/../private/secret.md'
    ]
    for (const target of blocked) {
      const res = await handle({
        jsonrpc: '2.0',
        id: 1,
        method: 'tools/call',
        params: { name: 'get_outline', arguments: { path: target } }
      })
      const payload = res?.result as { content: Array<{ text: string }>; isError: boolean }
      assert.equal(payload.isError, true, `Expected error for ${target}`)
      assert.doesNotMatch(payload.content[0].text, /TOP_SECRET_TOKEN|INTERNAL_ONLY|EXT_SECRET/)
    }

    // search_docs must not leak anything from denied or symlinked files
    const searchRes = await handle({
      jsonrpc: '2.0',
      id: 2,
      method: 'tools/call',
      params: { name: 'search_docs', arguments: { query: 'SECRET' } }
    })
    const searchPayload = searchRes?.result as { content: Array<{ text: string }>; isError: boolean }
    assert.equal(searchPayload.isError, false)
    const parsed = JSON.parse(searchPayload.content[0].text)
    assert.equal(parsed.matchCount, 0)
  } finally {
    await rm(root, { recursive: true, force: true })
    await rm(outside, { recursive: true, force: true })
  }
})
