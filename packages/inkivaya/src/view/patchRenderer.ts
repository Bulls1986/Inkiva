import {
  type FlatTokenBuffer,
  TOKEN_STRIDE,
  TokenKind,
  unpackTokenFlags,
  unpackTokenKind
} from '../core/parser/flatTokens'
import { type DomBlockSlot, type DomElementLike, type DomFactoryLike, type DomTextLike } from './domPool'

export interface PatchMetrics {
  readonly usedReplaceData: boolean
  readonly replaceDataCalls: number
  readonly spanCreated: number
  readonly spanReused: number
  readonly spanReleased: number
}

function isTextNode(node: DomTextLike | DomElementLike): node is DomTextLike {
  return 'replaceData' in node
}

/**
 * Applies minimal common-prefix / common-suffix replaceData patch to a single Text node.
 */
function replaceTextDiff(textNode: DomTextLike, prev: string, next: string): boolean {
  if (prev === next) return false
  const prevLen = prev.length
  const nextLen = next.length
  const minLen = prevLen < nextLen ? prevLen : nextLen

  let prefix = 0
  while (prefix < minLen && prev.charCodeAt(prefix) === next.charCodeAt(prefix)) {
    prefix++
  }

  let prevTail = prevLen
  let nextTail = nextLen
  while (
    prevTail > prefix &&
    nextTail > prefix &&
    prev.charCodeAt(prevTail - 1) === next.charCodeAt(nextTail - 1)
  ) {
    prevTail--
    nextTail--
  }

  const delCount = prevTail - prefix
  const insText = next.slice(prefix, nextTail)
  textNode.replaceData(prefix, delCount, insText)
  return true
}

function isPoolableSpan(el: DomElementLike): boolean {
  if (el.tagName.toUpperCase() !== 'SPAN') return false
  if (el.getAttribute('data-inkivaya-image') !== null) return false
  if (el.getAttribute('contenteditable') === 'false') return false
  for (let i = 0; i < el.childNodes.length; i++) {
    if (!isTextNode(el.childNodes[i])) return false
  }
  return true
}

/**
 * Single text node in-place patch fast path (no HTML string assignment).
 */
export function patchPlainTextInPlace(
  slot: DomBlockSlot,
  prevText: string,
  nextText: string,
  factory: DomFactoryLike
): PatchMetrics {
  const first = slot.rootEl.firstChild
  if (first && isTextNode(first) && slot.rootEl.childNodes.length === 1) {
    const changed = replaceTextDiff(first, prevText, nextText)
    return {
      usedReplaceData: changed,
      replaceDataCalls: changed ? 1 : 0,
      spanCreated: 0,
      spanReused: 0,
      spanReleased: 0
    }
  }

  // Clear existing children back to pool if any
  let released = 0
  while (slot.rootEl.firstChild) {
    const child = slot.rootEl.firstChild
    slot.rootEl.removeChild(child)
    if (isTextNode(child)) {
      slot.textNodes.push(child)
    } else if (isPoolableSpan(child)) {
      slot.spanPool.push(child)
      released++
    }
  }

  let textNode = slot.textNodes.pop()
  if (textNode) {
    replaceTextDiff(textNode, textNode.data, nextText)
  } else {
    textNode = factory.createTextNode(nextText)
  }
  slot.rootEl.appendChild(textNode)
  return {
    usedReplaceData: false,
    replaceDataCalls: 0,
    spanCreated: 0,
    spanReused: 0,
    spanReleased: released
  }
}

function classForTokenKind(kind: TokenKind): string {
  switch (kind) {
    case TokenKind.Strong:
      return 'ink-strong'
    case TokenKind.Em:
      return 'ink-em'
    case TokenKind.Code:
      return 'ink-code'
    case TokenKind.Strike:
      return 'ink-strike'
    case TokenKind.Link:
      return 'ink-link'
    case TokenKind.Image:
      return 'ink-image'
    case TokenKind.Math:
      return 'ink-math'
    case TokenKind.SyntaxMark:
      return 'ink-mark'
    default:
      return 'ink-text'
  }
}

