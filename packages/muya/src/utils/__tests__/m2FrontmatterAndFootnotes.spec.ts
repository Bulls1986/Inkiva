// @vitest-environment happy-dom
import { describe, expect, it, vi } from 'vitest';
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

    it('skips nested fenced code blocks inside blockquotes/alerts/lists and post-footnote indented code blocks', () => {
        const renumber = (muyaApi as Record<string, unknown>).renumberNumericFootnotes as (
            md: string,
        ) => { markdown: string; changed: boolean; mapping: Array<{ from: string; to: string }> };

        const input = [
            'Real footnote[^9] here.',
            '',
            '> [!NOTE]',
            '> ```md',
            '> Keep [^9] inside alert fence',
            '> [^5]: ignore inside alert fence',
            '> ```',
            '',
            '- list item',
            '  ```md',
            '  Keep [^9] inside list fence',
            '  ```',
            '',
            '[^9]: Actual footnote nine.',
            '',
            'Paragraph separating footnote.',
            '',
            '    Keep [^9] inside top-level indented code.',
        ].join('\n');

        const res = renumber(input);
        expect(res.changed).toBe(true);
        expect(res.mapping).toEqual([
            { from: '9', to: '1' },
        ]);
        expect(res.markdown).toContain('Real footnote[^1] here.');
        expect(res.markdown).toContain('> Keep [^9] inside alert fence');
        expect(res.markdown).toContain('> [^5]: ignore inside alert fence');
        expect(res.markdown).toContain('  Keep [^9] inside list fence');
        expect(res.markdown).toContain('[^1]: Actual footnote nine.');
        expect(res.markdown).toContain('    Keep [^9] inside top-level indented code.');
    });

    it('uses two-phase temp placeholders so swapping footnote IDs keeps every identifier unique and single-step undoable', () => {
        const container = document.createElement('div');
        document.body.appendChild(container);
        const md = [
            'First [^2] then [^1].',
            '',
            '[^1]: One',
            '',
            '[^2]: Two',
        ].join('\n');

        const muya = new Muya(container, {
            ...MUYA_DEFAULT_OPTIONS,
            markdown: md,
        });
        muya.init();

        try {
            const renumberMethod = (muya as unknown as { renumberNumericFootnotes?: () => boolean }).renumberNumericFootnotes;
            expect(typeof renumberMethod).toBe('function');

            expect(renumberMethod!.call(muya)).toBe(true);
            const after = muya.getMarkdown();
            expect(after).toContain('First [^1] then [^2].');
            expect(after).toContain('[^1]: Two');
            expect(after).toContain('[^2]: One');

            muya.undo();
            const undone = muya.getMarkdown();
            expect(undone).toContain('First [^2] then [^1].');
            expect(undone).toContain('[^1]: One');
            expect(undone).toContain('[^2]: Two');
        }
        finally {
            muya.destroy();
            muya.domNode.remove();
            container.remove();
        }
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

            const origShow = FootnoteTool.prototype.show;
            let toolRenderedBeforeShow = false;
            const showSpy = vi.spyOn(FootnoteTool.prototype, 'show').mockImplementation(function (this: FootnoteTool, ...args: Parameters<FootnoteTool['show']>) {
                toolRenderedBeforeShow = Boolean(this.container?.querySelector('a.btn'));
                return origShow.apply(this, args);
            });
            try {
                sup?.dispatchEvent(new MouseEvent('mouseover', { bubbles: true }));
                expect(showSpy).toHaveBeenCalled();
                expect(toolRenderedBeforeShow).toBe(true);
            }
            finally {
                showSpy.mockRestore();
            }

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
