import {
  buildContextBundle,
  estimateTokensHeuristic,
  parseOutlineWithLines,
  sliceSections
} from '@inkiva/doc-core'
import { listSafeMarkdownFiles, readSafeDocText } from './security'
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
    description: 'Return heading outline with line ranges and token estimates for a Markdown file.',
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
    description: 'Read a specific heading section by id, slug, or title from a Markdown file.',
    inputSchema: {
      type: 'object',
      properties: {
        path: { type: 'string', description: 'Relative path to the Markdown file.' },
        heading: { type: 'string', description: 'Section id (L12:slug), slug, or heading title.' },
        includeSubsections: { type: 'boolean', description: 'Include nested subheadings (default true).' }
      },
      required: ['path', 'heading']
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
  }
]

export const executeMcpTool = async(
  rootDir: string,
  name: string,
  args: Record<string, unknown>,
  scopeOrOptions?: WorkspaceScope | WorkspaceScopeOptions
): Promise<unknown> => {
  switch (name) {
    case 'list_docs': {
      const prefix = typeof args.prefix === 'string' ? args.prefix.replace(/^\/+/, '') : ''
      const limit = typeof args.limit === 'number' && args.limit > 0 ? Math.floor(args.limit) : 200
      const docs = await listSafeMarkdownFiles(rootDir, scopeOrOptions)
      const filtered = prefix ? docs.filter((d) => d.relativePath.startsWith(prefix)) : docs
      return {
        root: '.',
        total: filtered.length,
        documents: filtered.slice(0, limit)
      }
    }

    case 'get_outline': {
      const docPath = String(args.path ?? '')
      const { relativePath, content } = await readSafeDocText(rootDir, docPath, scopeOrOptions)
      const sections = parseOutlineWithLines(content)
      const tokenEstimate = estimateTokensHeuristic(content)
      return {
        path: relativePath,
        totalTokens: tokenEstimate.tokens,
        sections
      }
    }

    case 'read_section': {
      const docPath = String(args.path ?? '')
      const heading = String(args.heading ?? '').trim()
      if (!heading) throw new Error('heading is required')
      const includeSubsections =
        typeof args.includeSubsections === 'boolean' ? args.includeSubsections : true

      const { relativePath, content } = await readSafeDocText(rootDir, docPath, scopeOrOptions)
      const outline = parseOutlineWithLines(content)
      const lower = heading.toLowerCase()
      const matched = outline.find(
        (sec) => sec.id === heading || sec.slug === lower || sec.title.toLowerCase() === lower
      )
      if (!matched) {
        throw new Error(`Heading not found in ${relativePath}: ${heading}`)
      }
      const sliced = sliceSections(content, [matched.id], { includeSubsections })
      return {
        path: relativePath,
        section: sliced[0] ?? null
      }
    }

    case 'search_docs': {
      const query = String(args.query ?? '').trim()
      if (!query) throw new Error('query is required')
      const limit = typeof args.limit === 'number' && args.limit > 0 ? Math.floor(args.limit) : 50
      const lowerQuery = query.toLowerCase()
      const docs = await listSafeMarkdownFiles(rootDir, scopeOrOptions)
      const matches: Array<{ path: string; line: number; preview: string }> = []

      for (const doc of docs) {
        if (matches.length >= limit) break
        try {
          const { content } = await readSafeDocText(rootDir, doc.relativePath, scopeOrOptions)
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
          const { relativePath, content } = await readSafeDocText(rootDir, p, scopeOrOptions)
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

    default:
      throw Object.assign(new Error(`Unknown tool: ${name}`), { code: -32601 })
  }
}
