import { describe, expect, it } from 'vitest'
import { createContentPipelineRegistry } from '@/services/contracts'
import {
  AI_PASTE_CLEANER_PLUGIN_ID,
  cleanAiPasteMarkdown,
  createAiPastePreprocessor,
  registerAiPasteCleaner
} from '@/services/paste'

describe('BL-041: AI paste cleaner engine & plugin', () => {
  describe('Code protection (highest priority)', () => {
    it('preserves nested fenced code blocks and tilde fences verbatim', () => {
      const raw = [
        '````markdown',
        '```ts',
        'const x\u00A0=\u200B "hello [1] \\(a\\)";',
        '【1†source】',
        '```',
        '````',
        '',
        '~~~text',
        '\uFEFF| a | b',
        '',
        '| 1 | 2',
        '~~~'
      ].join('\n')

      const res = cleanAiPasteMarkdown(raw)
      expect(res.changed).toBe(false)
      expect(res.transformed).toBe(raw)
      expect(res.appliedRules).toEqual([])
    })

    it('preserves multi-backtick inline code spans verbatim and treats unclosed backticks as normal text', () => {
      const raw = [
        'Use `` `arr[1]` and \\(x\\) and \u00A0 `` in code.',
        'Unclosed `backtick still cleans \\[x\\] here.'
      ].join('\n')

      const res = cleanAiPasteMarkdown(raw)
      expect(res.changed).toBe(true)
      expect(res.transformed).toContain('`` `arr[1]` and \\(x\\) and \u00A0 ``')
      expect(res.transformed).toContain('Unclosed `backtick still cleans $$x$$ here.')
    })

    it('treats backtick fence with backtick in info string as non-fence per CommonMark', () => {
      const raw = '```foo`bar\nHere is \\(x\\) [1].'
      const res = cleanAiPasteMarkdown(raw)
      expect(res.changed).toBe(true)
      expect(res.transformed).toBe('```foo`bar\nHere is $x$.')
    })
  })

  describe('Rule 1: normalize-invisible-whitespace', () => {
    it('strips BOM and zero-width chars and normalizes NBSP outside code', () => {
      const raw = '\uFEFFHello\u200B\u200C\u200D\u2060\u00A0world!\n`keep\u00A0\u200Bhere`'
      const res = cleanAiPasteMarkdown(raw)
      expect(res.changed).toBe(true)
      expect(res.appliedRules).toEqual(['normalize-invisible-whitespace'])
      expect(res.transformed).toBe('Hello world!\n`keep\u00A0\u200Bhere`')
    })
  })

  describe('Rule 2: convert-latex-delimiters', () => {
    it('converts paired \\(...\\) and \\[...\\] without touching currency, escaped delimiters, or unclosed delimiters', () => {
      const raw = [
        'Inline \\( x + y \\) and block:',
        '\\[ E = mc^2 \\]',
        'Price is $100 or $50 - $60, escaped \\\\(keep\\\\), unclosed \\(not math.'
      ].join('\n')

      const res = cleanAiPasteMarkdown(raw)
      expect(res.changed).toBe(true)
      expect(res.appliedRules).toEqual(['convert-latex-delimiters'])
      expect(res.transformed).toBe(
        [
          'Inline $x + y$ and block:',
          '$$\nE = mc^2\n$$',
          'Price is $100 or $50 - $60, escaped \\\\(keep\\\\), unclosed \\(not math.'
        ].join('\n')
      )
    })
  })

  describe('Rule 3: repair-broken-table', () => {
    it('collapses blank lines between table rows and appends missing trailing pipe when column count matches', () => {
      const raw = [
        '| Name | Role |',
        '',
        '| --- | --- |',
        '',
        '| Alice | Eng',
        '',
        '| Bob | PM |',
        '',
        'Prose with a | pipe and missing end'
      ].join('\n')

      const res = cleanAiPasteMarkdown(raw)
      expect(res.changed).toBe(true)
      expect(res.appliedRules).toEqual(['repair-broken-table'])
      expect(res.transformed).toBe(
        [
          '| Name | Role |',
          '| --- | --- |',
          '| Alice | Eng |',
          '| Bob | PM |',
          '',
          'Prose with a | pipe and missing end'
        ].join('\n')
      )
    })

    it('leaves ambiguous rows and non-table pipes untouched', () => {
      const raw = [
        '| A | B |',
        '| --- | --- |',
        '| only-one-cell',
        '',
        'foo | bar'
      ].join('\n')

      const res = cleanAiPasteMarkdown(raw)
      expect(res.changed).toBe(false)
      expect(res.transformed).toBe(raw)
    })
  })

  describe('Rule 4: strip-ai-citations', () => {
    it('strips OpenAI/ChatGPT tokens and bare numeric citations while preserving arr[1], [^1], [1](url), [1]: url, and math a[1]', () => {
      const raw = [
        'AI says this is true\uE200cite\uE202turn0search1\uE201.',
        'Also citeturn1view2 and 【12:1†spec.md】 and bare [2] and [3][4].',
        'Keep arr[1], footnote[^1], link [5](https://example.com), ref [6][docs], math $a[1] + b[2]$, and defined [7].',
        '',
        '[7]: https://example.com/defined',
        '[docs]: https://example.com/docs'
      ].join('\n')

      const res = cleanAiPasteMarkdown(raw)
      expect(res.changed).toBe(true)
      expect(res.appliedRules).toEqual(['strip-ai-citations'])
      expect(res.transformed).toBe(
        [
          'AI says this is true.',
          'Also and and bare and.',
          'Keep arr[1], footnote[^1], link [5](https://example.com), ref [6][docs], math $a[1] + b[2]$, and defined [7].',
          '',
          '[7]: https://example.com/defined',
          '[docs]: https://example.com/docs'
        ].join('\n')
      )
    })
  })

  describe('Idempotency & performance', () => {
    it('is strictly idempotent across all rules combined', () => {
      const raw = [
        '\uFEFF# Summary [1]',
        '',
        'Formula \\( a + b \\) and cost $100.',
        '',
        '| Col1 | Col2 |',
        '',
        '| --- | --- |',
        '',
        '| v1\u00A0 | v2',
        '',
        '```ts',
        'const a = arr[1]; // \\[kept\\]',
        '```'
      ].join('\n')

      const first = cleanAiPasteMarkdown(raw)
      expect(first.changed).toBe(true)

      const second = cleanAiPasteMarkdown(first.transformed)
      expect(second.changed).toBe(false)
      expect(second.transformed).toBe(first.transformed)
      expect(second.appliedRules).toEqual([])
    })

    it('processes a 50 KB mixed markdown document well within latency budget', () => {
      const block = [
        'Paragraph with \\( x^2 + y^2 \\) and NBSP\u00A0here [1].',
        '```ts',
        'const arr = [1, 2, 3]; // \\(ignore\\)',
        '```',
        '| A | B |',
        '| --- | --- |',
        '| 1 | 2',
        ''
      ].join('\n')
      const repeatCount = Math.ceil((50 * 1024) / block.length)
      const doc = block.repeat(repeatCount)

      // 2 warmup runs
      cleanAiPasteMarkdown(doc)
      cleanAiPasteMarkdown(doc)

      const samples: number[] = []
      for (let i = 0; i < 3; i++) {
        const start = performance.now()
        const res = cleanAiPasteMarkdown(doc)
        const elapsed = performance.now() - start
        expect(res.changed).toBe(true)
        samples.push(elapsed)
      }

      const minMs = Math.min(...samples)
      const thresholdMs = process.env.CI ? 25 : 10
      expect(minMs).toBeLessThan(thresholdMs)
    })
  })

  describe('ContentPipelineRegistry plugin integration', () => {
    it('registers builtin.ai-paste-cleaner with priority 50 and cleanly disposes', () => {
      const registry = createContentPipelineRegistry()
      const plugin = createAiPastePreprocessor()
      expect(plugin.id).toBe(AI_PASTE_CLEANER_PLUGIN_ID)
      expect(plugin.id).toBe('builtin.ai-paste-cleaner')
      expect(plugin.priority).toBe(50)

      const dispose = registerAiPasteCleaner(registry)
      const res1 = registry.runPastePreprocessors({
        rawText: 'Hello\u00A0\\(x\\) [1].',
        mode: 'wysiwyg'
      })
      expect(res1.changed).toBe(true)
      expect(res1.transformed).toBe('Hello $x$.')
      expect(res1.appliedRules).toEqual([
        'normalize-invisible-whitespace',
        'convert-latex-delimiters',
        'strip-ai-citations'
      ])

      dispose()
      const res2 = registry.runPastePreprocessors({
        rawText: 'Hello\u00A0\\(x\\) [1].',
        mode: 'wysiwyg'
      })
      expect(res2.changed).toBe(false)
      expect(res2.transformed).toBe('Hello\u00A0\\(x\\) [1].')
      expect(res2.appliedRules).toEqual([])
    })
  })
})
