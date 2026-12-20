import assert from 'node:assert/strict'
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { test } from 'node:test'
import {
  getOutlineFromMarkdown
} from '@inkiva/inkivaya/headless'
import { Context } from '../../desktop/node_modules/@inkiva/kernel/src/index.ts'
import {
  BridgeService,
  BridgeWorkspaceScope,
  PerFileMutex,
  StagingProposalStore,
  createDualStateDispatcher
} from '../../desktop/src/main/bridge/index.ts'
import {
  MCP_TOOLS,
  createBridgeClient,
  createMcpRequestHandler
} from '../src/index.ts'

test('MCP exposes 5 read + 5 anchored write + 2 proposal tools and ZERO full-file overwrite tools', () => {
  const names = MCP_TOOLS.map((t) => t.name)
  for (const required of [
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
  ]) {
    assert.ok(names.includes(required), `missing tool: ${required}`)
  }
  for (const forbidden of ['write_file', 'replace_document', 'overwrite_markdown']) {
    assert.ok(!names.includes(forbidden), `forbidden overwrite tool exposed: ${forbidden}`)
  }
})

test('MCP offline mode falls back to @inkiva/inkivaya/headless (bit-exact Setext fingerprints + pagination) and rejects writes with BRIDGE_OFFLINE', async() => {
  const root = await mkdtemp(path.join(os.tmpdir(), 'inkiva-mcp-offline-'))
  try {
    const md = [
      'Setext Title',
      '============',
      '',
      'Intro paragraph.',
      '',
      '## Section Two',
      '',
      'Block one.',
      '',
      'Block two.',
      '',
      'Block three.'
    ].join('\n') + '\n'
    await writeFile(path.join(root, 'doc.md'), md, 'utf8')

    const handle = createMcpRequestHandler(root, {
      lockFilePath: path.join(root, 'missing-bridge.lock.json')
    })

    const callTool = async(id: number, name: string, args: Record<string, unknown>) => {
      const res = await handle({
        jsonrpc: '2.0',
        id,
        method: 'tools/call',
        params: { name, arguments: args }
      })
      const payload = res?.result as { content: Array<{ text: string }>; isError: boolean }
      return { isError: payload.isError, raw: payload.content[0].text, data: JSON.parse(payload.content[0].text) }
    }

    const outline = await callTool(1, 'get_outline', { path: 'doc.md' })
    const expected = getOutlineFromMarkdown({ path: 'doc.md', markdown: md, source: 'disk-cold', docRevision: 0 })
    assert.equal(outline.isError, false)
    assert.equal(outline.data.source, 'disk-cold')
    assert.equal(outline.data.docFingerprint, expected.docFingerprint)
    assert.equal(outline.data.sections[0].headingFingerprint, expected.sections[0].headingFingerprint)
    assert.deepEqual(outline.data.sections[0].headingPath, ['Setext Title'])
    assert.ok(Array.isArray(outline.data.sections[0].sectionBlockRange))

    const sec = await callTool(2, 'read_section', {
      path: 'doc.md',
      headingPath: ['Setext Title', 'Section Two'],
      includeBlocks: true,
      blockOffset: 1,
      maxBlocks: 2
    })
    assert.equal(sec.isError, false)
    assert.equal(sec.data.source, 'disk-cold')
    assert.equal(sec.data.section.blocks.length, 2)
    assert.ok(sec.data.section.totalSectionBlocks >= 4)
    assert.equal(sec.data.section.truncated, true)

    // Write tool offline MUST return BRIDGE_OFFLINE
    const writeRes = await callTool(3, 'insert_after_heading', {
      docPath: 'doc.md',
      baseDocRevision: outline.data.docRevision,
      baseDocFingerprint: outline.data.docFingerprint,
      headingPath: ['Setext Title', 'Section Two'],
      headingFingerprint: outline.data.sections[1].headingFingerprint,
      position: 'end',
      markdown: 'New offline line.'
    })
    assert.equal(writeRes.isError, true)
    assert.equal(writeRes.data.error.code, 'BRIDGE_OFFLINE')
  } finally {
    await rm(root, { recursive: true, force: true })
  }
})

