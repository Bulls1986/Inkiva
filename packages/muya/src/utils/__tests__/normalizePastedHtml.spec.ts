// @vitest-environment jsdom

import { afterEach, describe, expect, it, vi } from 'vitest';
import { extractPlainTextFromHtml } from '../../clipboard/copyData';
import HtmlToMarkdown from '../../state/htmlToMarkdown';
import { isStandaloneTableHtml, normalizePastedHTML } from '../paste';

// Bare-URL links need two separate paths: callers can keep the old plain URL
// fallback when auto-link can still recognize it, but preserve the anchor when
// the paste context would otherwise lose link semantics.

function setOnline(value: boolean) {
    Object.defineProperty(navigator, 'onLine', { value, configurable: true });
}

afterEach(() => {
    setOnline(true);
});

describe('normalizePastedHTML — bare URL link normalization', () => {
    it('keeps a link whose href is not a URL even when text === href', async () => {
        const out = await normalizePastedHTML('<a href="foo">foo</a>');
        // Non-URL href: the link must survive, not collapse into a bare span.
        expect(out).toContain('href="foo"');
    });

    it('keeps a link whose text differs from its href', async () => {
        const out = await normalizePastedHTML('<a href="http://example.com/">click</a>');
        expect(out).toContain('href="http://example.com/"');
    });

    it('unlinks a bare URL link (text === href) when no page title resolves', async () => {
        // Offline → getPageTitle returns '' immediately → fallback span path.
        // URL_REG needs a path segment after the host, so use `/page`.
        setOnline(false);
        const out = await normalizePastedHTML(
            '<a href="http://example.com/page">http://example.com/page</a>',
        );
        expect(out).not.toContain('<a ');
        expect(out).toContain('http://example.com/page');
    });

    it('keeps a bare URL link when the caller requests preservation', async () => {
        setOnline(false);
        const url = 'http://example.com/page';
        const out = await normalizePastedHTML(`<a href="${url}">${url}</a>`, {
            preserveBareUrlLinks: true,
        });
        const markdown = new HtmlToMarkdown({ bulletListMarker: '-' }).generate(out);

        expect(out).toContain(`href="${url}"`);
        expect(markdown).toContain(`[${url}](${url})`);
    });

    it('removes executable markup before HTML is converted to Markdown', async () => {
        // Keep this contract offline: URL-title enrichment is not part of the
        // paste safety boundary and must never make the test call an external
        // service.
        setOnline(false);
        const out = await normalizePastedHTML(
            '<p onclick="alert(1)"><strong>safe</strong><script>alert(2)</script>'
            + '<img src="x" onerror="alert(3)"></p>',
        );
        const markdown = new HtmlToMarkdown({ bulletListMarker: '-' }).generate(out);

        expect(out).not.toContain('<script');
        expect(out).not.toContain('alert(2)');
        expect(out).not.toContain('onclick');
        expect(out).not.toContain('onerror');
        expect(markdown).toContain('**safe**');
        expect(markdown).not.toContain('alert(2)');
        expect(markdown).not.toContain('alert(3)');
    });

    it('parses untrusted HTML via inert DOMParser instead of assigning live document innerHTML before sanitization', async () => {
        setOnline(false);
        (window as unknown as Record<string, unknown>).__muyaXssCount = 0;

        const innerHtmlDesc = Object.getOwnPropertyDescriptor(Element.prototype, 'innerHTML');
        expect(innerHtmlDesc?.set).toBeDefined();

        const liveDocRawAssignments: string[] = [];
        const innerHtmlSpy = vi
            .spyOn(Element.prototype, 'innerHTML', 'set')
            .mockImplementation(function (this: Element, value: string) {
                if (this.ownerDocument === document && /onerror=|<script/i.test(value)) {
                    liveDocRawAssignments.push(value);
                }
                return innerHtmlDesc!.set!.call(this, value);
            });

        const parseSpy = vi.spyOn(DOMParser.prototype, 'parseFromString');

        try {
            const payload = '<p>safe</p><img src="x" onerror="window.__muyaXssCount = (window.__muyaXssCount || 0) + 1"><script>window.__muyaXssCount = (window.__muyaXssCount || 0) + 1</script>';
            const normalized = await normalizePastedHTML(payload);
            const plain = extractPlainTextFromHtml('<p>plain<img src="x" onerror="window.__muyaXssCount = 99"> text</p>');
            const tableCheck = isStandaloneTableHtml('<table><tr><td><img src="x" onerror="window.__muyaXssCount = 99"></td></tr></table>');

            expect(normalized).toContain('safe');
            expect(normalized).not.toContain('onerror');
            expect(plain).toBe('plain text');
            expect(tableCheck).toBe(true);
            expect((window as unknown as Record<string, unknown>).__muyaXssCount).toBe(0);
            expect(liveDocRawAssignments).toEqual([]);
            expect(parseSpy.mock.calls.length).toBeGreaterThanOrEqual(3);
        }
        finally {
            innerHtmlSpy.mockRestore();
            parseSpy.mockRestore();
            delete (window as unknown as Record<string, unknown>).__muyaXssCount;
        }
    });
});
