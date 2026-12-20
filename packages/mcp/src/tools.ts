import { buildContextBundle } from '@inkiva/doc-core'
import {
  AI_BRIDGE_PROTOCOL_VERSION,
  computeDocFingerprint,
  getOutlineFromMarkdown,
  readSectionFromMarkdown,
  type Sha256Digest,
  type StructuredWriteEnvelope,
  type StructuredWriteOp,
  type StructuredWriteResult
} from '@inkiva/inkivaya/headless'
import { BridgeOfflineError, type BridgeClient } from './bridgeClient'
import { listSafeMarkdownFiles, readSafeDocText, resolveSafeDocPath } from './security'
import type { WorkspaceScope, WorkspaceScopeOptions } from './scope'

export interface McpToolDefinition {
  name: string
  description: string
  inputSchema: {
    type: 'object'
    properties: Record<string, unknown>
    required?: string[]
  }
}

export interface ExecuteMcpToolOptions {
  readonly scope?: WorkspaceScope | WorkspaceScopeOptions
  readonly bridgeClient?: BridgeClient
  readonly clientId?: string
}

const ANCHOR_SCHEMA = {
  type: 'object',
  properties: {
    headingPath: { type: 'array', items: { type: 'string' } },
    blockIndexHint: { type: 'number' },
    blockFingerprint: { type: 'string' },
    prevBlockFingerprint: { type: 'string' },
    nextBlockFingerprint: { type: 'string' }
  },
  required: ['headingPath', 'blockFingerprint']
}

