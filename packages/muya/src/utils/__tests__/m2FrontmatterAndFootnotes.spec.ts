// @vitest-environment happy-dom
import { describe, expect, it } from 'vitest';
import { MUYA_DEFAULT_OPTIONS } from '../../config';
import * as muyaApi from '../../index';
import { Muya } from '../../muya';
import { FootnoteTool } from '../../ui/footnoteTool';
import { wordCount } from '../index';

describe('bl-017b: YAML Frontmatter parsing/collapse helpers & word-count exclusion', () => {
    it('counts or excludes closed YAML frontmatter based on excludeFrontmatter option', () => {
        const md = [
            '---',
            'title: Inkiva v0.9.0 Release Notes',
            'tags: [markdown, desktop]',
            'draft: false',
            '---',
            '',
            'Hello world body text.',
        ].join('\n');

        const withFm = wordCount(md, { excludeFrontmatter: false });
        const withoutFm = wordCount(md, { excludeFrontmatter: true } as unknown as Parameters<typeof wordCount>[1]);
        expect(withoutFm.word).toBe(4);
        expect(withFm.word).toBeGreaterThan(withoutFm.word);
    });

    it('detects closed valid YAML vs unclosed/invalid YAML safely without throwing', () => {
        const analyze = (muyaApi as Record<string, unknown>).analyzeYamlFrontmatter as (
            text: string,
            style?: string,
        ) => { valid: boolean; keys: string[]; count: number };
        expect(typeof analyze).toBe('function');

        expect(analyze('title: Demo\ndate: 2026-12-07\ntags: [a, b]', '-')).toEqual({
            valid: true,
            keys: ['title', 'date', 'tags'],
            count: 3,
        });

        // Invalid YAML syntax (tabs / unbalanced brackets) must not crash and must mark valid: false
        expect(analyze('title: [unclosed\n\tbad: indent', '-').valid).toBe(false);
        // Non-YAML style (TOML +++) is not YAML frontmatter fold target
        expect(analyze('title = "Demo"', '+').valid).toBe(false);
    });

    it('renders single-line YAML summary bar collapsed in DOM while keeping code mounted and markdown bytes unchanged', () => {
        const container = document.createElement('div');
        document.body.appendChild(container);
        const md = [
            '---',
            'title: Inkiva',
            'tags: [a, b]',
            '---',
            '',
            'Body text.',
        ].join('\n');

        const muya = new Muya(container, {
            ...MUYA_DEFAULT_OPTIONS,
            markdown: md,
        });
        muya.init();

        try {
            const fm = muya.domNode.querySelector('pre.mu-frontmatter') as HTMLElement | null;
            expect(fm).toBeTruthy();
            expect(fm?.classList.contains('mu-frontmatter-collapsed')).toBe(true);
            const codeEl = fm?.querySelector('code.mu-code');
            expect(codeEl).toBeTruthy();
            const toggleBtn = fm?.querySelector('button.mu-frontmatter-toggle') as HTMLButtonElement | null;
            expect(toggleBtn).toBeTruthy();
            const beforeMd = muya.getMarkdown();

            toggleBtn?.click();
            expect(fm?.classList.contains('mu-frontmatter-collapsed')).toBe(false);
            expect(muya.getMarkdown()).toBe(beforeMd);

            toggleBtn?.click();
            expect(fm?.classList.contains('mu-frontmatter-collapsed')).toBe(true);
            expect(muya.getMarkdown()).toBe(beforeMd);
        }
        finally {
            muya.destroy();
            muya.domNode.remove();
            container.remove();
        }
    });
});

describe('bl-017b: Footnote default, hover/focus card, and manual numeric renumbering', () => {
    it('enables footnote extension by default in MUYA_DEFAULT_OPTIONS', () => {
        expect(MUYA_DEFAULT_OPTIONS.footnote).toBe(true);
    });

    it('renumbers pure-numeric footnotes in appearance order while leaving named footnotes and code/FM byte-identical', () => {
        const renumber = (muyaApi as Record<string, unknown>).renumberNumericFootnotes as (
            md: string,
        ) => { markdown: string; changed: boolean; mapping: Array<{ from: string; to: string }> };
        expect(typeof renumber).toBe('function');

        const input = [
            '---',
            'note: "keep [^10] inside frontmatter"',
            '---',
            '',
            'First ref[^2], named[^rfc-2119], repeated[^2], second[^1], third[^10], literal `[^99]`, orphanRef[^77].',
            '',
            '```md',
            'Code [^2] and [^1]',
            '[^2]: code def',
            '```',
            '',
            '[^1]: Body one.',
            '[^2]: Body two (appears first).',
            '[^10]: Body ten.',
            '[^rfc-2119]: Named RFC 2119 stays verbatim.',
            '[^88]: Orphan numeric definition.',
        ].join('\n');

        const res = renumber(input);
        expect(res.changed).toBe(true);
        expect(res.markdown).toContain('note: "keep [^10] inside frontmatter"');
        expect(res.markdown).toContain(
            'First ref[^1], named[^rfc-2119], repeated[^1], second[^2], third[^3], literal `[^99]`, orphanRef[^4].',
        );
        expect(res.markdown).toContain('Code [^2] and [^1]\n[^2]: code def');
        expect(res.markdown).toContain('[^1]: Body two (appears first).');
        expect(res.markdown).toContain('[^2]: Body one.');
        expect(res.markdown).toContain('[^3]: Body ten.');
        expect(res.markdown).toContain('[^rfc-2119]: Named RFC 2119 stays verbatim.');
        // Orphan numeric def keeps a non-colliding renumbered or preserved suffix without crashing
        expect(res.markdown).toContain('Orphan numeric definition.');

        const secondPass = renumber(res.markdown);
        expect(secondPass.changed).toBe(false);
    });

    it('shows unified "跳转并编辑" footnote preview card on focus/hover and supports single-step undo on renumberNumericFootnotes', () => {
        Muya.use(FootnoteTool);
        const container = document.createElement('div');
        document.body.appendChild(container);
        const md = [
            'See note[^9].',
            '',
            '[^9]: Line one\n\n    Line two detail.',
        ].join('\n');

        const muya = new Muya(container, {
            ...MUYA_DEFAULT_OPTIONS,
            markdown: md,
        });
        muya.init();

        try {
            const sup = muya.domNode.querySelector('.mu-inline-footnote-identifier') as HTMLElement | null;
            expect(sup).toBeTruthy();
            sup?.dispatchEvent(new MouseEvent('mouseover', { bubbles: true }));

            const tool = document.querySelector('.mu-footnote-tool') as HTMLElement | null;
            expect(tool).toBeTruthy();
            expect(tool?.textContent).toContain('Line one');
            expect(tool?.textContent).toContain('Go to & Edit →');

            const renumberMethod = (muya as unknown as { renumberNumericFootnotes?: () => boolean }).renumberNumericFootnotes;
            expect(typeof renumberMethod).toBe('function');
            const changed = renumberMethod!.call(muya);
            expect(changed).toBe(true);
            expect(muya.getMarkdown()).toContain('See note[^1].');
            expect(muya.getMarkdown()).toContain('[^1]: Line one');

            muya.undo();
            expect(muya.getMarkdown()).toContain('See note[^9].');
        }
        finally {
            muya.destroy();
            muya.domNode.remove();
            container.remove();
        }
    });
});
