import type {
  JsonCanvasDocument,
  JsonCanvasEdge,
  JsonCanvasNode,
  JsonCanvasNodeType,
  JsonCanvasParseResult,
  JsonCanvasSide
} from '../types/workspaceExt'

export const JSON_CANVAS_MAX_BYTES = 16 * 1024 * 1024

const FORBIDDEN_PROTO_KEY_RE = /"(?:__proto__|constructor|prototype)"\s*:/
const VALID_NODE_TYPES = new Set<JsonCanvasNodeType>(['text', 'file', 'link', 'group'])
const VALID_SIDES = new Set<JsonCanvasSide>(['top', 'right', 'bottom', 'left'])
const WINDOWS_DRIVE_RE = /^[a-zA-Z]:/

function isPlainRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value && typeof value === 'object' && !Array.isArray(value))
}

function hasForbiddenProtoKey(value: unknown): boolean {
  if (Array.isArray(value)) {
    return value.some(hasForbiddenProtoKey)
  }
  if (!isPlainRecord(value)) return false
  for (const key of Object.getOwnPropertyNames(value)) {
    if (key === '__proto__' || key === 'constructor' || key === 'prototype') {
      return true
    }
    if (hasForbiddenProtoKey(value[key])) {
      return true
    }
  }
  return false
}

export function isSafeCanvasFilePath(filePath: unknown): filePath is string {
  if (typeof filePath !== 'string' || !filePath.trim() || filePath.includes('\0')) {
    return false
  }
  const normalized = filePath.replace(/\\/g, '/').trim()
  if (normalized.startsWith('/') || WINDOWS_DRIVE_RE.test(normalized)) {
    return false
  }
  const segments = normalized.split('/')
  if (segments.some((seg) => seg === '..' || seg === '' || seg === '.')) {
    return false
  }
  return true
}

function isSafeLinkUrl(url: unknown): url is string {
  if (typeof url !== 'string' || !url.trim()) return false
  try {
    const parsed = new URL(url.trim())
    return parsed.protocol === 'http:' || parsed.protocol === 'https:'
  } catch {
    return false
  }
}

function validateAndCloneNode(raw: unknown): { ok: true; node: JsonCanvasNode } | { ok: false; errorCode: JsonCanvasParseResult['errorCode']; message: string } {
  if (!isPlainRecord(raw)) {
    return { ok: false, errorCode: 'INVALID_SCHEMA', message: 'Canvas node must be an object' }
  }
  if (
    typeof raw.id !== 'string' ||
    !raw.id.trim() ||
    typeof raw.type !== 'string' ||
    !VALID_NODE_TYPES.has(raw.type as JsonCanvasNodeType)
  ) {
    return { ok: false, errorCode: 'INVALID_SCHEMA', message: 'Canvas node requires valid id and type' }
  }
  if (
    typeof raw.x !== 'number' ||
    !Number.isFinite(raw.x) ||
    typeof raw.y !== 'number' ||
    !Number.isFinite(raw.y) ||
    typeof raw.width !== 'number' ||
    !Number.isFinite(raw.width) ||
    raw.width < 0 ||
    typeof raw.height !== 'number' ||
    !Number.isFinite(raw.height) ||
    raw.height < 0
  ) {
    return { ok: false, errorCode: 'INVALID_SCHEMA', message: 'Canvas node geometry must be finite numbers' }
  }

  const base = {
    id: raw.id,
    x: raw.x,
    y: raw.y,
    width: raw.width,
    height: raw.height,
    ...(typeof raw.color === 'string' ? { color: raw.color } : {})
  }

  switch (raw.type as JsonCanvasNodeType) {
    case 'text':
      if (typeof raw.text !== 'string') {
        return { ok: false, errorCode: 'INVALID_SCHEMA', message: 'Text node requires string text' }
      }
      return { ok: true, node: { ...base, type: 'text', text: raw.text } }
    case 'file':
      if (!isSafeCanvasFilePath(raw.file)) {
        return { ok: false, errorCode: 'PATH_ESCAPE', message: 'File node path must remain relative inside workspace' }
      }
      return {
        ok: true,
        node: {
          ...base,
          type: 'file',
          file: raw.file.replace(/\\/g, '/').trim(),
          ...(typeof raw.subpath === 'string' ? { subpath: raw.subpath } : {})
        }
      }
    case 'link':
      if (!isSafeLinkUrl(raw.url)) {
        return { ok: false, errorCode: 'INVALID_SCHEMA', message: 'Link node requires valid http/https url' }
      }
      return { ok: true, node: { ...base, type: 'link', url: raw.url.trim() } }
    case 'group':
      return {
        ok: true,
        node: {
          ...base,
          type: 'group',
          ...(typeof raw.label === 'string' ? { label: raw.label } : {}),
          ...(typeof raw.background === 'string' ? { background: raw.background } : {}),
          ...(raw.backgroundStyle === 'cover' ||
          raw.backgroundStyle === 'ratio' ||
          raw.backgroundStyle === 'repeat'
            ? { backgroundStyle: raw.backgroundStyle }
            : {})
        }
      }
  }
}