function tokenMetaEq(a: FlatTokenBuffer, ai: number, b: FlatTokenBuffer, bi: number): boolean {
  const ao = ai * TOKEN_STRIDE
  const bo = bi * TOKEN_STRIDE
  return a.data[ao] === b.data[bo]
}

function tokenTextEq(
  prevText: string,
  prevBuf: FlatTokenBuffer,
  pi: number,
  nextText: string,
  nextBuf: FlatTokenBuffer,
  ni: number
): boolean {
  const po = pi * TOKEN_STRIDE
  const no = ni * TOKEN_STRIDE
  const ps = prevBuf.data[po + 1]
  const pe = prevBuf.data[po + 2]
  const ns = nextBuf.data[no + 1]
  const ne = nextBuf.data[no + 2]
  if (pe - ps !== ne - ns) return false
  for (let k = 0; k < pe - ps; k++) {
    if (prevText.charCodeAt(ps + k) !== nextText.charCodeAt(ns + k)) return false
  }
  return true
}

function patchSpanContent(
  node: DomElementLike | DomTextLike,
  prevSlice: string,
  nextSlice: string,
  factory: DomFactoryLike
): boolean {
  if (isTextNode(node)) {
    return replaceTextDiff(node, prevSlice, nextSlice)
  }
  const inner = node.firstChild
  if (inner && isTextNode(inner)) {
    return replaceTextDiff(inner, prevSlice, nextSlice)
  }
  node.appendChild(factory.createTextNode(nextSlice))
  return false
}

/**
 * Local prefix/suffix diffing micro-patcher over flat Uint32Array token buffers.
 * Leaves untouched leading and trailing sibling DOM nodes strictly identical.
 * Strictly avoids HTML string reads or writes.
 */