export const MCP_TOOLS: McpToolDefinition[] = [
  {
    name: 'list_docs',
    description: 'List readable Markdown documents under the workspace root (read-only).',
    inputSchema: {
      type: 'object',
      properties: {
        prefix: { type: 'string', description: 'Optional relative path prefix filter.' },
        limit: { type: 'number', description: 'Maximum number of documents to return.' }
      }
    }
  },
  {
    name: 'get_outline',
    description: 'Return anchored heading outline with docRevision, docFingerprint, headingPath, block/heading fingerprints, and line ranges.',
    inputSchema: {
      type: 'object',
      properties: {
        path: { type: 'string', description: 'Relative path to the Markdown file.' }
      },
      required: ['path']
    }
  },
  {
    name: 'read_section',
    description: 'Read a specific heading section by headingPath, id, slug, or title with optional block pagination.',
    inputSchema: {
      type: 'object',
      properties: {
        path: { type: 'string', description: 'Relative path to the Markdown file.' },
        heading: { type: 'string', description: 'Section id (L12:slug), slug, or heading title.' },
        headingPath: { type: 'array', items: { type: 'string' }, description: 'Exact heading path from get_outline.' },
        includeSubsections: { type: 'boolean', description: 'Include nested subheadings (default true).' },
        includeBlocks: { type: 'boolean', description: 'Return block descriptors with blockFingerprint (default false).' },
        blockOffset: { type: 'number', description: '0-based block offset for pagination.' },
        maxBlocks: { type: 'number', description: 'Maximum blocks to return (default 200, hard cap 500).' }
      },
      required: ['path']
    }
  },
  {
    name: 'search_docs',
    description: 'Search Markdown files under the workspace root for matching lines.',
    inputSchema: {
      type: 'object',
      properties: {
        query: { type: 'string', description: 'Case-insensitive search text.' },
        limit: { type: 'number', description: 'Maximum number of matching lines (default 50).' }
      },
      required: ['query']
    }
  },
  {
    name: 'build_context_bundle',
    description: 'Build a clean Markdown or XML context bundle from selected workspace files.',
    inputSchema: {
      type: 'object',
      properties: {
        paths: {
          type: 'array',
          items: { type: 'string' },
          description: 'Relative paths of Markdown files to bundle.'
        },
        format: { type: 'string', enum: ['markdown', 'xml'] },
        stripFrontmatter: { type: 'boolean' },
        stripHtmlComments: { type: 'boolean' },
        maxTokenBudget: { type: 'number' }
      },
      required: ['paths']
    }
  },
  {
    name: 'replace_section',
    description: 'Replace a heading section body via CAS-verified headingPath + headingFingerprint anchor (requires Inkiva desktop bridge).',
    inputSchema: {
      type: 'object',
      properties: {
        requestId: { type: 'string' },
        docPath: { type: 'string' },
        mode: { type: 'string', enum: ['apply', 'stage'] },
        baseDocRevision: { type: 'number' },
        baseDocFingerprint: { type: 'string' },
        headingPath: { type: 'array', items: { type: 'string' } },
        headingFingerprint: { type: 'string' },
        includeSubsections: { type: 'boolean' },
        preserveHeading: { type: 'boolean' },
        markdown: { type: 'string' }
      },
      required: ['docPath', 'baseDocRevision', 'baseDocFingerprint', 'headingPath', 'headingFingerprint', 'markdown']
    }
  },
  {
    name: 'insert_after_heading',
    description: 'Insert Markdown at the start or end of a heading section via CAS-verified anchor (requires Inkiva desktop bridge).',
    inputSchema: {
      type: 'object',
      properties: {
        requestId: { type: 'string' },
        docPath: { type: 'string' },
        mode: { type: 'string', enum: ['apply', 'stage'] },
        baseDocRevision: { type: 'number' },
        baseDocFingerprint: { type: 'string' },
        headingPath: { type: 'array', items: { type: 'string' } },
        headingFingerprint: { type: 'string' },
        position: { type: 'string', enum: ['start', 'end'] },
        markdown: { type: 'string' }
      },
      required: ['docPath', 'baseDocRevision', 'baseDocFingerprint', 'headingPath', 'headingFingerprint', 'position', 'markdown']
    }
  },
  {
    name: 'patch_block',
    description: 'Replace a single block via CAS-verified BlockAnchor (requires Inkiva desktop bridge).',
    inputSchema: {
      type: 'object',
      properties: {
        requestId: { type: 'string' },
        docPath: { type: 'string' },
        mode: { type: 'string', enum: ['apply', 'stage'] },
        baseDocRevision: { type: 'number' },
        baseDocFingerprint: { type: 'string' },
        anchor: ANCHOR_SCHEMA,
        markdown: { type: 'string' }
      },
      required: ['docPath', 'baseDocRevision', 'baseDocFingerprint', 'anchor', 'markdown']
    }
  },
  {
    name: 'insert_blocks',
    description: 'Insert blocks before or after a CAS-verified BlockAnchor (requires Inkiva desktop bridge).',
    inputSchema: {
      type: 'object',
      properties: {
        requestId: { type: 'string' },
        docPath: { type: 'string' },
        mode: { type: 'string', enum: ['apply', 'stage'] },
        baseDocRevision: { type: 'number' },
        baseDocFingerprint: { type: 'string' },
        anchor: { anyOf: [ANCHOR_SCHEMA, { type: 'null' }] },
        position: { type: 'string', enum: ['before', 'after'] },
        markdown: { type: 'string' }
      },
      required: ['docPath', 'baseDocRevision', 'baseDocFingerprint', 'position', 'markdown']
    }
  },
  {
    name: 'delete_block',
    description: 'Delete a single block via CAS-verified BlockAnchor (auto-degrades to stage for human review; requires Inkiva desktop bridge).',
    inputSchema: {
      type: 'object',
      properties: {
        requestId: { type: 'string' },
        docPath: { type: 'string' },
        mode: { type: 'string', enum: ['apply', 'stage'] },
        baseDocRevision: { type: 'number' },
        baseDocFingerprint: { type: 'string' },
        anchor: ANCHOR_SCHEMA
      },
      required: ['docPath', 'baseDocRevision', 'baseDocFingerprint', 'anchor']
    }
  },
  {
    name: 'list_proposals',
    description: 'List staged AI write proposals (requires Inkiva desktop bridge).',
    inputSchema: {
      type: 'object',
      properties: {
        path: { type: 'string', description: 'Optional relative document path filter.' }
      }
    }
  },
  {
    name: 'resolve_proposal',
    description: 'Reject or withdraw a proposal created by this MCP client (accept is forbidden for mcp-client).',
    inputSchema: {
      type: 'object',
      properties: {
        requestId: { type: 'string' },
        docPath: { type: 'string' },
        baseDocRevision: { type: 'number' },
        baseDocFingerprint: { type: 'string' },
        proposalId: { type: 'string' },
        decision: { type: 'string', enum: ['accept', 'reject', 'withdraw'] }
      },
      required: ['docPath', 'proposalId', 'decision']
    }
  }
]

