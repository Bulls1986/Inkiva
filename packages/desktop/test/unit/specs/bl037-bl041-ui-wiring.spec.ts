import fs from 'node:fs/promises'
import { readFileSync } from 'node:fs'
import path from 'node:path'
import vm from 'node:vm'
import { parse } from 'vue/compiler-sfc'
import ts from 'typescript'
import { describe, expect, it } from 'vitest'
import { estimateTokensHeuristic, formatPathLineRef } from '@inkiva/doc-core'
import { createContentPipelineRegistry } from '@/services/contracts'
import {
  cleanAiPasteMarkdown,
  computeAiPasteCleanedMarkdown,
  registerAiPasteCleaner
} from '@/services/paste'

function loadParseLineColumnInput(): (
  raw: string,
  maxLine: number
) => { ok: true; value: { line: number; column: number } } | { ok: false; reason: string } {
  const sfcPath = path.resolve(
    import.meta.dirname,
    '../../../src/renderer/src/components/editorWithTabs/GotoLineDialog.vue'
  )
  const src = readFileSync(sfcPath, 'utf8')
  const { descriptor } = parse(src)
  const tsCode = descriptor.script?.content ?? ''
  const jsCode = ts.transpileModule(tsCode, {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 }
  }).outputText
  const mod = { exports: {} as Record<string, unknown> }
  vm.runInNewContext(jsCode, { exports: mod.exports, module: mod })
  return mod.exports.parseLineColumnInput as ReturnType<typeof loadParseLineColumnInput>
}

const parseLineColumnInput = loadParseLineColumnInput()

