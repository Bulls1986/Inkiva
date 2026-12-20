import { describe, it, expect } from 'vitest'
import * as inkivaya from '../src/index'
import * as headless from '../src/headless'
import {
  PieceBTree,
  LazyBlockScanner,
  OutlineIndex,
  TransactionHistory,
  BlockKind,
  AI_BRIDGE_PROTOCOL_VERSION,
  AI_BRIDGE_MAX_PAYLOAD_BYTES,
  AI_BRIDGE_IME_QUEUE_MAX,
  AI_BRIDGE_DEFAULT_MAX_BLOCKS,
  AI_BRIDGE_HARD_MAX_BLOCKS,
  type StructuredWriteEnvelope,
  type Sha256Digest
} from '../src/headless'

const encoder = new TextEncoder()

async function runMicrotasks(count = 3): Promise<void> {
  for (let i = 0; i < count; i++) {
    await Promise.resolve()
  }
}

describe('M3-Stream A-1: pure TS protocol execution base (v1.1-freeze-final)', () => {
  describe('P0-7: pure TS SHA-256 & canonical fingerprint helpers', () => {
    it('matches standard FIPS 180-4 SHA-256 vectors and UTF-8 strings', () => {
      expect(headless.sha256Hex('')).toBe(
        'e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855'
      )
      expect(headless.sha256Hex('abc')).toBe(
        'ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad'
      )
      expect(headless.sha256Hex('abcdbcdecdefdefgefghfghighijhijkijkljklmklmnlmnomnopnopq')).toBe(
        '248d6a61d20638b8e5c026930c3e6039a33ce45964ff2167f6ecedd419db06c1'
      )
      expect(headless.sha256Digest('你好😀')).toMatch(/^sha256:[0-9a-f]{64}$/)
      expect(inkivaya.sha256Hex).toBe(headless.sha256Hex)
    })

    it('normalizes LF, strips only a single trailing LF, and builds prefixed fingerprints', () => {
      expect(headless.normalizeLF('a\r\nb\rc\nd')).toBe('a\nb\nc\nd')
      expect(headless.stripTrailingLF('a\n\n')).toBe('a\n')
      expect(headless.stripTrailingLF('a')).toBe('a')

      const docLf = '# Hi\nBody\n'
      const docCrlf = '# Hi\r\nBody\r\n'
      expect(headless.computeDocFingerprint(docLf)).toBe(headless.computeDocFingerprint(docCrlf))
      expect(headless.computeDocFingerprint(docLf)).toBe(
        headless.sha256Digest('doc:v1\n# Hi\nBody\n')
      )
      expect(headless.computeDocFingerprint('# Hi\nBody')).not.toBe(
        headless.computeDocFingerprint('# Hi\nBody\n')
      )

      expect(headless.computeBlockFingerprint(BlockKind.Paragraph, 'Hello\r\n')).toBe(
        headless.sha256Digest('blk:v1:paragraph\nHello')
      )
      expect(headless.computeHeadingFingerprint(1, 'Title\r\n===\r\n')).toBe(
        headless.sha256Digest('hdg:v1:1\nTitle\n===')
      )
    })
  })

  describe('P0-6 / P0-8: Setext underline folding, headingPath escaping & pagination', () => {
    it('folds Setext underline companion blocks in OutlineIndex and preserves # in Setext title', () => {
      const md = [
        'Top Title',
        '===',
        '',
        'Intro para',
        '',
        '#foo',
        '---',
        '',
        'Sub body',
        '',
        '## ATX Sub',
        'ATX body',
        ''
      ].join('\n')
      const tree = PieceBTree.fromText(md)
      const scanner = new LazyBlockScanner()
      scanner.scanInitialSync(tree, tree.byteLength + 1)
      const outline = new OutlineIndex()
      outline.rebuild(scanner.index, tree, tree.version)

      const snap = outline.getSnapshot()
      expect(snap).toHaveLength(3)
      expect(snap[0]).toMatchObject({ content: 'Top Title', lvl: 1, blockIndex: 0 })
      expect(snap[1]).toMatchObject({ content: '#foo', lvl: 2, blockIndex: 5 })
      expect(snap[2]).toMatchObject({ content: 'ATX Sub', lvl: 2, blockIndex: 10 })

      expect(headless.isSetextUnderlineCompanion(scanner.index, tree, 1)).toBe(true)
      expect(headless.isSetextUnderlineCompanion(scanner.index, tree, 6)).toBe(true)
      expect(headless.isSetextUnderlineCompanion(scanner.index, tree, 0)).toBe(false)
      expect(headless.isSetextUnderlineCompanion(scanner.index, tree, 10)).toBe(false)
    })

    it('produces bit-exact live-editor and disk-cold outlines with headingPath escaping and #2 disambiguation', () => {
      const md = [
        '# Arch',
        '## C#',
        'first',
        '## C#',
        'second',
        '## Path\\Dir',
        'path body',
        '# Arch',
        '## C#',
        'other parent',
        ''
      ].join('\n')
      const tree = PieceBTree.fromText(md)
      const scanner = new LazyBlockScanner()
      scanner.scanInitialSync(tree, tree.byteLength + 1)

      const live = headless.getOutlineFromDocument({
        path: 'docs/a.md',
        source: 'live-editor',
        docRevision: 0,
        tree,
        index: scanner.index
      })
      const cold = headless.getOutlineFromMarkdown({
        path: 'docs/a.md',
        markdown: md
      })

      expect(cold.source).toBe('disk-cold')
      expect(live.docFingerprint).toBe(cold.docFingerprint)
      expect(live.sections).toEqual(cold.sections)
      expect(live.sections.map((s) => s.headingPath)).toEqual([
        ['Arch'],
        ['Arch', 'C\\#'],
        ['Arch', 'C\\##2'],
        ['Arch', 'Path\\\\Dir'],
        ['Arch#2'],
        ['Arch#2', 'C\\#']
      ])
      // Half-open [startBlock, endBlock)
      expect(live.sections[0].sectionBlockRange).toEqual([0, 7])
      expect(live.sections[1].sectionBlockRange).toEqual([1, 3])
      expect(live.sections[2].sectionBlockRange).toEqual([3, 5])
      expect(live.sections[4].sectionBlockRange).toEqual([7, 10])
    })

    it('supports readSectionFromDocument with headingPath priority, heading compat, and block pagination', () => {
      const lines = ['# Big Section']
      for (let i = 0; i < 520; i++) {
        lines.push(`Line ${i}`)
      }
      const md = lines.join('\n') + '\n'
      const tree = PieceBTree.fromText(md)

      const defaultPage = headless.readSectionFromDocument({
        path: 'docs/big.md',
        headingPath: ['Big Section'],
        includeBlocks: true,
        source: 'live-editor',
        docRevision: 1,
        tree
      })
      expect(defaultPage.section.totalSectionBlocks).toBe(521)
      expect(defaultPage.section.blocks?.length).toBe(AI_BRIDGE_DEFAULT_MAX_BLOCKS)
      expect(defaultPage.section.truncated).toBe(true)

      const cappedPage = headless.readSectionFromDocument({
        path: 'docs/big.md',
        heading: 'Big Section',
        includeBlocks: true,
        blockOffset: 10,
        maxBlocks: 9999,
        source: 'disk-cold',
        docRevision: 0,
        tree
      })
      expect(cappedPage.section.blocks?.length).toBe(AI_BRIDGE_HARD_MAX_BLOCKS)
      expect(cappedPage.section.blocks?.[0].blockIndex).toBe(10)
      expect(cappedPage.section.truncated).toBe(true)

      const tailPage = headless.readSectionFromDocument({
        path: 'docs/big.md',
        headingPath: ['Big Section'],
        includeBlocks: true,
        blockOffset: 515,
        maxBlocks: 20,
        source: 'disk-cold',
        docRevision: 0,
        tree
      })
      expect(tailPage.section.truncated).toBe(false)
      expect(tailPage.section.blocks?.length).toBe((tailPage.section.totalSectionBlocks ?? 0) - 515)
    })
  })

  describe('P0-2 / P0-3 / P0-4 / P0-5: 5 primitives, CAS truth table, guards, IME queue & TransactionHistory', () => {
    it('preserves Setext underline on replace_section(preserveHeading: true) and inserts after underline', () => {
      const md = 'Main Title\n===\nOld line\n\n## Child\nChild body\n'
      const tree = PieceBTree.fromText(md)
      const history = new TransactionHistory()
      const outline = headless.getOutlineFromDocument({
        path: 'docs/setext.md',
        source: 'live-editor',
        docRevision: tree.version,
        tree
      })
      const setextHeadingFp = headless.computeHeadingFingerprint(1, 'Main Title\n===\n')

      const env: StructuredWriteEnvelope = {
        protocolVersion: AI_BRIDGE_PROTOCOL_VERSION,
        requestId: 'req-setext-replace',
        docPath: 'docs/setext.md',
        actor: { kind: 'mcp-client', id: 'mcp:1' },
        mode: 'apply',
        baseDocRevision: tree.version,
        baseDocFingerprint: outline.docFingerprint,
        op: {
          kind: 'replace_section',
          headingPath: ['Main Title'],
          headingFingerprint: setextHeadingFp,
          markdown: 'New body\n'
        },
        undoGroup: { groupId: 'ug-setext', label: 'AI: Update Setext section' }
      }

      const res = headless.executeStructuredWrite(env, {
        tree,
        history,
        docRevision: tree.version
      })
      expect(res.status).toBe('applied')
      // Default includeSubsections=false, preserveHeading=true -> Setext underline AND ## Child preserved!
      expect(tree.toText()).toBe('Main Title\n===\nNew body\n## Child\nChild body\n')

      // insert_after_heading(start) inserts AFTER '===\n', never between title and underline
      const outline2 = headless.getOutlineFromDocument({
        path: 'docs/setext.md',
        source: 'live-editor',
        docRevision: tree.version,
        tree
      })
      const res2 = headless.executeStructuredWrite(
        {
          ...env,
          requestId: 'req-setext-insert',
          baseDocRevision: tree.version,
          baseDocFingerprint: outline2.docFingerprint,
          op: {
            kind: 'insert_after_heading',
            headingPath: ['Main Title'],
            headingFingerprint: setextHeadingFp,
            position: 'start',
            markdown: 'Inserted first\n'
          }
        },
        { tree, history, docRevision: tree.version }
      )
      expect(res2.status).toBe('applied')
      expect(tree.toText()).toBe('Main Title\n===\nInserted first\nNew body\n## Child\nChild body\n')

      // Single undo reverts insert_after_heading; second undo reverts replace_section bit-for-bit
      history.undo(tree)
      history.undo(tree)
      expect(tree.toText()).toBe(md)

      // replace_section with includeSubsections=true and preserveHeading=false replaces whole subtree
      const resSub = headless.executeStructuredWrite(
        {
          ...env,
          requestId: 'req-setext-subtree',
          baseDocRevision: tree.version,
          baseDocFingerprint: outline.docFingerprint,
          op: {
            kind: 'replace_section',
            headingPath: ['Main Title'],
            headingFingerprint: setextHeadingFp,
            includeSubsections: true,
            preserveHeading: false,
            markdown: '# Replaced\nAll new\n'
          }
        },
        { tree, history, docRevision: tree.version }
      )
      expect(resSub.status).toBe('applied')
      expect(tree.toText()).toBe('# Replaced\nAll new\n')
    })

    it('enforces insert_blocks empty-doc rule, delete_block guard, payload guards, and CRLF EOL preservation', () => {
      // Empty doc allows anchor: null
      const emptyTree = PieceBTree.fromText('')
      const emptyHistory = new TransactionHistory()
      const emptyFp = headless.computeDocFingerprint('')
      const resEmpty = headless.executeStructuredWrite(
        {
          protocolVersion: AI_BRIDGE_PROTOCOL_VERSION,
          requestId: 'req-empty',
          docPath: 'docs/empty.md',
          actor: { kind: 'mcp-client', id: 'mcp:1' },
          mode: 'apply',
          baseDocRevision: 0,
          baseDocFingerprint: emptyFp,
          op: { kind: 'insert_blocks', anchor: null, position: 'after', markdown: '# First\n' }
        },
        { tree: emptyTree, history: emptyHistory, docRevision: 0 }
      )
      expect(resEmpty.status).toBe('applied')
      expect(emptyTree.toText()).toBe('# First\n')

      // Non-empty doc rejects anchor: null
      const nonEmptyOutline = headless.getOutlineFromDocument({
        path: 'docs/empty.md',
        source: 'live-editor',
        docRevision: emptyTree.version,
        tree: emptyTree
      })
      const resNullNonEmpty = headless.executeStructuredWrite(
        {
          protocolVersion: AI_BRIDGE_PROTOCOL_VERSION,
          requestId: 'req-null-nonempty',
          docPath: 'docs/empty.md',
          actor: { kind: 'mcp-client', id: 'mcp:1' },
          mode: 'apply',
          baseDocRevision: emptyTree.version,
          baseDocFingerprint: nonEmptyOutline.docFingerprint,
          op: { kind: 'insert_blocks', anchor: null, position: 'before', markdown: 'x' }
        },
        { tree: emptyTree, history: emptyHistory, docRevision: emptyTree.version }
      )
      expect(resNullNonEmpty.status).toBe('rejected')
      expect(resNullNonEmpty.error?.code).toBe('INVALID_ENVELOPE')

      // CRLF preserved & oversized / NUL rejected & delete_block degrades to stage
      const crlfMd = '# H\r\nAlpha\r\nBeta\r\n'
      const crlfTree = PieceBTree.fromText(crlfMd)
      const crlfHistory = new TransactionHistory()
      const crlfOutline = headless.getOutlineFromDocument({
        path: 'docs/crlf.md',
        source: 'live-editor',
        docRevision: 0,
        tree: crlfTree
      })
      const alphaFp = headless.computeBlockFingerprint(BlockKind.Paragraph, 'Alpha\r\n')

      const resNul = headless.executeStructuredWrite(
        {
          protocolVersion: AI_BRIDGE_PROTOCOL_VERSION,
          requestId: 'req-nul',
          docPath: 'docs/crlf.md',
          actor: { kind: 'mcp-client', id: 'mcp:1' },
          mode: 'apply',
          baseDocRevision: 0,
          baseDocFingerprint: crlfOutline.docFingerprint,
          op: { kind: 'patch_block', anchor: { headingPath: ['H'], blockFingerprint: alphaFp }, markdown: 'bad\0text' }
        },
        { tree: crlfTree, history: crlfHistory, docRevision: 0 }
      )
      expect(resNul.error?.code).toBe('INVALID_ENVELOPE')

      const resBig = headless.executeStructuredWrite(
        {
          protocolVersion: AI_BRIDGE_PROTOCOL_VERSION,
          requestId: 'req-big',
          docPath: 'docs/crlf.md',
          actor: { kind: 'mcp-client', id: 'mcp:1' },
          mode: 'apply',
          baseDocRevision: 0,
          baseDocFingerprint: crlfOutline.docFingerprint,
          op: {
            kind: 'patch_block',
            anchor: { headingPath: ['H'], blockFingerprint: alphaFp },
            markdown: 'a'.repeat(AI_BRIDGE_MAX_PAYLOAD_BYTES + 1)
          }
        },
        { tree: crlfTree, history: crlfHistory, docRevision: 0 }
      )
      expect(resBig.error?.code).toBe('INVALID_ENVELOPE')

      const resPatch = headless.executeStructuredWrite(
        {
          protocolVersion: AI_BRIDGE_PROTOCOL_VERSION,
          requestId: 'req-crlf-patch',
          docPath: 'docs/crlf.md',
          actor: { kind: 'mcp-client', id: 'mcp:1' },
          mode: 'apply',
          baseDocRevision: 0,
          baseDocFingerprint: crlfOutline.docFingerprint,
          op: {
            kind: 'patch_block',
            anchor: { headingPath: ['H'], blockFingerprint: alphaFp },
            markdown: 'Alpha1\nAlpha2\n'
          }
        },
        { tree: crlfTree, history: crlfHistory, docRevision: 0 }
      )
      expect(resPatch.status).toBe('applied')
      expect(crlfTree.toText()).toBe('# H\r\nAlpha1\r\nAlpha2\r\nBeta\r\n')

      const staged: string[] = []
      const crlfOutline2 = headless.getOutlineFromDocument({
        path: 'docs/crlf.md',
        source: 'live-editor',
        docRevision: crlfTree.version,
        tree: crlfTree
      })
      const betaFp = headless.computeBlockFingerprint(BlockKind.Paragraph, 'Beta\r\n')
      const resDel = headless.executeStructuredWrite(
        {
          protocolVersion: AI_BRIDGE_PROTOCOL_VERSION,
          requestId: 'req-del',
          docPath: 'docs/crlf.md',
          actor: { kind: 'mcp-client', id: 'mcp:1' },
          mode: 'apply',
          baseDocRevision: crlfTree.version,
          baseDocFingerprint: crlfOutline2.docFingerprint,
          op: { kind: 'delete_block', anchor: { headingPath: ['H'], blockFingerprint: betaFp } }
        },
        {
          tree: crlfTree,
          history: crlfHistory,
          docRevision: crlfTree.version,
          onStage: () => {
            const id = `prop-${staged.length + 1}`
            staged.push(id)
            return { proposalId: id }
          }
        }
      )
      expect(resDel.status).toBe('staged')
      expect(resDel.degradedFromApply).toBe(true)
      expect(resDel.degradedReason).toBe('DELETE_GUARD')
      expect(resDel.proposalId).toBe('prop-1')

      // N-2: allowApprovedDelete only bypasses DELETE_GUARD for human-ui
      const resDelMcpForced = headless.executeStructuredWrite(
        {
          protocolVersion: AI_BRIDGE_PROTOCOL_VERSION,
          requestId: 'req-del-mcp-forced',
          docPath: 'docs/crlf.md',
          actor: { kind: 'mcp-client', id: 'mcp:1' },
          mode: 'apply',
          baseDocRevision: crlfTree.version,
          baseDocFingerprint: crlfOutline2.docFingerprint,
          op: { kind: 'delete_block', anchor: { headingPath: ['H'], blockFingerprint: betaFp } }
        },
        {
          tree: crlfTree,
          history: crlfHistory,
          docRevision: crlfTree.version,
          allowApprovedDelete: true,
          onStage: () => ({ proposalId: 'prop-mcp-guard' })
        }
      )
      expect(resDelMcpForced.status).toBe('staged')
      expect(resDelMcpForced.degradedReason).toBe('DELETE_GUARD')

      const resDelHumanUnapproved = headless.executeStructuredWrite(
        {
          protocolVersion: AI_BRIDGE_PROTOCOL_VERSION,
          requestId: 'req-del-human-unapproved',
          docPath: 'docs/crlf.md',
          actor: { kind: 'human-ui', id: 'desktop-ui' },
          mode: 'apply',
          baseDocRevision: crlfTree.version,
          baseDocFingerprint: crlfOutline2.docFingerprint,
          op: { kind: 'delete_block', anchor: { headingPath: ['H'], blockFingerprint: betaFp } }
        },
        {
          tree: crlfTree,
          history: crlfHistory,
          docRevision: crlfTree.version,
          onStage: () => ({ proposalId: 'prop-human-guard' })
        }
      )
      expect(resDelHumanUnapproved.status).toBe('staged')
      expect(resDelHumanUnapproved.degradedReason).toBe('DELETE_GUARD')

      const resDelHumanApproved = headless.executeStructuredWrite(
        {
          protocolVersion: AI_BRIDGE_PROTOCOL_VERSION,
          requestId: 'req-del-human-approved',
          docPath: 'docs/crlf.md',
          actor: { kind: 'human-ui', id: 'desktop-ui' },
          mode: 'apply',
          baseDocRevision: crlfTree.version,
          baseDocFingerprint: crlfOutline2.docFingerprint,
          op: { kind: 'delete_block', anchor: { headingPath: ['H'], blockFingerprint: betaFp } }
        },
        {
          tree: crlfTree,
          history: crlfHistory,
          docRevision: crlfTree.version,
          allowApprovedDelete: true
        }
      )
      expect(resDelHumanApproved.status).toBe('applied')
      expect(crlfTree.toText()).not.toContain('Beta')
    })

    it('implements P0-2 two-layer CAS truth table (including edit+undo back to same content) and idempotency LRU', () => {
      const md = '# H\nTarget\nOther\n'
      const tree = PieceBTree.fromText(md)
      const history = new TransactionHistory()
      const baseFp = headless.computeDocFingerprint(md)
      const targetFp = headless.computeBlockFingerprint(BlockKind.Paragraph, 'Target\n')

      // Simulate edit then undo: rev becomes 2, fp equals baseFp
      history.apply(tree, { byteOffset: 0, deleteLength: 0, insertBytes: encoder.encode(' ') })
      history.undo(tree)
      expect(tree.version).toBe(2)
      expect(headless.computeDocFingerprint(tree.toText())).toBe(baseFp)

      const cache = new headless.IdempotencyCache({ maxEntries: 1000, ttlMs: 600_000 })
      const envApply: StructuredWriteEnvelope = {
        protocolVersion: AI_BRIDGE_PROTOCOL_VERSION,
        requestId: 'req-cas',
        docPath: 'docs/cas.md',
        actor: { kind: 'mcp-client', id: 'mcp:1' },
        mode: 'apply',
        baseDocRevision: 0,
        baseDocFingerprint: baseFp,
        op: { kind: 'patch_block', anchor: { headingPath: ['H'], blockFingerprint: targetFp }, markdown: 'New\n' }
      }
      const rejected = headless.executeStructuredWrite(envApply, {
        tree,
        history,
        docRevision: tree.version,
        idempotencyCache: cache
      })
      expect(rejected.status).toBe('rejected')
      expect(rejected.error?.code).toBe('CAS_DOC_MISMATCH')

      // Same requestId + same payload returns cached result
      const replay = headless.executeStructuredWrite(envApply, {
        tree,
        history,
        docRevision: tree.version,
        idempotencyCache: cache
      })
      expect(replay).toEqual(rejected)

      // Same requestId + different payload returns IDEMPOTENCY_CONFLICT
      const conflict = headless.executeStructuredWrite(
        {
          ...envApply,
          op: { kind: 'patch_block', anchor: { headingPath: ['H'], blockFingerprint: targetFp }, markdown: 'Different\n' }
        },
        { tree, history, docRevision: tree.version, idempotencyCache: cache }
      )
      expect(conflict.status).toBe('rejected')
      expect(conflict.error?.code).toBe('IDEMPOTENCY_CONFLICT')

      // stage mode with rev=0, live rev=2, fp matches -> rebased: true
      const staged = headless.executeStructuredWrite(
        { ...envApply, requestId: 'req-cas-stage', mode: 'stage' },
        {
          tree,
          history,
          docRevision: tree.version,
          idempotencyCache: cache,
          onStage: () => ({ proposalId: 'prop-rebased' })
        }
      )
      expect(staged.status).toBe('staged')
      expect(staged.rebased).toBe(true)
      expect(staged.proposalId).toBe('prop-rebased')

      // FORBIDDEN_ACTOR for mcp-client resolve_proposal(accept)
      const forbidden = headless.executeStructuredWrite(
        {
          ...envApply,
          requestId: 'req-accept-forbidden',
          op: { kind: 'resolve_proposal', proposalId: 'prop-rebased', decision: 'accept' }
        },
        { tree, history, docRevision: tree.version }
      )
      expect(forbidden.status).toBe('rejected')
      expect(forbidden.error?.code).toBe('FORBIDDEN_ACTOR')
    })

    it('degrades cross-block cursor neighborhood [startBlock-1, endBlock+1] and handles ImePendingQueue backpressure', async() => {
      expect(headless.isInCursorNeighborhood(2, 4, { startBlock: 1, endBlock: 1 })).toBe(true)
      expect(headless.isInCursorNeighborhood(2, 4, { startBlock: 5, endBlock: 6 })).toBe(true)
      expect(headless.isInCursorNeighborhood(2, 4, { startBlock: 0, endBlock: 0 })).toBe(false)
      expect(headless.isInCursorNeighborhood(2, 4, { startBlock: 6, endBlock: 6 })).toBe(false)

      const md = '# H\nB1\nB2\nB3\nB4\n'
      const tree = PieceBTree.fromText(md)
      const history = new TransactionHistory()
      const fp = headless.computeDocFingerprint(md)
      const b2Fp = headless.computeBlockFingerprint(BlockKind.Paragraph, 'B2\n')

      const resNeighbor = headless.executeStructuredWrite(
        {
          protocolVersion: AI_BRIDGE_PROTOCOL_VERSION,
          requestId: 'req-neighbor',
          docPath: 'docs/n.md',
          actor: { kind: 'mcp-client', id: 'mcp:1' },
          mode: 'apply',
          baseDocRevision: 0,
          baseDocFingerprint: fp,
          op: { kind: 'patch_block', anchor: { headingPath: ['H'], blockFingerprint: b2Fp }, markdown: 'B2!\n' }
        },
        {
          tree,
          history,
          docRevision: 0,
          selection: { startBlock: 1, endBlock: 1 }, // B1 is adjacent to B2 (index 2)
          onStage: () => ({ proposalId: 'prop-nbr' })
        }
      )
      expect(resNeighbor.status).toBe('staged')
      expect(resNeighbor.degradedReason).toBe('CURSOR_NEIGHBORHOOD')

      // IME dual-phase lock + queue cap 16 + microtask drain after onCommit AND onDeferredReflow
      const queue = new headless.ImePendingQueue<string>(AI_BRIDGE_IME_QUEUE_MAX)
      queue.onCompositionStart()
      queue.onReflowFreeze()
      expect(queue.isSuspended).toBe(true)

      for (let i = 0; i < AI_BRIDGE_IME_QUEUE_MAX; i++) {
        expect(queue.tryEnqueue(`item-${i}`).status).toBe('queued')
      }
      expect(queue.tryEnqueue('overflow')).toEqual({
        status: 'degrade_stage',
        degradedReason: 'IME_QUEUE_FULL'
      })

      const drained: string[] = []
      queue.onCommit()
      // Still frozen until onDeferredReflow completes
      expect(queue.isSuspended).toBe(true)
      queue.scheduleDrainIfReady((item) => drained.push(item))
      await runMicrotasks()
      expect(drained).toHaveLength(0)

      queue.onDeferredReflow()
      expect(queue.isSuspended).toBe(false)
      queue.scheduleDrainIfReady((item) => drained.push(item))
      await runMicrotasks()
      expect(drained).toHaveLength(AI_BRIDGE_IME_QUEUE_MAX)
      expect(drained[0]).toBe('item-0')
      expect(drained[15]).toBe('item-15')
    })

    it('enforces P0-5 TransactionHistory double-guard so AI/plugin origins never coalesce with user typing', () => {
      const tree = PieceBTree.fromText('')
      const history = new TransactionHistory({ defaultCoalesceWindowMs: 600 })

      history.apply(
        tree,
        { byteOffset: 0, deleteLength: 0, insertBytes: encoder.encode('a') },
        { origin: 'user', timestampMs: 100 }
      )
      history.apply(
        tree,
        { byteOffset: 1, deleteLength: 0, insertBytes: encoder.encode('b') },
        { origin: 'user', timestampMs: 200 }
      )
      expect(history.undoCount).toBe(1) // consecutive user edits coalesce

      // Even WITHOUT isolate: true, origin: 'ai-bridge' must NOT coalesce with 'user'
      history.apply(
        tree,
        { byteOffset: 2, deleteLength: 0, insertBytes: encoder.encode('X') },
        { origin: 'ai-bridge', undoGroupId: 'ug-1', undoLabel: 'AI edit', timestampMs: 250 }
      )
      expect(history.undoCount).toBe(2)

      // Subsequent user edit must NOT coalesce into the AI transaction either
      history.apply(
        tree,
        { byteOffset: 3, deleteLength: 0, insertBytes: encoder.encode('c') },
        { origin: 'user', timestampMs: 300 }
      )
      expect(history.undoCount).toBe(3)

      const undoUser = history.undo(tree)
      expect(undoUser?.origin).toBe('user')
      const undoAi = history.undo(tree)
      expect(undoAi?.origin).toBe('ai-bridge')
      expect(undoAi?.undoGroupId).toBe('ug-1')
      expect(undoAi?.undoLabel).toBe('AI edit')
      expect(tree.toText()).toBe('ab')

      // Plugin origin must also never coalesce with user edits
      history.apply(
        tree,
        { byteOffset: 2, deleteLength: 0, insertBytes: encoder.encode('P') },
        { origin: 'plugin', timestampMs: 220 }
      )
      expect(history.undoCount).toBe(2)

      // Multi-patch atomic AI transaction lands in 1 StoredTransaction and undoes in 1 step
      const countBefore = history.undoCount
      history.apply(
        tree,
        [
          { byteOffset: 0, deleteLength: 1, insertBytes: encoder.encode('A') },
          { byteOffset: 2, deleteLength: 1, insertBytes: encoder.encode('Q') }
        ],
        { isolate: true, origin: 'ai-bridge', undoGroupId: 'ug-multi', undoLabel: 'AI multi' }
      )
      expect(history.undoCount).toBe(countBefore + 1)
      expect(tree.toText()).toBe('AbQ')
      history.undo(tree)
      expect(tree.toText()).toBe('abP')
    })

    it('handles IdempotencyCache LRU eviction, TTL expiry, ANCHOR_AMBIGUOUS, and Setext patchSingleBlock', () => {
      let now = 1000
      const cache = new headless.IdempotencyCache({ maxEntries: 2, ttlMs: 100, now: () => now })
      const fpA: Sha256Digest = headless.sha256Digest('a')
      const stub = {
        requestId: 'r',
        status: 'applied' as const,
        docPath: 'd.md',
        docRevision: 1,
        docFingerprint: fpA
      }
      cache.record('d.md', 'r1', fpA, { ...stub, requestId: 'r1' })
      cache.record('d.md', 'r2', fpA, { ...stub, requestId: 'r2' })
      // Touch r1 so r2 becomes oldest
      expect(cache.lookup('d.md', 'r1', fpA).hit).toBe(true)
      cache.record('d.md', 'r3', fpA, { ...stub, requestId: 'r3' })
      expect(cache.size).toBe(2)
      expect(cache.lookup('d.md', 'r2', fpA).hit).toBe(false)
      expect(cache.lookup('d.md', 'r1', fpA).hit).toBe(true)

      now += 150
      expect(cache.lookup('d.md', 'r1', fpA).hit).toBe(false)

      // ANCHOR_AMBIGUOUS when duplicate blocks exist without prev/next disambiguation
      const dupMd = '# H\ndup\nsep\ndup\n'
      const dupTree = PieceBTree.fromText(dupMd)
      const dupHistory = new TransactionHistory()
      const dupFp = headless.computeBlockFingerprint(BlockKind.Paragraph, 'dup\n')
      const sepFp = headless.computeBlockFingerprint(BlockKind.Paragraph, 'sep\n')
      const amb = headless.executeStructuredWrite(
        {
          protocolVersion: AI_BRIDGE_PROTOCOL_VERSION,
          requestId: 'req-amb',
          docPath: 'docs/dup.md',
          actor: { kind: 'mcp-client', id: 'mcp:1' },
          mode: 'apply',
          baseDocRevision: 0,
          baseDocFingerprint: headless.computeDocFingerprint(dupMd),
          op: { kind: 'patch_block', anchor: { headingPath: ['H'], blockFingerprint: dupFp }, markdown: 'unique\n' }
        },
        { tree: dupTree, history: dupHistory, docRevision: 0 }
      )
      expect(amb.status).toBe('rejected')
      expect(amb.error?.code).toBe('ANCHOR_AMBIGUOUS')

      // Disambiguated by prevBlockFingerprint
      const disamb = headless.executeStructuredWrite(
        {
          protocolVersion: AI_BRIDGE_PROTOCOL_VERSION,
          requestId: 'req-disamb',
          docPath: 'docs/dup.md',
          actor: { kind: 'mcp-client', id: 'mcp:1' },
          mode: 'apply',
          baseDocRevision: 0,
          baseDocFingerprint: headless.computeDocFingerprint(dupMd),
          op: {
            kind: 'patch_block',
            anchor: { headingPath: ['H'], blockFingerprint: dupFp, prevBlockFingerprint: sepFp },
            markdown: 'second\n'
          }
        },
        { tree: dupTree, history: dupHistory, docRevision: 0 }
      )
      expect(disamb.status).toBe('applied')
      expect(dupTree.toText()).toBe('# H\ndup\nsep\nsecond\n')

      // OutlineIndex.patchSingleBlock keeps Setext underline folded after title edit
      const setextMd = 'OldTitle\n===\nbody\n'
      const sTree = PieceBTree.fromText(setextMd)
      const sScanner = new LazyBlockScanner()
      sScanner.scanInitialSync(sTree, sTree.byteLength + 1)
      const sOutline = new OutlineIndex()
      sOutline.rebuild(sScanner.index, sTree, sTree.version)
      expect(sOutline.count).toBe(1)

      const insertBytes = encoder.encode('NewTitle')
      sTree.replaceBytes(0, encoder.encode('OldTitle').byteLength, insertBytes)
      sScanner.rescanAfterEdit(sTree, { byteOffset: 0, deleteLength: encoder.encode('OldTitle').byteLength, insertBytes })
      expect(sOutline.patchSingleBlock(sScanner.index, sTree, 0, sTree.version)).toBe(true)
      expect(sOutline.count).toBe(1)
      expect(sOutline.getSnapshot()[0].content).toBe('NewTitle')
    })

    it('B-1: completes get_outline/read_section -> headingFingerprint -> replace_section/insert_after_heading loop for ATX and Setext headings', () => {
      const md = [
        'Setext Head',
        '===',
        'Setext body',
        '',
        '## ATX Head',
        'ATX body',
        ''
      ].join('\n')
      const tree = PieceBTree.fromText(md)
      const history = new TransactionHistory()

      const outline = headless.getOutlineFromDocument({
        path: 'docs/loop.md',
        source: 'live-editor',
        docRevision: tree.version,
        tree
      })
      const setextSec = outline.sections[0]
      const atxSec = outline.sections[1]

      // headingFingerprint uses hdg:v1:<lvl> (incl. Setext underline) while blockFingerprint keeps blk:v1:heading
      expect(setextSec.headingFingerprint).toBe(
        headless.computeHeadingFingerprint(1, 'Setext Head\n===\n')
      )
      expect(setextSec.blockFingerprint).toBe(
        headless.computeBlockFingerprint(BlockKind.Heading, 'Setext Head\n')
      )
      expect(setextSec.headingFingerprint).not.toBe(setextSec.blockFingerprint)

      const readSetext = headless.readSectionFromDocument({
        path: 'docs/loop.md',
        headingPath: setextSec.headingPath,
        source: 'live-editor',
        docRevision: tree.version,
        tree
      })
      expect(readSetext.section.headingFingerprint).toBe(setextSec.headingFingerprint)

      const resSetext = headless.executeStructuredWrite(
        {
          protocolVersion: AI_BRIDGE_PROTOCOL_VERSION,
          requestId: 'req-b1-setext-replace',
          docPath: 'docs/loop.md',
          actor: { kind: 'mcp-client', id: 'mcp:1' },
          mode: 'apply',
          baseDocRevision: tree.version,
          baseDocFingerprint: outline.docFingerprint,
          op: {
            kind: 'replace_section',
            headingPath: setextSec.headingPath,
            headingFingerprint: readSetext.section.headingFingerprint,
            markdown: 'Updated Setext\n'
          }
        },
        { tree, history, docRevision: tree.version }
      )
      expect(resSetext.status).toBe('applied')
      expect(tree.toText()).toBe('Setext Head\n===\nUpdated Setext\n## ATX Head\nATX body\n')

      const outline2 = headless.getOutlineFromDocument({
        path: 'docs/loop.md',
        source: 'live-editor',
        docRevision: tree.version,
        tree
      })
      const atxSec2 = outline2.sections[1]
      expect(atxSec2.headingFingerprint).toBe(atxSec.headingFingerprint)

      const resAtx = headless.executeStructuredWrite(
        {
          protocolVersion: AI_BRIDGE_PROTOCOL_VERSION,
          requestId: 'req-b1-atx-insert',
          docPath: 'docs/loop.md',
          actor: { kind: 'mcp-client', id: 'mcp:1' },
          mode: 'apply',
          baseDocRevision: tree.version,
          baseDocFingerprint: outline2.docFingerprint,
          op: {
            kind: 'insert_after_heading',
            headingPath: atxSec2.headingPath,
            headingFingerprint: atxSec2.headingFingerprint,
            position: 'start',
            markdown: 'Inserted ATX\n'
          }
        },
        { tree, history, docRevision: tree.version }
      )
      expect(resAtx.status).toBe('applied')
      expect(tree.toText()).toBe('Setext Head\n===\nUpdated Setext\n## ATX Head\nInserted ATX\nATX body\n')
    })

    it('B-2: scopes resolveBlockAnchor strictly to anchor.headingPath (and preamble when empty) to prevent cross-section edits', () => {
      const md = [
        'Preamble dup',
        '# Sec A',
        'Shared line',
        '# Sec B',
        'Shared line',
        ''
      ].join('\n')
      const tree = PieceBTree.fromText(md)
      const history = new TransactionHistory()
      const sharedFp = headless.computeBlockFingerprint(BlockKind.Paragraph, 'Shared line\n')
      const preambleFp = headless.computeBlockFingerprint(BlockKind.Paragraph, 'Preamble dup\n')

      // Targets Sec B uniquely even though Sec A has identical block text (and no prev/next hints)
      const resB = headless.executeStructuredWrite(
        {
          protocolVersion: AI_BRIDGE_PROTOCOL_VERSION,
          requestId: 'req-b2-sec-b',
          docPath: 'docs/scope.md',
          actor: { kind: 'mcp-client', id: 'mcp:1' },
          mode: 'apply',
          baseDocRevision: tree.version,
          baseDocFingerprint: headless.computeDocFingerprint(md),
          op: {
            kind: 'patch_block',
            anchor: { headingPath: ['Sec B'], blockFingerprint: sharedFp },
            markdown: 'Sec B updated\n'
          }
        },
        { tree, history, docRevision: tree.version }
      )
      expect(resB.status).toBe('applied')
      expect(tree.toText()).toBe('Preamble dup\n# Sec A\nShared line\n# Sec B\nSec B updated\n')

      // If Sec B no longer has 'Shared line', MUST NOT cross into Sec A even with stale blockIndexHint
      const resMiss = headless.executeStructuredWrite(
        {
          protocolVersion: AI_BRIDGE_PROTOCOL_VERSION,
          requestId: 'req-b2-no-cross',
          docPath: 'docs/scope.md',
          actor: { kind: 'mcp-client', id: 'mcp:1' },
          mode: 'apply',
          baseDocRevision: tree.version,
          baseDocFingerprint: headless.computeDocFingerprint(tree.toText()),
          op: {
            kind: 'patch_block',
            anchor: { headingPath: ['Sec B'], blockIndexHint: 2, blockFingerprint: sharedFp },
            markdown: 'WRONG SECTION\n'
          }
        },
        { tree, history, docRevision: tree.version }
      )
      expect(resMiss.status).toBe('rejected')
      expect(resMiss.error?.code).toBe('CAS_ANCHOR_MISMATCH')
      expect(tree.toText()).toContain('# Sec A\nShared line\n')

      // Empty headingPath matches preamble only, never body blocks under headings
      const resPreambleMiss = headless.executeStructuredWrite(
        {
          protocolVersion: AI_BRIDGE_PROTOCOL_VERSION,
          requestId: 'req-b2-preamble-miss',
          docPath: 'docs/scope.md',
          actor: { kind: 'mcp-client', id: 'mcp:1' },
          mode: 'apply',
          baseDocRevision: tree.version,
          baseDocFingerprint: headless.computeDocFingerprint(tree.toText()),
          op: {
            kind: 'patch_block',
            anchor: { headingPath: [], blockFingerprint: sharedFp },
            markdown: 'SHOULD FAIL\n'
          }
        },
        { tree, history, docRevision: tree.version }
      )
      expect(resPreambleMiss.status).toBe('rejected')
      expect(resPreambleMiss.error?.code).toBe('CAS_ANCHOR_MISMATCH')

      const resPreambleHit = headless.executeStructuredWrite(
        {
          protocolVersion: AI_BRIDGE_PROTOCOL_VERSION,
          requestId: 'req-b2-preamble-hit',
          docPath: 'docs/scope.md',
          actor: { kind: 'mcp-client', id: 'mcp:1' },
          mode: 'apply',
          baseDocRevision: tree.version,
          baseDocFingerprint: headless.computeDocFingerprint(tree.toText()),
          op: {
            kind: 'patch_block',
            anchor: { headingPath: [], blockFingerprint: preambleFp },
            markdown: 'Preamble updated\n'
          }
        },
        { tree, history, docRevision: tree.version }
      )
      expect(resPreambleHit.status).toBe('applied')
      expect(tree.toText()).toBe('Preamble updated\n# Sec A\nShared line\n# Sec B\nSec B updated\n')
    })

    it('B-3: does not cache queued_for_ime in IdempotencyCache and drains to apply or IME_CAS_DRIFT stage', async() => {
      // Case 1: IME suspend -> enqueue -> commit + deferredReflow -> drain actually writes to PieceBTree
      const md = '# H\nTarget\n'
      const tree = PieceBTree.fromText(md)
      const history = new TransactionHistory()
      const cache = new headless.IdempotencyCache()
      const queue = new headless.ImePendingQueue<StructuredWriteEnvelope>()

      queue.onCompositionStart()
      queue.onReflowFreeze()

      const env: StructuredWriteEnvelope = {
        protocolVersion: AI_BRIDGE_PROTOCOL_VERSION,
        requestId: 'req-b3-drain-apply',
        docPath: 'docs/ime.md',
        actor: { kind: 'mcp-client', id: 'mcp:1' },
        mode: 'apply',
        baseDocRevision: 0,
        baseDocFingerprint: headless.computeDocFingerprint(md),
        op: {
          kind: 'patch_block',
          anchor: {
            headingPath: ['H'],
            blockFingerprint: headless.computeBlockFingerprint(BlockKind.Paragraph, 'Target\n')
          },
          markdown: 'Applied after IME\n'
        }
      }

      const queuedRes = headless.executeStructuredWrite(env, {
        tree,
        history,
        docRevision: tree.version,
        idempotencyCache: cache,
        imeQueue: queue
      })
      expect(queuedRes.status).toBe('queued_for_ime')
      expect(cache.size).toBe(0)
      expect(tree.toText()).toBe(md)

      queue.onCommit()
      queue.onDeferredReflow()
      const drainResults = queue.drain((item) =>
        headless.executeStructuredWrite(item, {
          tree,
          history,
          docRevision: tree.version,
          idempotencyCache: cache,
          imeQueue: queue,
          fromImeDrain: true
        })
      )
      expect(drainResults).toHaveLength(1)
      expect(drainResults[0].status).toBe('applied')
      expect(tree.toText()).toBe('# H\nApplied after IME\n')
      expect(cache.size).toBe(1)

      // Replay after terminal applied state returns cached applied result idempotently
      const replay = headless.executeStructuredWrite(env, {
        tree,
        history,
        docRevision: tree.version,
        idempotencyCache: cache,
        imeQueue: queue
      })
      expect(replay.status).toBe('applied')

      // Case 2: User edit changes doc during IME -> drain degrades apply to stage(IME_CAS_DRIFT)
      const md2 = '# H\nAlpha\nBeta\n'
      const tree2 = PieceBTree.fromText(md2)
      const history2 = new TransactionHistory()
      const cache2 = new headless.IdempotencyCache()
      const queue2 = new headless.ImePendingQueue<StructuredWriteEnvelope>()

      queue2.onCompositionStart()
      queue2.onReflowFreeze()

      const env2: StructuredWriteEnvelope = {
        protocolVersion: AI_BRIDGE_PROTOCOL_VERSION,
        requestId: 'req-b3-drain-drift',
        docPath: 'docs/ime2.md',
        actor: { kind: 'mcp-client', id: 'mcp:1' },
        mode: 'apply',
        baseDocRevision: tree2.version,
        baseDocFingerprint: headless.computeDocFingerprint(md2),
        op: {
          kind: 'patch_block',
          anchor: {
            headingPath: ['H'],
            blockFingerprint: headless.computeBlockFingerprint(BlockKind.Paragraph, 'Beta\n')
          },
          markdown: 'Beta AI\n'
        }
      }

      expect(
        headless.executeStructuredWrite(env2, {
          tree: tree2,
          history: history2,
          docRevision: tree2.version,
          idempotencyCache: cache2,
          imeQueue: queue2
        }).status
      ).toBe('queued_for_ime')

      // Simulate user typing into Alpha during IME composition
      history2.apply(
        tree2,
        { byteOffset: 4, deleteLength: 5, insertBytes: encoder.encode('Alpha!') },
        { origin: 'user' }
      )
      queue2.onCommit()
      queue2.onDeferredReflow()

      const driftResults = queue2.drain((item) =>
        headless.executeStructuredWrite(item, {
          tree: tree2,
          history: history2,
          docRevision: tree2.version,
          idempotencyCache: cache2,
          imeQueue: queue2,
          fromImeDrain: true,
          onStage: () => ({ proposalId: 'prop-ime-drift' })
        })
      )
      expect(driftResults).toHaveLength(1)
      expect(driftResults[0]).toMatchObject({
        status: 'staged',
        rebased: true,
        degradedFromApply: true,
        degradedReason: 'IME_CAS_DRIFT',
        proposalId: 'prop-ime-drift'
      })
      expect(tree2.toText()).toBe('# H\nAlpha!\nBeta\n')
    })

    it('B-4: prepends EOL on replace_section(preserveHeading: true) for trailing empty section without trailing newline', () => {
      const md = '# Title'
      const tree = PieceBTree.fromText(md)
      const history = new TransactionHistory()
      const outline = headless.getOutlineFromDocument({
        path: 'docs/tail.md',
        source: 'live-editor',
        docRevision: tree.version,
        tree
      })

      const res = headless.executeStructuredWrite(
        {
          protocolVersion: AI_BRIDGE_PROTOCOL_VERSION,
          requestId: 'req-b4-tail',
          docPath: 'docs/tail.md',
          actor: { kind: 'mcp-client', id: 'mcp:1' },
          mode: 'apply',
          baseDocRevision: tree.version,
          baseDocFingerprint: outline.docFingerprint,
          op: {
            kind: 'replace_section',
            headingPath: ['Title'],
            headingFingerprint: headless.computeHeadingFingerprint(1, '# Title'),
            preserveHeading: true,
            markdown: 'Body\n'
          }
        },
        { tree, history, docRevision: tree.version }
      )
      expect(res.status).toBe('applied')
      expect(tree.toText()).toBe('# Title\nBody\n')
    })

    it('N-1: prioritizes CAS_DOC_MISMATCH over ANCHOR_AMBIGUOUS in apply mode when doc revision/fingerprint changed', () => {
      const md = '# H\ndup\ndup\n'
      const tree = PieceBTree.fromText(md)
      const history = new TransactionHistory()
      const baseFp = headless.computeDocFingerprint(md)

      history.apply(tree, { byteOffset: 0, deleteLength: 0, insertBytes: encoder.encode(' ') })
      history.undo(tree) // rev drifts to 2 while dup remains ambiguous

      const res = headless.executeStructuredWrite(
        {
          protocolVersion: AI_BRIDGE_PROTOCOL_VERSION,
          requestId: 'req-n1-cas-priority',
          docPath: 'docs/n1.md',
          actor: { kind: 'mcp-client', id: 'mcp:1' },
          mode: 'apply',
          baseDocRevision: 0,
          baseDocFingerprint: baseFp,
          op: {
            kind: 'patch_block',
            anchor: {
              headingPath: ['H'],
              blockFingerprint: headless.computeBlockFingerprint(BlockKind.Paragraph, 'dup\n')
            },
            markdown: 'fixed\n'
          }
        },
        { tree, history, docRevision: tree.version }
      )
      expect(res.status).toBe('rejected')
      expect(res.error?.code).toBe('CAS_DOC_MISMATCH')
    })
  })
})