function isStructuredErrorResult(value: unknown): value is StructuredWriteResult {
  return Boolean(
    value &&
    typeof value === 'object' &&
    (value as Partial<StructuredWriteResult>).status === 'rejected' &&
    (value as Partial<StructuredWriteResult>).error
  )
}

export class McpToolResultError extends Error {
  readonly payload: unknown

  constructor(payload: unknown) {
    const msg =
      payload && typeof payload === 'object' && 'error' in payload
        ? String((payload as { error?: { message?: string } }).error?.message ?? 'Tool failed')
        : 'Tool failed'
    super(msg)
    this.payload = payload
  }
}

function makeOfflineResult(docPath: string, requestId: string): StructuredWriteResult {
  return {
    requestId,
    status: 'rejected',
    docPath,
    docRevision: 0,
    docFingerprint: computeDocFingerprint(''),
    error: {
      code: 'BRIDGE_OFFLINE',
      message: 'Inkiva desktop bridge is offline; write tools require an active local bridge.'
    }
  }
}

function makeForbiddenActorResult(docPath: string, requestId: string, proposalId: string): StructuredWriteResult {
  return {
    requestId,
    status: 'rejected',
    docPath,
    docRevision: 0,
    docFingerprint: computeDocFingerprint(''),
    proposalId,
    error: {
      code: 'FORBIDDEN_ACTOR',
      message: 'mcp-client is forbidden from accepting proposals; only human-ui may accept.'
    }
  }
}

function makeEnvelope(
  args: Record<string, unknown>,
  op: StructuredWriteOp,
  clientId: string
): StructuredWriteEnvelope {
  const requestId =
    typeof args.requestId === 'string' && args.requestId.trim()
      ? args.requestId
      : `mcp_${Date.now()}_${Math.random().toString(16).slice(2, 10)}`
  return {
    protocolVersion: AI_BRIDGE_PROTOCOL_VERSION,
    requestId,
    docPath: String(args.docPath ?? args.path ?? ''),
    actor: { kind: 'mcp-client', id: clientId },
    mode: args.mode === 'stage' ? 'stage' : 'apply',
    baseDocRevision: typeof args.baseDocRevision === 'number' ? args.baseDocRevision : 0,
    baseDocFingerprint: String(args.baseDocFingerprint ?? computeDocFingerprint('')) as Sha256Digest,
    op
  }
}

function isScopeLike(
  value?: WorkspaceScope | WorkspaceScopeOptions | ExecuteMcpToolOptions
): value is WorkspaceScope | WorkspaceScopeOptions {
  if (!value) return false
  return !('bridgeClient' in value) && !('clientId' in value) && !('scope' in value)
}

