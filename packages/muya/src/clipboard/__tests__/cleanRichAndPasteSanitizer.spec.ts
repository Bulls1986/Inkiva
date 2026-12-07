// @vitest-environment jsdom
import { describe, expect, it, vi } from 'vitest';
import HtmlToMarkdown from '../../state/htmlToMarkdown';
import { getCleanRichClipboardHtml } from '../../utils/marked/getClipboardHtml';
import { normalizePastedHTML } from '../../utils/paste';
import { writeClipboardData } from '../copyData';
import { CopyType } from '../types';

vi.mock('../../utils/prism/index', () => ({
    default: {},
    walkTokens: () => null,
    loadedLanguages: new Set(),
    transformAliasToOrigin: (s: string) => s,
    loadLanguage: () => null,
    search: () => [],
}));

describe('bl-016b clean theme-free rich copy HTML', () => {
    it('emits neutral light-ground semantic HTML without .mu-* classes, CSS variables, or dark backgrounds', () => {
        const md = [
            '# Heading One',
            '',
            'Paragraph with **bold**, *italic*, `code`, and [link](https://inkiva.net).',
            '',
            '> Quote text',
            '',
            '| Col A | Col B |',
            '| --- | --- |',
            '| 1 | 2 |',
            '',
            '```ts',
            'const x = 1;',
            '```',
        ].join('\n');

        const html = getCleanRichClipboardHtml(md, {});

        expect(html).toContain('<h1');
        expect(html).toContain('<strong>bold</strong>');
        expect(html).toContain('<em>italic</em>');
        expect(html).toContain('<blockquote');
        expect(html).toContain('<table');
        expect(html).toContain('<pre');
        expect(html).toContain('<code');
        expect(html).toContain('background-color:#ffffff');
        expect(html).toContain('color:#1f2328');
        expect(html).not.toMatch(/\bmu-[\w-]+/);
        expect(html).not.toMatch(/--bg-[\w-]+|var\(--/);
        expect(html).not.toMatch(/background(?:-color)?:\s*(?:#0|#1|#2|rgb\(0|rgb\(1|rgb\(2|rgb\(3|black)/i);
    });

    it('copyAsPlainText writes stripped plain text without Markdown syntax and clears text/html', () => {
        const stored: Record<string, string> = {};
        const mockEvent = {
            clipboardData: {
                setData: (type: string, val: string) => {
                    stored[type] = val;
                },
            },
        } as unknown as ClipboardEvent;
        const mockClipboard = {
            copyType: CopyType.COPY_AS_PLAIN_TEXT,
            copyInfo: '',
            muya: {
                options: {},
                editor: {
                    selection: {},
                },
            },
            getClipboardData: () => ({
                html: '',
                text: '# Title\n\nParagraph with **bold** and [a link](https://example.com).',
                markdown: '# Title\n\nParagraph with **bold** and [a link](https://example.com).',
            }),
        } as unknown as Parameters<typeof writeClipboardData>[0];

        writeClipboardData(mockClipboard, mockEvent);

        expect(stored['text/html']).toBe('');
        expect(stored['text/plain']).toBe('Title\n\nParagraph with bold and a link.');
    });
});

describe('bl-016b external rich-text paste DOM sanitization (5 golden fixtures)', () => {
    const convertExternalHtml = async (rawHtml: string) => {
        const cleaned = await normalizePastedHTML(rawHtml);
        return new HtmlToMarkdown({ bulletListMarker: '-' }).generate(cleaned).trim();
    };

    it('fixture 1 (Microsoft Word): strips conditional comments, <o:p>, Mso* classes and styles while keeping structure', async () => {
        const wordHtml = `
            <!--[if gte mso 9]><xml><w:WordDocument><w:View>Normal</w:View></w:WordDocument></xml><![endif]-->
            <p class="MsoNormal" style="margin:0in;font-family:'Calibri',sans-serif;mso-fareast-font-family:宋体">
                <b>Word Title</b><o:p></o:p>
            </p>
            <p class="MsoListParagraph" style="mso-list:l0 level1 lfo1">
                <span style="font-family:Symbol">·<span style="font:7pt 'Times New Roman'">&nbsp;&nbsp;&nbsp;</span></span>
                First item<o:p></o:p>
            </p>
            <p class="MsoNormal">Body with <i style="mso-bidi-font-style:normal">emphasis</i>.<o:p></o:p></p>
        `;
        const md = await convertExternalHtml(wordHtml);

        expect(md).toContain('**Word Title**');
        expect(md).toContain('*emphasis*');
        expect(md).not.toMatch(/Mso|<o:p>|\[if gte mso|WordDocument/i);
    });

    it('fixture 2 (Google Docs): unwraps docs-internal-guid <b style="font-weight:normal"> and empty decorative spans', async () => {
        const gdocsHtml = `
            <b style="font-weight:normal;" id="docs-internal-guid-abcdef12-3456-7890">
                <p dir="ltr" style="line-height:1.38;margin-top:0pt;margin-bottom:0pt;">
                    <span style="font-size:11pt;font-family:Arial,sans-serif;color:#000000;background-color:transparent;font-weight:700;">Doc Heading</span>
                </p>
                <p dir="ltr" style="line-height:1.38;">
                    <span style="font-size:11pt;font-family:Arial,sans-serif;color:#222222;white-space:pre-wrap;">Normal text and </span>
                    <a href="https://example.com" style="text-decoration:none;">
                        <span style="font-size:11pt;color:#1155cc;text-decoration:underline;">a link</span>
                    </a>
                </p>
            </b>
        `;
        const md = await convertExternalHtml(gdocsHtml);

        expect(md).toBe('**Doc Heading**\n\nNormal text and [a link](https://example.com)');
        expect(md).not.toContain('<span');
        expect(md).not.toContain('docs-internal-guid');
    });

    it('fixture 3 (Tech blog syntax-highlighted code + inline color spans): preserves fenced code block cleanly', async () => {
        const blogHtml = `
            <article>
                <h2>API Usage</h2>
                <p>Call <span style="color:rgb(36, 41, 47);font-family:sans-serif;">the helper</span>:</p>
                <pre><code class="language-ts"><span class="hljs-keyword">const</span>&nbsp;answer&nbsp;=&nbsp;<span class="hljs-number">42</span>;
console.log(answer);</code></pre>
            </article>
        `;
        const md = await convertExternalHtml(blogHtml);

        expect(md).toContain('## API Usage');
        expect(md).toContain('Call the helper:');
        expect(md).toContain('```ts\nconst answer = 42;\nconsole.log(answer);\n```');
        expect(md).not.toContain('<span');
        expect(md).not.toContain('\u00A0');
    });

    it('fixture 4 (Confluence / Email): collapses consecutive &nbsp; noise, drops empty junk paragraphs, preserves table', async () => {
        const emailHtml = `
            <div class="gmail_quote">
                <p>&nbsp;&nbsp;Hello&nbsp;&nbsp;&nbsp;&nbsp;World&nbsp;</p>
                <p>&nbsp;</p>
                <p><br></p>
                <table>
                    <tr><td><p>Name</p></td><td><p>Value</p></td></tr>
                    <tr><td><p>Mode</p></td><td><p>Fast</p></td></tr>
                </table>
            </div>
        `;
        const md = await convertExternalHtml(emailHtml);

        expect(md).toContain('Hello World');
        expect(md).toContain('| Name | Value |');
        expect(md).toContain('| Mode | Fast |');
        expect(md).not.toContain('\u00A0');
        expect(md).not.toContain('\n\n\n');
    });

    it('fixture 5 (XSS & mixed styling): removes script/onerror/javascript: while keeping safe rich text', async () => {
        const mixedHtml = `
            <div>
                <p>Keep <span style="font-weight:700;color:red">bold</span> and <a href="https://inkiva.net">safe</a> and <a href="javascript:alert(1)">bad</a>.</p>
                <script>alert('xss')</script>
                <img src="x" onerror="alert(2)">
            </div>
        `;
        const md = await convertExternalHtml(mixedHtml);

        expect(md).toContain('Keep **bold** and [safe](https://inkiva.net)');
        expect(md).not.toContain('alert(');
        expect(md).not.toContain('<script');
        expect(md).not.toContain('onerror');
    });
});
