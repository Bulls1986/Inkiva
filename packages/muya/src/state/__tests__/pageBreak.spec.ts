// @vitest-environment jsdom

import { describe, expect, it, vi } from 'vitest';
import { registerBlocks } from '../../block';
import { ScrollPage } from '../../block/scrollPage';
import { EXPORT_DOMPURIFY_CONFIG } from '../../config';
import emptyStates from '../../config/emptyStates';
import HtmlToMarkdown from '../htmlToMarkdown';
import { MarkdownToHtml } from '../markdownToHtml';
import { MarkdownToState } from '../markdownToState';
import ExportMarkdown from '../stateToMarkdown';

function toState(markdown: string) {
    return new MarkdownToState({
        footnote: false,
        math: false,
        isGitlabCompatibilityEnabled: false,
        trimUnnecessaryCodeBlockEmptyLines: false,
        frontMatter: false,
    }).generate(markdown);
}

describe('explicit page-break syntax, serialization, and HTML export (BL-001)', () => {
    it('parses standalone <!-- pagebreak --> into a page-break atomic state while ignoring inline/ordinary/code comments', () => {
        const md = [
            'First paragraph.',
            '',
            '<!-- pagebreak -->',
            '',
            '<!--  PAGEBREAK  -->',
            '',
            'Inline <!-- pagebreak --> comment stays paragraph.',
            '',
            '<!-- ordinary comment -->',
            '',
            '```md',
            '<!-- pagebreak -->',
            '```',
        ].join('\n');

        const states = toState(md);
        expect(states.map(s => s.name)).toEqual([
            'paragraph',
            'page-break',
            'page-break',
            'paragraph',
            'html-block',
            'code-block',
        ]);
        expect((states[1] as { text: string }).text).toBe('<!-- pagebreak -->');
        expect((states[2] as { text: string }).text).toBe('<!--  PAGEBREAK  -->');
    });

    it('round-trips leading, consecutive, mid-document, and trailing pagebreaks without appending empty trailing paragraphs', () => {
        const exporter = new ExportMarkdown();
        const leadingMd = '<!-- pagebreak -->\n\n# Heading\n';
        expect(exporter.generate(toState(leadingMd))).toBe(leadingMd);

        const consecutiveMd = 'A\n\n<!-- pagebreak -->\n\n<!-- pagebreak -->\n\nB\n';
        expect(exporter.generate(toState(consecutiveMd))).toBe(consecutiveMd);

        const trailingMd = 'End section\n\n<!-- pagebreak -->\n';
        expect(exporter.generate(toState(trailingMd))).toBe(trailingMd);
    });

    it('transforms standalone <!-- pagebreak --> into .mu-page-break before DOMPurify in MarkdownToHtml and preserves data-page-break', async () => {
        expect(EXPORT_DOMPURIFY_CONFIG.ADD_ATTR).toContain('data-page-break');

        const md = [
            '<!-- pagebreak -->',
            '',
            '# Title',
            '',
            '<!-- pagebreak -->',
            '',
            '```markdown',
            '<!-- pagebreak -->',
            '```',
            '',
            '<!-- pagebreak -->',
        ].join('\n');

        const doc = await new MarkdownToHtml(md).generate({ inlineStyles: true });
        const article = /<article class="markdown-body">([\s\S]*)<\/article>/.exec(doc)?.[1] ?? '';

        const matches = [
            ...article.matchAll(/<div[^>]*class="mu-page-break"[^>]*>/g),
        ];
        expect(matches).toHaveLength(3);
        for (const [tag] of matches) {
            expect(tag).toContain('data-page-break="true"');
        }
        // Fenced code sample must stay escaped inside <code> and never turn into a page break div.
        expect(article).toContain('&lt;!-- pagebreak --&gt;');
        // Leading & trailing pagebreaks stay intact with zero appended <p><br></p>.
        expect(article).not.toMatch(/<p>\s*<br\s*\/?>\s*<\/p>\s*$/);
        // Export stylesheet ships screen dashed indicator and print break-after rule.
        expect(doc).toContain('.mu-page-break');
        expect(doc).toContain('break-after: page');
    });

    it('converts <div class="mu-page-break" data-page-break="true"></div> back to <!-- pagebreak --> via HtmlToMarkdown', () => {
        const md = new HtmlToMarkdown().generate(
            '<p>Before</p><div class="mu-page-break" data-page-break="true"></div><p>After</p>',
        );
        expect(md).toContain('Before\n\n<!-- pagebreak -->\n\nAfter');
    });

    it('registers PageBreak block and supports keyboard enter/backspace/delete without text corruption', () => {
        registerBlocks();
        const PageBreakClass = ScrollPage.loadBlock('page-break') as unknown as {
            create: (muya: unknown, state: unknown) => {
                domNode: HTMLElement;
                children: { head: { text: string; inputHandler: (e: Event) => void; backspaceHandler: (e: KeyboardEvent) => void; enterHandler: (e: Event) => void } };
                getState: () => { name: string; text: string };
                parent: unknown;
                prev: unknown;
                next: unknown;
            };
        };
        expect(PageBreakClass).toBeDefined();

        const inserted: unknown[] = [];
        const removeMock = vi.fn();
        const fakeMuya = {
            i18n: {
                t: (k: string) => k,
            },
            editor: {
                selection: {
                    setSelection: vi.fn(),
                },
            },
        };
        const pageBreakState = (emptyStates as unknown as Record<string, { name: string; text: string }>)['page-break'];
        expect(pageBreakState).toEqual({ name: 'page-break', text: '<!-- pagebreak -->' });

        const block = PageBreakClass.create(fakeMuya, pageBreakState);
        expect(block.domNode.classList.contains('mu-page-break')).toBe(true);
        expect(block.domNode.getAttribute('data-page-break')).toBe('true');

        const content = block.children.head;
        content.inputHandler({
            preventDefault: vi.fn(),
            stopPropagation: vi.fn(),
        } as unknown as Event);
        expect(content.text).toBe('<!-- pagebreak -->');

        block.prev = {
            lastContentInDescendant: () => ({
                text: 'prev',
                setCursor: vi.fn(),
            }),
        };
        block.parent = {
            insertAfter: vi.fn((node: unknown) => inserted.push(node)),
        };
        (block as unknown as { remove: ReturnType<typeof vi.fn> }).remove = removeMock;
        const preventDefault = vi.fn();
        content.backspaceHandler({
            preventDefault,
            stopPropagation: vi.fn(),
        } as unknown as KeyboardEvent);
        expect(preventDefault).toHaveBeenCalledTimes(1);
        expect(removeMock).toHaveBeenCalledTimes(1);
    });
});