test('MCP online end-to-end integration with 0600 BridgeService (5 write tools + delete_block stage degrade + list/resolve_proposal actor guards)', async() => {
  const userData = await mkdtemp(path.join(os.tmpdir(), 'inkiva-mcp-e2e-ud-'))
  const workspace = await mkdtemp(path.join(os.tmpdir(), 'inkiva-mcp-e2e-ws-'))
  const docPath = path.join(workspace, 'guide.md')
  const initialMd = [
    '# Guide',
    '',
    'Alpha line.',
    '',
    '## Part A',
    '',
    'Original paragraph A.',
    '',
    'Paragraph B.'
  ].join('\n') + '\n'
  await writeFile(docPath, initialMd, 'utf8')

  const ctx = new Context()
  const proposals = new StagingProposalStore()
  const dispatcher = createDualStateDispatcher({
    workspaceScope: new BridgeWorkspaceScope(() => [workspace]),
    fileMutex: new PerFileMutex(),
    proposals
  })
  const service = new BridgeService(ctx, {
    userDataPath: userData,
    getWorkspaces: () => [workspace],
    dispatcher
  })
  await service.start()

  const bridgeClient = createBridgeClient({ lockFilePath: service.lockPath })
  const handle = createMcpRequestHandler(workspace, {
    bridgeClient,
    clientId: 'mcp-agent-1'
  })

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

  try {
    // 1. get_outline & read_section with blocks
    const o1 = await callTool(1, 'get_outline', { path: 'guide.md' })
    assert.equal(o1.isError, false)
    assert.equal(o1.data.source, 'disk-cold')
    const partA = o1.data.sections[1]

    const s1 = await callTool(2, 'read_section', {
      path: 'guide.md',
      headingPath: partA.headingPath,
      includeBlocks: true
    })
    const blockA = s1.data.section.blocks.find((b: { content: string }) => b.content.includes('Original paragraph A.'))
    assert.ok(blockA)

    // 2. insert_after_heading (applied)
    const rIns = await callTool(3, 'insert_after_heading', {
      requestId: 'r-ins',
      docPath: 'guide.md',
      mode: 'apply',
      baseDocRevision: o1.data.docRevision,
      baseDocFingerprint: o1.data.docFingerprint,
      headingPath: partA.headingPath,
      headingFingerprint: partA.headingFingerprint,
      position: 'end',
      markdown: 'Added via MCP.'
    })
    assert.equal(rIns.data.status, 'applied')

    // 3. patch_block (applied)
    const o2 = await callTool(4, 'get_outline', { path: 'guide.md' })
    const rPatch = await callTool(5, 'patch_block', {
      requestId: 'r-patch',
      docPath: 'guide.md',
      mode: 'apply',
      baseDocRevision: o2.data.docRevision,
      baseDocFingerprint: o2.data.docFingerprint,
      anchor: {
        headingPath: partA.headingPath,
        blockIndexHint: blockA.blockIndex,
        blockFingerprint: blockA.blockFingerprint
      },
      markdown: 'Patched paragraph A.'
    })
    assert.equal(rPatch.data.status, 'applied')

    // 4. insert_blocks (applied)
    const o3 = await callTool(6, 'get_outline', { path: 'guide.md' })
    const s3 = await callTool(7, 'read_section', { path: 'guide.md', headingPath: partA.headingPath, includeBlocks: true })
    const patchedBlk = s3.data.section.blocks.find((b: { content: string }) => b.content.includes('Patched paragraph A.'))
    const rInsBlk = await callTool(8, 'insert_blocks', {
      requestId: 'r-ins-blk',
      docPath: 'guide.md',
      mode: 'apply',
      baseDocRevision: o3.data.docRevision,
      baseDocFingerprint: o3.data.docFingerprint,
      anchor: {
        headingPath: partA.headingPath,
        blockFingerprint: patchedBlk.blockFingerprint
      },
      position: 'after',
      markdown: 'Inserted block below A.'
    })
    assert.equal(rInsBlk.data.status, 'applied')

    // 5. replace_section (applied)
    const o4 = await callTool(9, 'get_outline', { path: 'guide.md' })
    const rRep = await callTool(10, 'replace_section', {
      requestId: 'r-rep',
      docPath: 'guide.md',
      mode: 'apply',
      baseDocRevision: o4.data.docRevision,
      baseDocFingerprint: o4.data.docFingerprint,
      headingPath: partA.headingPath,
      headingFingerprint: o4.data.sections[1].headingFingerprint,
      preserveHeading: true,
      markdown: 'Replaced section body.'
    })
    assert.equal(rRep.data.status, 'applied')

    // 6. delete_block (auto-degrades to stage with DELETE_GUARD)
    const o5 = await callTool(11, 'get_outline', { path: 'guide.md' })
    const s5 = await callTool(12, 'read_section', { path: 'guide.md', headingPath: partA.headingPath, includeBlocks: true })
    const repBlk = s5.data.section.blocks.find((b: { content: string }) => b.content.includes('Replaced section body.'))
    const rDel = await callTool(13, 'delete_block', {
      requestId: 'r-del',
      docPath: 'guide.md',
      mode: 'apply',
      baseDocRevision: o5.data.docRevision,
      baseDocFingerprint: o5.data.docFingerprint,
      anchor: {
        headingPath: partA.headingPath,
        blockFingerprint: repBlk.blockFingerprint
      }
    })
    assert.equal(rDel.data.status, 'staged')
    assert.equal(rDel.data.degradedFromApply, true)
    assert.equal(rDel.data.degradedReason, 'DELETE_GUARD')
    assert.ok(rDel.data.proposalId)

    // 7. list_proposals
    const listRes = await callTool(14, 'list_proposals', { path: 'guide.md' })
    assert.equal(listRes.isError, false)
    assert.equal(listRes.data.length, 1)
    assert.equal(listRes.data[0].proposalId, rDel.data.proposalId)

    // 8. resolve_proposal(accept) by mcp-client -> FORBIDDEN_ACTOR
    const acceptRes = await callTool(15, 'resolve_proposal', {
      requestId: 'r-acc',
      docPath: 'guide.md',
      baseDocRevision: o5.data.docRevision,
      baseDocFingerprint: o5.data.docFingerprint,
      proposalId: rDel.data.proposalId,
      decision: 'accept'
    })
    assert.equal(acceptRes.isError, true)
    assert.equal(acceptRes.data.error.code, 'FORBIDDEN_ACTOR')

    // 9. resolve_proposal(withdraw) own proposal -> succeeds
    const withdrawRes = await callTool(16, 'resolve_proposal', {
      requestId: 'r-wd',
      docPath: 'guide.md',
      baseDocRevision: o5.data.docRevision,
      baseDocFingerprint: o5.data.docFingerprint,
      proposalId: rDel.data.proposalId,
      decision: 'withdraw'
    })
    assert.equal(withdrawRes.isError, false)
    assert.equal(withdrawRes.data.status, 'rejected')
    assert.match(await readFile(docPath, 'utf8'), /Replaced section body\./)
  } finally {
    bridgeClient.close()
    await service.stop()
    ctx.dispose()
    await rm(userData, { recursive: true, force: true })
    await rm(workspace, { recursive: true, force: true })
  }
})

