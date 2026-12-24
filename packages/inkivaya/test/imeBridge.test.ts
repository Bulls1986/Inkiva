import { describe, it, expect } from 'vitest'
import { ImeBridge, type ImeCommitEvent } from '../src/view/imeBridge'
import { type DomElementLike, type DomTextLike } from '../src/view/domPool'

function createAttrOnlyRoot(): DomElementLike {
  const attrs = new Map<string, string>()
  return {
    tagName: 'DIV',
    textContent: null,
    firstChild: null,
    childNodes: [] as ArrayLike<DomTextLike | DomElementLike>,
    setAttribute: (k, v) => {
      attrs.set(k, v)
    },
    getAttribute: (k) => attrs.get(k) ?? null,
    removeAttribute: (k) => {
      attrs.delete(k)
    },
    appendChild: (c) => c,
    insertBefore: (n) => n,
    removeChild: (c) => c
  }
}

describe('ImeBridge (EditContext primary + plaintext-only fallback + two-phase freeze lock)', () => {
  it('freezes block reflow during CJK composition and commits atomically with zero dropped chars', () => {
    const root = createAttrOnlyRoot()
    let caret = 4
    const commits: ImeCommitEvent[] = []
    let reflowCount = 0
    const preedits: string[] = []

    const bridge = new ImeBridge(
      {
        getCaretUtf16: () => caret,
        onPreedit: (text) => preedits.push(text),
        onCommit: (ev) => {
          commits.push(ev)
          caret = ev.nextCaretUtf16
        },
        onDeferredReflow: () => {
          reflowCount++
        }
      },
      { mode: 'plaintext-only', rootEl: root }
    )

    expect(bridge.mode).toBe('plaintext-only')
    expect(root.getAttribute('data-composing')).toBe('false')

    bridge.handleCompositionStart(4)
    expect(bridge.isComposing).toBe(true)
    expect(bridge.isReflowFrozen).toBe(true)
    expect(root.getAttribute('data-composing')).toBe('true')

    // Rapid pinyin candidate updates MUST freeze structural reflow
    bridge.handleCompositionUpdate('n', 1, 1)
    bridge.handleCompositionUpdate('ni', 2, 2)
    bridge.handleCompositionUpdate('nihao', 5, 5)
    expect(bridge.requestStructuralReflow()).toBe(false)
    expect(reflowCount).toBe(0)
    expect(commits).toHaveLength(0)
    expect(preedits).toEqual(['n', 'ni', 'nihao'])

    // Atomic commit releases freeze lock and triggers deferred reflow ONCE
    const ev = bridge.handleCompositionEnd('你好世界')
    expect(ev.anchorUtf16).toBe(4)
    expect(ev.text).toBe('你好世界')
    expect(ev.nextCaretUtf16).toBe(8)
    expect(caret).toBe(8)
    expect(bridge.isComposing).toBe(false)
    expect(bridge.isReflowFrozen).toBe(false)
    expect(root.getAttribute('data-composing')).toBe('false')
    expect(reflowCount).toBe(1)
    expect(commits).toHaveLength(1)
  })

  it('supports EditContext primary path textupdate without ghost characters or caret drift', () => {
    const root = createAttrOnlyRoot()
    let caret = 10
    const commits: ImeCommitEvent[] = []

    const bridge = new ImeBridge(
      {
        getCaretUtf16: () => caret,
        onCommit: (ev) => {
          commits.push(ev)
          caret = ev.nextCaretUtf16
        }
      },
      { mode: 'edit-context', rootEl: root }
    )

    expect(bridge.mode).toBe('edit-context')
    const ev1 = bridge.handleEditContextTextUpdate(10, 10, 'zhong', 15)
    expect(ev1).not.toBeNull()
    expect(caret).toBe(15)

    // Replace preedit 'zhong' with final Hanzi '中文'
    const ev2 = bridge.handleEditContextTextUpdate(10, 15, '中文', 12)
    expect(ev2).not.toBeNull()
    expect(ev2?.anchorUtf16).toBe(10)
    expect(ev2?.deleteLength).toBe(5)
    expect(ev2?.text).toBe('中文')
    expect(caret).toBe(12)
    expect(commits).toHaveLength(2)
  })

  it('replaces forward and backward non-collapsed selection on plaintext-only composition commit', () => {
    const root = createAttrOnlyRoot()
    let selection = { start: 6, end: 11 }
    const commits: ImeCommitEvent[] = []

    const bridge = new ImeBridge(
      {
        getCaretUtf16: () => selection.end,
        getSelectionRangeUtf16: () => selection,
        onCommit: (ev) => {
          commits.push(ev)
          selection = { start: ev.nextCaretUtf16, end: ev.nextCaretUtf16 }
        }
      },
      { mode: 'plaintext-only', rootEl: root }
    )

    bridge.handleCompositionStart()
    bridge.handleCompositionUpdate('nihao', 5, 5)
    const ev1 = bridge.handleCompositionEnd('你好')
    expect(ev1.anchorUtf16).toBe(6)
    expect(ev1.deleteLength).toBe(5)
    expect(ev1.text).toBe('你好')
    expect(ev1.nextCaretUtf16).toBe(8)

    // Backward selection (anchor > focus)
    selection = { start: 11, end: 6 }
    bridge.handleCompositionStart()
    const ev2 = bridge.handleCompositionEnd('世界')
    expect(ev2.anchorUtf16).toBe(6)
    expect(ev2.deleteLength).toBe(5)
    expect(ev2.text).toBe('世界')
    expect(ev2.nextCaretUtf16).toBe(8)
    expect(commits).toHaveLength(2)
  })
})