export const executeMcpTool = async(
  rootDir: string,
  name: string,
  args: Record<string, unknown>,
  scopeOrOptions?: WorkspaceScope | WorkspaceScopeOptions | ExecuteMcpToolOptions
): Promise<unknown> => {
  const scope = isScopeLike(scopeOrOptions) ? scopeOrOptions : scopeOrOptions?.scope
  const bridgeClient = isScopeLike(scopeOrOptions) ? undefined : scopeOrOptions?.bridgeClient
  const clientId = (isScopeLike(scopeOrOptions) ? undefined : scopeOrOptions?.clientId) ?? 'mcp-default'

  switch (name) {
    case 'list_docs': {
      const prefix = typeof args.prefix === 'string' ? args.prefix.replace(/^\/+/, '') : ''
      const limit = typeof args.limit === 'number' && args.limit > 0 ? Math.floor(args.limit) : 200
      const docs = await listSafeMarkdownFiles(rootDir, scope)
      const filtered = prefix ? docs.filter((d) => d.relativePath.startsWith(prefix)) : docs
      return {
        root: '.',
        total: filtered.length,
        documents: filtered.slice(0, limit)
      }
    }

    case 'get_outline': {
      const docPath = String(args.path ?? '')
      const { relativePath } = await resolveSafeDocPath(rootDir, docPath, scope)
      if (bridgeClient) {
        try {
          return await bridgeClient.getOutline({ path: relativePath })
        } catch (err) {
          if (!(err instanceof BridgeOfflineError)) throw err
        }
      }
      const { content } = await readSafeDocText(rootDir, relativePath, scope)
      return getOutlineFromMarkdown({
        path: relativePath,
        markdown: content,
        source: 'disk-cold',
        docRevision: 0
      })
    }

    case 'read_section': {
      const docPath = String(args.path ?? '')
      const heading = typeof args.heading === 'string' ? args.heading.trim() : undefined
      const headingPath = Array.isArray(args.headingPath)
        ? args.headingPath.map((s) => String(s))
        : undefined
      if (!heading && (!headingPath || headingPath.length === 0)) {
        throw new Error('heading or headingPath is required')
      }
      const includeSubsections =
        typeof args.includeSubsections === 'boolean' ? args.includeSubsections : true
      const includeBlocks = typeof args.includeBlocks === 'boolean' ? args.includeBlocks : false
      const blockOffset = typeof args.blockOffset === 'number' ? args.blockOffset : undefined
      const maxBlocks = typeof args.maxBlocks === 'number' ? args.maxBlocks : undefined

      const { relativePath } = await resolveSafeDocPath(rootDir, docPath, scope)
      if (bridgeClient) {
        try {
          return await bridgeClient.readSection({
            path: relativePath,
            heading,
            headingPath,
            includeSubsections,
            includeBlocks,
            blockOffset,
            maxBlocks
          })
        } catch (err) {
          if (!(err instanceof BridgeOfflineError)) throw err
        }
      }
      const { content } = await readSafeDocText(rootDir, relativePath, scope)
      return readSectionFromMarkdown({
        path: relativePath,
        markdown: content,
        source: 'disk-cold',
        docRevision: 0,
        heading,
        headingPath,
        includeSubsections,
        includeBlocks,
        blockOffset,
        maxBlocks
      })
    }

    case 'search_docs': {
      const query = String(args.query ?? '').trim()
      if (!query) throw new Error('query is required')
      const limit = typeof args.limit === 'number' && args.limit > 0 ? Math.floor(args.limit) : 50
      const lowerQuery = query.toLowerCase()
      const docs = await listSafeMarkdownFiles(rootDir, scope)
      const matches: Array<{ path: string; line: number; preview: string }> = []

      for (const doc of docs) {
        if (matches.length >= limit) break
        try {
          const { content } = await readSafeDocText(rootDir, doc.relativePath, scope)
          const lines = content.replace(/\r\n?/g, '\n').split('\n')
          for (let i = 0; i < lines.length; i++) {
            if (lines[i].toLowerCase().includes(lowerQuery)) {
              matches.push({
                path: doc.relativePath,
                line: i + 1,
                preview: lines[i].trim().slice(0, 200)
              })
              if (matches.length >= limit) break
            }
          }
        } catch {
          continue
        }
      }

      return { query, matchCount: matches.length, matches }
    }

    case 'build_context_bundle': {
      const rawPaths = Array.isArray(args.paths) ? args.paths.map((p) => String(p)) : []
      if (rawPaths.length === 0) throw new Error('paths must be a non-empty array')

      const files = await Promise.all(
        rawPaths.map(async(p) => {
          const { relativePath, content } = await readSafeDocText(rootDir, p, scope)
          return { relativePath, content }
        })
      )
      const format = args.format === 'xml' ? 'xml' : 'markdown'
      const stripFrontmatter =
        typeof args.stripFrontmatter === 'boolean' ? args.stripFrontmatter : false
      const stripHtmlComments =
        typeof args.stripHtmlComments === 'boolean' ? args.stripHtmlComments : false
      const maxTokenBudget =
        typeof args.maxTokenBudget === 'number' && args.maxTokenBudget > 0
          ? args.maxTokenBudget
          : undefined

      return buildContextBundle(files, {
        format,
        stripFrontmatter,
        stripHtmlComments,
        maxTokenBudget
      })
    }

    case 'replace_section':
    case 'insert_after_heading':
    case 'patch_block':
    case 'insert_blocks':
    case 'delete_block': {
      const docPath = String(args.docPath ?? args.path ?? '')
      const reqId =
        typeof args.requestId === 'string' && args.requestId.trim()
          ? args.requestId
          : `mcp_${Date.now()}_${Math.random().toString(16).slice(2, 10)}`
      if (!bridgeClient) {
        throw new McpToolResultError(makeOfflineResult(docPath, reqId))
      }
      const { relativePath } = await resolveSafeDocPath(rootDir, docPath, scope)
      const op = buildWriteOp(name, args)
      const envelope = makeEnvelope({ ...args, docPath: relativePath, requestId: reqId }, op, clientId)
      try {
        const res = await bridgeClient.executeWrite(envelope)
        if (isStructuredErrorResult(res)) {
          throw new McpToolResultError(res)
        }
        return res
      } catch (err) {
        if (err instanceof BridgeOfflineError) {
          throw new McpToolResultError(makeOfflineResult(relativePath, reqId))
        }
        throw err
      }
    }

    case 'list_proposals': {
      const docPath = typeof args.path === 'string' ? args.path : undefined
      if (!bridgeClient) {
        throw new McpToolResultError(makeOfflineResult(docPath ?? '', `mcp_list_${Date.now()}`))
      }
      const safePath = docPath ? (await resolveSafeDocPath(rootDir, docPath, scope)).relativePath : undefined
      try {
        return await bridgeClient.listProposals({ ...(safePath ? { path: safePath } : {}) })
      } catch (err) {
        if (err instanceof BridgeOfflineError) {
          throw new McpToolResultError(makeOfflineResult(safePath ?? '', `mcp_list_${Date.now()}`))
        }
        throw err
      }
    }

    case 'resolve_proposal': {
      const docPath = String(args.docPath ?? args.path ?? '')
      const proposalId = String(args.proposalId ?? '')
      const decision = String(args.decision ?? '') as 'accept' | 'reject' | 'withdraw'
      const reqId =
        typeof args.requestId === 'string' && args.requestId.trim()
          ? args.requestId
          : `mcp_res_${Date.now()}`
      if (decision === 'accept') {
        throw new McpToolResultError(makeForbiddenActorResult(docPath, reqId, proposalId))
      }
      if (!bridgeClient) {
        throw new McpToolResultError(makeOfflineResult(docPath, reqId))
      }
      const { relativePath } = await resolveSafeDocPath(rootDir, docPath, scope)
      const envelope = makeEnvelope(
        { ...args, docPath: relativePath, requestId: reqId },
        { kind: 'resolve_proposal', proposalId, decision },
        clientId
      )
      try {
        const res = await bridgeClient.executeWrite(envelope)
        if (isStructuredErrorResult(res) && res.error?.code) {
          throw new McpToolResultError(res)
        }
        return res
      } catch (err) {
        if (err instanceof BridgeOfflineError) {
          throw new McpToolResultError(makeOfflineResult(relativePath, reqId))
        }
        throw err
      }
    }

    default:
      throw Object.assign(new Error(`Unknown tool: ${name}`), { code: -32601 })
  }
}