test('B-2: MCP online bridge mode enforces .inkivaignore, --deny, and Markdown-only guard across read/write/proposal tools', async() => {
  const userData = await mkdtemp(path.join(os.tmpdir(), 'inkiva-mcp-b2-ud-'))
  const workspace = await mkdtemp(path.join(os.tmpdir(), 'inkiva-mcp-b2-ws-'))
  await writeFile(path.join(workspace, '.env'), 'API_KEY=secret\n', 'utf8')
  await writeFile(path.join(workspace, 'private.md'), '# Private\n\nSecret note.\n', 'utf8')
  await writeFile(path.join(workspace, 'ignored.md'), '# Ignored\n\nHidden note.\n', 'utf8')
  await writeFile(path.join(workspace, '.inkivaignore'), 'ignored.md\n', 'utf8')

  const ctx = new Context()
  const service = new BridgeService(ctx, {
    userDataPath: userData,
    getWorkspaces: () => [workspace],
    dispatcher: createDualStateDispatcher({
      workspaceScope: new BridgeWorkspaceScope(() => [workspace]),
      fileMutex: new PerFileMutex(),
      proposals: new StagingProposalStore()
    })
  })
  await service.start()

  const bridgeClient = createBridgeClient({ lockFilePath: service.lockPath })
  const handle = createMcpRequestHandler(workspace, {
    bridgeClient,
    deny: ['private.md'],
    clientId: 'mcp-b2'
  })

  const callTool = async(id: number, name: string, args: Record<string, unknown>) => {
    const res = await handle({
      jsonrpc: '2.0',
      id,
      method: 'tools/call',
      params: { name, arguments: args }
    })
    const payload = res?.result as { content: Array<{ text: string }>; isError: boolean }
    return { isError: payload.isError, text: payload.content[0].text }
  }

  try {
    for (const blockedPath of ['.env', 'private.md', 'ignored.md']) {
      const o = await callTool(1, 'get_outline', { path: blockedPath })
      assert.equal(o.isError, true, `get_outline should reject ${blockedPath}`)

      const r = await callTool(2, 'read_section', { path: blockedPath, heading: 'Private' })
      assert.equal(r.isError, true, `read_section should reject ${blockedPath}`)

      const w = await callTool(3, 'insert_after_heading', {
        docPath: blockedPath,
        baseDocRevision: 0,
        baseDocFingerprint: 'sha256:0000',
        headingPath: ['Private'],
        headingFingerprint: 'sha256:0000',
        position: 'end',
        markdown: 'blocked write'
      })
      assert.equal(w.isError, true, `insert_after_heading should reject ${blockedPath}`)

      const lp = await callTool(4, 'list_proposals', { path: blockedPath })
      assert.equal(lp.isError, true, `list_proposals should reject ${blockedPath}`)

      const rp = await callTool(5, 'resolve_proposal', {
        docPath: blockedPath,
        proposalId: 'prop_fake',
        decision: 'withdraw'
      })
      assert.equal(rp.isError, true, `resolve_proposal should reject ${blockedPath}`)
    }
  } finally {
    bridgeClient.close()
    await service.stop()
    ctx.dispose()
    await rm(userData, { recursive: true, force: true })
    await rm(workspace, { recursive: true, force: true })
  }
})