describe('BL-037 & BL-041: StatusBar token estimator, GotoLine, and AI paste UI wiring', () => {
  it('estimates tokens offline and formats relative path:line reference', () => {
    const md = '# Title\n\nThis is a concise Markdown document for AI context budgeting.\n'
    const result = estimateTokensHeuristic(md)
    expect(result.tokens).toBeGreaterThan(0)
    expect(formatPathLineRef('docs/spec.md', 42)).toBe('docs/spec.md:L42')
  })

  it('parses valid line and line:column inputs and rejects out-of-range or invalid formats', () => {
    expect(parseLineColumnInput('42', 100)).toEqual({ ok: true, value: { line: 42, column: 1 } })
    expect(parseLineColumnInput(' 42:8 ', 100)).toEqual({ ok: true, value: { line: 42, column: 8 } })
    expect(parseLineColumnInput('101', 100)).toEqual({ ok: false, reason: 'range' })
    expect(parseLineColumnInput('0', 100)).toEqual({ ok: false, reason: 'range' })
    expect(parseLineColumnInput('abc', 100)).toEqual({ ok: false, reason: 'format' })
    expect(parseLineColumnInput('   ', 100)).toEqual({ ok: false, reason: 'empty' })
  })

  it('triggers AI paste cleaner only when changed === true and respects CJK punctuation & leading-pipe table guard', () => {
    const registry = createContentPipelineRegistry()
    const dispose = registerAiPasteCleaner(registry)

    const noisy = '这是测试结论 [1]。\n公式 \\( x + y \\) 保持清晰。'
    const resNoisy = registry.runPastePreprocessors({ rawText: noisy, mode: 'wysiwyg' })
    expect(resNoisy.changed).toBe(true)
    expect(resNoisy.transformed).toBe('这是测试结论。\n公式 $x + y$ 保持清晰。')

    const clean = 'Just plain markdown text without AI artifacts.'
    const resClean = registry.runPastePreprocessors({ rawText: clean, mode: 'wysiwyg' })
    expect(resClean.changed).toBe(false)
    expect(resClean.transformed).toBe(clean)

    const pipeNoLeading = 'A | B\n--- | ---\n1 | 2'
    const resPipe = cleanAiPasteMarkdown(pipeNoLeading)
    expect(resPipe.changed).toBe(false)
    expect(resPipe.transformed).toBe(pipeNoLeading)

    dispose()
  })

  it('verifies EditorStatusBar, editor.vue, and AiPasteCleanToast follow non-blocking & 600ms+idle/8s contracts', async() => {
    const rendererRoot = path.resolve(import.meta.dirname, '../../../src/renderer/src')
    const statusBarSrc = await fs.readFile(
      path.join(rendererRoot, 'components/statusBar/EditorStatusBar.vue'),
      'utf8'
    )
    const editorSrc = await fs.readFile(
      path.join(rendererRoot, 'components/editorWithTabs/editor.vue'),
      'utf8'
    )
    const toastSrc = await fs.readFile(
      path.join(rendererRoot, 'components/editorWithTabs/AiPasteCleanToast.vue'),
      'utf8'
    )
    const gotoLineSrc = await fs.readFile(
      path.join(rendererRoot, 'components/editorWithTabs/GotoLineDialog.vue'),
      'utf8'
    )

    expect(statusBarSrc).toContain('estimateTokensHeuristic')
    expect(statusBarSrc).toContain('formatPathLineRef')
    expect(statusBarSrc).toContain('TOKEN_ESTIMATE_DEBOUNCE_MS = 600')
    expect(statusBarSrc).toContain('TOKEN_CACHE_MAX_ENTRIES = 16')
    expect(statusBarSrc).toContain('MAX_IDLE_DEFERS = 8')
    expect(statusBarSrc).toContain('isUnmounted')
    expect(statusBarSrc).toContain('getMarkdownFingerprint')
    expect(statusBarSrc).toContain('tokenEstimateCache')
    expect(statusBarSrc).toContain('tokenEstimateCache.clear()')
    expect(statusBarSrc).toContain('cached.fingerprint === fingerprint')
    expect(statusBarSrc).toContain('requestIdleCallback')
    expect(statusBarSrc).toContain('timeRemaining')
    expect(statusBarSrc).toContain("flush: 'post'")
    expect(statusBarSrc).toContain('cancelIdleCallback')
    expect(statusBarSrc).toContain('clearScheduledTokenEstimate')

    expect(editorSrc).toContain('defineAsyncComponent')
    expect(editorSrc).toContain('v-if="gotoLineVisible"')
    expect(editorSrc).toContain('v-if="aiPasteToast.visible"')

    expect(editorSrc).toContain('handlePassiveAiPasteCheck')
    expect(editorSrc).toContain("addEventListener('paste', handlePassiveAiPasteCheck, true)")
    expect(editorSrc).toContain("removeEventListener('paste', handlePassiveAiPasteCheck, true)")
    expect(editorSrc).toContain('applyHostMarkdown(host, muya, nextMd)')
    expect(editorSrc).toContain('muya.undo()')
    expect(editorSrc).toContain('host?.undo()')
    expect(editorSrc).toContain('if (!gotoLineVisible.value) return 1')
    expect(editorSrc).toContain('queueMicrotask')
    expect(editorSrc).toContain('edit.goto-line')

    expect(toastSrc).toContain('8000')
    expect(toastSrc).toContain('mouseenter')
    expect(toastSrc).toContain('mouseleave')

    expect(gotoLineSrc).toContain('immediate: true')
  })

  it('replaces pasted text with LF normalization and falls back to common prefix/suffix diff on Muya re-serialization', () => {
    const rawCrlf = '结论 [1]。\r\n公式 \\( a + b \\)'
    const normalizedRaw = rawCrlf.replace(/\r\n?/g, '\n')
    const cleaned = cleanAiPasteMarkdown(normalizedRaw).transformed
    expect(cleaned).toBe('结论。\n公式 $a + b$')

    // Direct LF match inside editor markdown
    const directRes = computeAiPasteCleanedMarkdown({
      beforePasteMarkdown: '# Doc\n\n',
      currentMarkdown: '# Doc\n\n结论 [1]。\n公式 \\( a + b \\)\n\nTail',
      normalizedRawText: normalizedRaw,
      cleanedText: cleaned
    })
    expect(directRes).toBe('# Doc\n\n结论。\n公式 $a + b$\n\nTail')

    // Fallback when Muya re-serializes pasted blocks (exact rawText not found)
    const fallbackRes = computeAiPasteCleanedMarkdown({
      beforePasteMarkdown: '# Doc\n\nTail',
      currentMarkdown: '# Doc\n\n结论 [1]。\n\n公式 \\(a + b\\)\n\nTail',
      normalizedRawText: normalizedRaw,
      cleanedText: cleaned
    })
    expect(fallbackRes).toBe('# Doc\n\n结论。\n公式 $a + b$\n\nTail')
  })
})