export function patchBlockTokens(
  slot: DomBlockSlot,
  prevText: string,
  nextText: string,
  prevTokens: FlatTokenBuffer,
  nextTokens: FlatTokenBuffer,
  factory: DomFactoryLike
): PatchMetrics {
  const root = slot.rootEl
  const prevCount = prevTokens.count
  const nextCount = nextTokens.count
  const children = root.childNodes

  let replaceDataCalls = 0
  let spanCreated = 0
  let spanReused = 0
  let spanReleased = 0

  // Initial mount or mismatched DOM child count: rebuild from pooled nodes directly
  if (children.length !== prevCount) {
    while (root.firstChild) {
      const child = root.firstChild
      root.removeChild(child)
      if (isTextNode(child)) slot.textNodes.push(child)
      else if (isPoolableSpan(child)) {
        slot.spanPool.push(child)
        spanReleased++
      }
    }
    for (let i = 0; i < nextCount; i++) {
      const off = i * TOKEN_STRIDE
      const meta = nextTokens.data[off]
      const kind = unpackTokenKind(meta)
      const flags = unpackTokenFlags(meta)
      const slice = nextText.slice(nextTokens.data[off + 1], nextTokens.data[off + 2])
      if (kind === TokenKind.Text) {
        const tn = slot.textNodes.pop()
        if (tn) {
          replaceTextDiff(tn, tn.data, slice)
          root.appendChild(tn)
        } else {
          root.appendChild(factory.createTextNode(slice))
        }
      } else {
        let span = slot.spanPool.pop()
        if (span) {
          spanReused++
        } else {
          span = factory.createElement('span')
          spanCreated++
        }
        span.setAttribute('class', classForTokenKind(kind))
        span.setAttribute('data-tok-flags', String(flags))
        if (span.firstChild && isTextNode(span.firstChild)) {
          replaceTextDiff(span.firstChild, span.firstChild.data, slice)
        } else {
          const tn = slot.textNodes.pop() ?? factory.createTextNode(slice)
          if (tn.data !== slice) replaceTextDiff(tn, tn.data, slice)
          span.appendChild(tn)
        }
        root.appendChild(span)
      }
    }
    return {
      usedReplaceData: false,
      replaceDataCalls,
      spanCreated,
      spanReused,
      spanReleased
    }
  }

  // 1. Skip strictly unchanged leading prefix tokens (DOM node identity preserved!)
  let prefix = 0
  const minCount = prevCount < nextCount ? prevCount : nextCount
  while (
    prefix < minCount &&
    tokenMetaEq(prevTokens, prefix, nextTokens, prefix) &&
    tokenTextEq(prevText, prevTokens, prefix, nextText, nextTokens, prefix)
  ) {
    prefix++
  }

  // 2. Skip strictly unchanged trailing suffix tokens (DOM node identity preserved!)
  let prevTail = prevCount
  let nextTail = nextCount
  while (
    prevTail > prefix &&
    nextTail > prefix &&
    tokenMetaEq(prevTokens, prevTail - 1, nextTokens, nextTail - 1) &&
    tokenTextEq(prevText, prevTokens, prevTail - 1, nextText, nextTokens, nextTail - 1)
  ) {
    prevTail--
    nextTail--
  }

  // 3. Patch overlapping middle tokens in-place when token metadata matches (zero span creation!)
  const overlap = Math.min(prevTail - prefix, nextTail - prefix)
  let midStart = 0
  while (
    midStart < overlap &&
    tokenMetaEq(prevTokens, prefix + midStart, nextTokens, prefix + midStart)
  ) {
    const pi = prefix + midStart
    const ni = prefix + midStart
    const po = pi * TOKEN_STRIDE
    const no = ni * TOKEN_STRIDE
    const pSlice = prevText.slice(prevTokens.data[po + 1], prevTokens.data[po + 2])
    const nSlice = nextText.slice(nextTokens.data[no + 1], nextTokens.data[no + 2])
    const node = children[pi]
    if (patchSpanContent(node, pSlice, nSlice, factory)) {
      replaceDataCalls++
    }
    midStart++
  }

  // Fast exit when only text contents inside existing tokens changed
  if (prefix + midStart === prevTail && prefix + midStart === nextTail) {
    return {
      usedReplaceData: replaceDataCalls > 0,
      replaceDataCalls,
      spanCreated,
      spanReused,
      spanReleased
    }
  }

  // 4. Replace remaining mismatched middle window using pooled spans/text nodes
  const removeFrom = prefix + midStart
  const removeCount = prevTail - removeFrom
  const refNode = prevTail < children.length ? children[prevTail] : null

  for (let i = 0; i < removeCount; i++) {
    const oldChild = children[removeFrom]
    root.removeChild(oldChild)
    if (isTextNode(oldChild)) {
      slot.textNodes.push(oldChild)
    } else if (isPoolableSpan(oldChild)) {
      slot.spanPool.push(oldChild)
      spanReleased++
    }
  }

  for (let ni = removeFrom; ni < nextTail; ni++) {
    const no = ni * TOKEN_STRIDE
    const meta = nextTokens.data[no]
    const kind = unpackTokenKind(meta)
    const flags = unpackTokenFlags(meta)
    const slice = nextText.slice(nextTokens.data[no + 1], nextTokens.data[no + 2])
    if (kind === TokenKind.Text) {
      let tn = slot.textNodes.pop()
      if (tn) {
        if (replaceTextDiff(tn, tn.data, slice)) replaceDataCalls++
      } else {
        tn = factory.createTextNode(slice)
      }
      root.insertBefore(tn, refNode)
    } else {
      let span = slot.spanPool.pop()
      if (span) {
        spanReused++
      } else {
        span = factory.createElement('span')
        spanCreated++
      }
      span.setAttribute('class', classForTokenKind(kind))
      span.setAttribute('data-tok-flags', String(flags))
      if (span.firstChild && isTextNode(span.firstChild)) {
        if (replaceTextDiff(span.firstChild, span.firstChild.data, slice)) replaceDataCalls++
      } else {
        const tn = slot.textNodes.pop() ?? factory.createTextNode(slice)
        if (tn.data !== slice && replaceTextDiff(tn, tn.data, slice)) replaceDataCalls++
        span.appendChild(tn)
      }
      root.insertBefore(span, refNode)
    }
  }

  return {
    usedReplaceData: replaceDataCalls > 0,
    replaceDataCalls,
    spanCreated,
    spanReused,
    spanReleased
  }
}
