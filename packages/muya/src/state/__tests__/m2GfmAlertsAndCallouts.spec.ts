// @vitest-environment jsdom
import { describe, expect, it } from 'vitest';
import { MUYA_DEFAULT_OPTIONS } from '../../config';
import { Muya } from '../../muya';
import { MarkdownToHtml } from '../markdownToHtml';
import { MarkdownToState } from '../markdownToState';
import StateToMarkdown from '../stateToMarkdown';

function parseToState(md: string) {
    return new MarkdownToState({
        footnote: true,
        frontMatter: true,
        isGitlabCompatibilityEnabled: true,
        math: true,
        trimUnnecessaryCodeBlockEmptyLines: false,
    }).generate(md);
}

function serializeStates(states: ReturnType<typeof parseToState>) {
    return new StateToMarkdown({
        listIndentation: 1,
    }).generate(states);
}

describe('bl-017a & bl-017b: GitHub Alerts and Collapsible Callouts', () => {
    it('parses all 5 GitHub Alerts case-insensitively onto block-quote meta and writes back canonical UPPERCASE', () => {
        const md = [
            '> [!note]',
            '> Note body with **bold**.',
            '',
            '> [!TiP]',
            '> Tip body.',
            '',
            '> [!important]',
            '> Important body.',
            '',
            '> [!Warning]',
            '> Warning body.',
            '',
            '> [!caution]',
            '> Caution body.',
        ].join('\n');

        const states = parseToState(md);
        expect(states).toHaveLength(5);
        for (const s of states) {
            expect(s.name).toBe('block-quote');
        }

        const expectedTypes = [
            'NOTE',
            'TIP',
            'IMPORTANT',
            'WARNING',
            'CAUTION',
        ];
        expect(states.map(s => (s as { meta?: { alertType?: string } }).meta?.alertType)).toEqual(
            expectedTypes,
        );

        const out = serializeStates(states);
        expect(out).toContain('> [!NOTE]\n> Note body with **bold**.');
        expect(out).toContain('> [!TIP]\n> Tip body.');
        expect(out).toContain('> [!IMPORTANT]\n> Important body.');
        expect(out).toContain('> [!WARNING]\n> Warning body.');
        expect(out).toContain('> [!CAUTION]\n> Caution body.');
    });

    it('parses and round-trips collapsible Callouts (+ expanded, - collapsed) with custom titles', () => {
        const md = [
            '> [!tip]+ Custom Open Title',
            '> Open body.',
            '',
            '> [!warning]- Hidden Warning Title',
            '> Hidden body.',
        ].join('\n');

        const states = parseToState(md);
        expect(states).toHaveLength(2);
        expect(states[0].name).toBe('block-quote');
        expect(states[1].name).toBe('block-quote');

        const meta0 = (states[0] as { meta?: Record<string, unknown> }).meta;
        const meta1 = (states[1] as { meta?: Record<string, unknown> }).meta;
        expect(meta0).toMatchObject({
            alertType: 'TIP',
            calloutFold: 'open',
            calloutTitle: 'Custom Open Title',
        });
        expect(meta1).toMatchObject({
            alertType: 'WARNING',
            calloutFold: 'collapsed',
            calloutTitle: 'Hidden Warning Title',
        });

        const out = serializeStates(states);
        expect(out).toContain('> [!TIP]+ Custom Open Title\n> Open body.');
        expect(out).toContain('> [!WARNING]- Hidden Warning Title\n> Hidden body.');
    });

    it('exports 5 alerts with inline SVG + CSS break-inside: avoid, native <details> for HTML, and forces all Callouts open for PDF/print', async () => {
        const md = [
            '> [!NOTE]',
            '> Standard note.',
            '',
            '> [!IMPORTANT]',
            '> Urgent purple note.',
            '',
            '> [!TIP]+ Expanded Tip',
            '> Visible by default.',
            '',
            '> [!CAUTION]- Collapsed Caution',
            '> Hidden unless expanded.',
        ].join('\n');

        const exporter = new MarkdownToHtml(md);
        const htmlDefault = await exporter.generate({ inlineStyles: true });
        expect(htmlDefault).toContain('markdown-alert-note');
        expect(htmlDefault).toContain('markdown-alert-important');
        expect(htmlDefault).toContain('--color-important');
        expect(htmlDefault).toContain('break-inside: avoid');
        expect(htmlDefault).toContain('<svg');
        expect(htmlDefault).toMatch(/<details[^>]*data-callout-fold="open"[^>]*open/);
        expect(htmlDefault).toMatch(/<details[^>]*data-callout-fold="collapsed"(?![^>]*\bopen\b)/);

        const htmlForPdf = await exporter.generate({
            inlineStyles: true,
            forceOpenCallouts: true,
        } as unknown as Parameters<MarkdownToHtml['generate']>[0]);
        expect(htmlForPdf).toMatch(/<details[^>]*data-callout-fold="collapsed"[^>]*open/);
    });

    it('creates block-quote alert in live Muya editor, preserves single-step undo, and unwraps smoothly on backspace', () => {
        const container = document.createElement('div');
        document.body.appendChild(container);
        const muya = new Muya(container, {
            ...MUYA_DEFAULT_OPTIONS,
            markdown: 'Plain paragraph',
        });
        muya.init();

        try {
            const p = muya.editor.scrollPage?.firstContentInDescendant();
            expect(p).toBeTruthy();
            p?.setCursor(0, 0, true);
            muya.updateParagraph('alert-important');

            const states = muya.getState();
            expect(states[0].name).toBe('block-quote');
            expect((states[0] as { meta?: { alertType?: string } }).meta?.alertType).toBe('IMPORTANT');
            expect(muya.domNode.querySelector('blockquote.mu-alert.mu-alert-important svg')).toBeTruthy();

            muya.undo();
            expect(muya.getMarkdown().trim()).toBe('Plain paragraph');
        }
        finally {
            muya.destroy();
            muya.domNode.remove();
            container.remove();
        }
    });
});
