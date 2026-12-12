import { promises as fs } from 'node:fs';
import path from 'node:path';
import { describe, expect, it, vi } from 'vitest';
import {
    DEFAULT_KATEX_MAX_EXPAND,
    getKatexMacrosCacheKey,
    renderKatexString,
    resolveKatexMacros,
} from '../katexLoader';

describe('bl-054 global custom KaTeX macros', () => {
    it('validates macro keys/values and blocks prototype pollution keys', () => {
        expect(resolveKatexMacros(null)).toEqual({});
        expect(resolveKatexMacros('not-json')).toEqual({});
        expect(resolveKatexMacros('["array"]')).toEqual({});

        const parsed = resolveKatexMacros(
            JSON.stringify({
                '\\R': '\\mathbb{R}',
                'noBackslash': '\\mathbb{N}',
                '\\badVal': 123,
                '__proto__': 'evil',
                'constructor': 'evil',
                'prototype': 'evil',
            }),
        );
        expect(parsed).toEqual({
            '\\R': '\\mathbb{R}',
        });
        expect(getKatexMacrosCacheKey(parsed)).toBe('\\R=\\mathbb{R}');
    });

    it('shallow-copies macros per renderKatexString call and enforces maxExpand', () => {
        const inputMacros = { '\\R': '\\mathbb{R}' };
        const renderToString = vi.fn((_math: string, opts?: Record<string, unknown>) => {
            const passedMacros = opts?.macros as Record<string, string>;
            // Simulate KaTeX mutating macros in-place via \\def / \\gdef
            passedMacros['\\leaked'] = 'mutated';
            return '<span>ok</span>';
        });

        const fakeKatex = { renderToString } as unknown as Parameters<typeof renderKatexString>[0];
        const html = renderKatexString(fakeKatex, '\\R', {
            displayMode: true,
            macros: inputMacros,
        });

        expect(html).toBe('<span>ok</span>');
        expect(renderToString).toHaveBeenCalledWith('\\R', {
            displayMode: true,
            macros: { '\\R': '\\mathbb{R}', '\\leaked': 'mutated' },
            maxExpand: DEFAULT_KATEX_MAX_EXPAND,
        });
        // Original caller macros object must never be mutated
        expect(inputMacros).toEqual({ '\\R': '\\mathbb{R}' });
    });

    it('wires all 3 katex render sites through renderKatexString', async () => {
        const sitePaths = [
            path.resolve(__dirname, '../../block/extra/math/mathPreview.ts'),
            path.resolve(__dirname, '../../inlineRenderer/renderer/inlineMath.ts'),
            path.resolve(__dirname, '../marked/extensions/math.ts'),
        ];

        for (const p of sitePaths) {
            const src = await fs.readFile(p, 'utf8');
            expect(src).toContain('renderKatexString(');
            expect(src).not.toContain('katex.renderToString(');
        }

        const markdownToHtmlSrc = await fs.readFile(
            path.resolve(__dirname, '../../state/markdownToHtml.ts'),
            'utf8',
        );
        const renderToStaticSrc = await fs.readFile(
            path.resolve(__dirname, '../../state/renderToStaticHTML.ts'),
            'utf8',
        );
        expect(markdownToHtmlSrc).toContain('katexMacros: this._muya?.options?.katexMacros');
        expect(renderToStaticSrc).toContain('katexMacros: options.katexMacros');
    });
});