function buildWriteOp(
  name: 'replace_section' | 'insert_after_heading' | 'patch_block' | 'insert_blocks' | 'delete_block',
  args: Record<string, unknown>
): Exclude<StructuredWriteOp, { kind: 'resolve_proposal' }> {
  switch (name) {
    case 'replace_section':
      return {
        kind: 'replace_section',
        headingPath: Array.isArray(args.headingPath) ? args.headingPath.map(String) : [],
        headingFingerprint: String(args.headingFingerprint ?? '') as Sha256Digest,
        ...(typeof args.includeSubsections === 'boolean' ? { includeSubsections: args.includeSubsections } : {}),
        ...(typeof args.preserveHeading === 'boolean' ? { preserveHeading: args.preserveHeading } : {}),
        markdown: String(args.markdown ?? '')
      }
    case 'insert_after_heading':
      return {
        kind: 'insert_after_heading',
        headingPath: Array.isArray(args.headingPath) ? args.headingPath.map(String) : [],
        headingFingerprint: String(args.headingFingerprint ?? '') as Sha256Digest,
        position: args.position === 'start' ? 'start' : 'end',
        markdown: String(args.markdown ?? '')
      }
    case 'patch_block':
      return {
        kind: 'patch_block',
        anchor: args.anchor as Extract<StructuredWriteOp, { kind: 'patch_block' }>['anchor'],
        markdown: String(args.markdown ?? '')
      }
    case 'insert_blocks':
      return {
        kind: 'insert_blocks',
        anchor: (args.anchor ?? null) as Extract<StructuredWriteOp, { kind: 'insert_blocks' }>['anchor'],
        position: args.position === 'before' ? 'before' : 'after',
        markdown: String(args.markdown ?? '')
      }
    case 'delete_block':
      return {
        kind: 'delete_block',
        anchor: args.anchor as Extract<StructuredWriteOp, { kind: 'delete_block' }>['anchor']
      }
  }
}