function validateAndCloneEdge(raw: unknown): JsonCanvasEdge | null {
  if (!isPlainRecord(raw)) return null
  if (
    typeof raw.id !== 'string' ||
    !raw.id.trim() ||
    typeof raw.fromNode !== 'string' ||
    !raw.fromNode.trim() ||
    typeof raw.toNode !== 'string' ||
    !raw.toNode.trim()
  ) {
    return null
  }
  const edge: JsonCanvasEdge = {
    id: raw.id,
    fromNode: raw.fromNode,
    toNode: raw.toNode
  }
  if (typeof raw.fromSide === 'string' && VALID_SIDES.has(raw.fromSide as JsonCanvasSide)) {
    edge.fromSide = raw.fromSide as JsonCanvasSide
  }
  if (typeof raw.toSide === 'string' && VALID_SIDES.has(raw.toSide as JsonCanvasSide)) {
    edge.toSide = raw.toSide as JsonCanvasSide
  }
  if (raw.fromEnd === 'none' || raw.fromEnd === 'arrow') edge.fromEnd = raw.fromEnd
  if (raw.toEnd === 'none' || raw.toEnd === 'arrow') edge.toEnd = raw.toEnd
  if (typeof raw.color === 'string') edge.color = raw.color
  if (typeof raw.label === 'string') edge.label = raw.label
  return edge
}

export function parseJsonCanvas(rawJson: string): JsonCanvasParseResult {
  if (typeof rawJson !== 'string') {
    return { ok: false, document: null, errorCode: 'INVALID_JSON', message: 'Canvas input must be text' }
  }
  if (Buffer.byteLength(rawJson, 'utf8') > JSON_CANVAS_MAX_BYTES) {
    return { ok: false, document: null, errorCode: 'SIZE_LIMIT', message: 'Canvas exceeds 16 MB limit' }
  }
  if (FORBIDDEN_PROTO_KEY_RE.test(rawJson)) {
    return {
      ok: false,
      document: null,
      errorCode: 'PROTOTYPE_POLLUTION',
      message: 'Canvas JSON contains forbidden prototype pollution key'
    }
  }

  let parsed: unknown
  try {
    parsed = JSON.parse(rawJson)
  } catch {
    return { ok: false, document: null, errorCode: 'INVALID_JSON', message: 'Malformed Canvas JSON' }
  }

  if (hasForbiddenProtoKey(parsed)) {
    return {
      ok: false,
      document: null,
      errorCode: 'PROTOTYPE_POLLUTION',
      message: 'Canvas JSON contains forbidden prototype pollution key'
    }
  }

  if (!isPlainRecord(parsed)) {
    return { ok: false, document: null, errorCode: 'INVALID_SCHEMA', message: 'Canvas root must be an object' }
  }

  const rawNodes = parsed.nodes === undefined ? [] : parsed.nodes
  const rawEdges = parsed.edges === undefined ? [] : parsed.edges
  if (!Array.isArray(rawNodes) || !Array.isArray(rawEdges)) {
    return { ok: false, document: null, errorCode: 'INVALID_SCHEMA', message: 'Canvas nodes and edges must be arrays' }
  }

  const nodes: JsonCanvasNode[] = []
  for (const rawNode of rawNodes) {
    const check = validateAndCloneNode(rawNode)
    if (!check.ok) {
      return { ok: false, document: null, errorCode: check.errorCode, message: check.message }
    }
    nodes.push(check.node)
  }

  const edges: JsonCanvasEdge[] = []
  for (const rawEdge of rawEdges) {
    const edge = validateAndCloneEdge(rawEdge)
    if (!edge) {
      return { ok: false, document: null, errorCode: 'INVALID_SCHEMA', message: 'Canvas edge missing required fields' }
    }
    edges.push(edge)
  }

  return { ok: true, document: { nodes, edges } }
}

export function serializeJsonCanvas(doc: JsonCanvasDocument): string {
  const normalized: JsonCanvasDocument = {
    nodes: [...doc.nodes].sort((a, b) => a.id.localeCompare(b.id)),
    edges: [...doc.edges].sort((a, b) => a.id.localeCompare(b.id))
  }
  return `${JSON.stringify(normalized, null, 2)}\n`
}

export function upsertCanvasNode(doc: JsonCanvasDocument, node: JsonCanvasNode): JsonCanvasDocument {
  if (node.type === 'file' && !isSafeCanvasFilePath(node.file)) {
    throw new Error('Canvas file node path must be relative within workspace')
  }
  const filtered = doc.nodes.filter((existing) => existing.id !== node.id)
  return {
    nodes: [...filtered, { ...node }],
    edges: [...doc.edges]
  }
}

export function removeCanvasNode(doc: JsonCanvasDocument, nodeId: string): JsonCanvasDocument {
  return {
    nodes: doc.nodes.filter((n) => n.id !== nodeId),
    edges: doc.edges.filter((e) => e.fromNode !== nodeId && e.toNode !== nodeId)
  }
}

export function upsertCanvasEdge(doc: JsonCanvasDocument, edge: JsonCanvasEdge): JsonCanvasDocument {
  const filtered = doc.edges.filter((existing) => existing.id !== edge.id)
  return {
    nodes: [...doc.nodes],
    edges: [...filtered, { ...edge }]
  }
}

export function removeCanvasEdge(doc: JsonCanvasDocument, edgeId: string): JsonCanvasDocument {
  return {
    nodes: [...doc.nodes],
    edges: doc.edges.filter((e) => e.id !== edgeId)
  }
}
