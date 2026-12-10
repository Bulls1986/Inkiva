// @vitest-environment jsdom
import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { EXPORT_DOMPURIFY_CONFIG } from '../../config';
import { sanitize } from '../../utils';
import {
    formatStandardMarkdownImage,
    resolveImageCaption,
} from '../../utils/imageCaption';
import { getHighlightHtml } from '../../utils/marked';
import { MarkdownToState } from '../markdownToState';
import ExportMarkdown from '../stateToMarkdown';

describe('bl-028b image caption base (parse, serialize, and non-splitting export)', () => {
    it('prefers standard title and only falls back to raw unstripped alt when enabled', () => {
        expect(
            resolveImageCaption({
                alt: 'arch.png',
                title: '图 1：Inkiva 本地渲染管线',
            }),
        ).toBe('图 1：Inkiva 本地渲染管线');

        expect(
            resolveImageCaption({
                alt: 'image-20261210',
                title: '',
            }),
        ).toBe('');

        expect(
            resolveImageCaption({
                alt: 'v0.10.0-arch (draft)!',
                title: '',
                fallbackToAlt: true,
            }),
        ).toBe('v0.10.0-arch (draft)!');
    });

    it('formats standard Markdown images with escaped title quotes and round-trips losslessly', () => {
        expect(
            formatStandardMarkdownImage({
                alt: '架构图',
                src: './arch.png',
                title: '包含 "双引号" 的图注',
            }),
        ).toBe('![架构图](./arch.png "包含 \\"双引号\\" 的图注")');

        expect(
            formatStandardMarkdownImage({
                alt: 'image-20261210',
                src: './shot.png',
                title: '',
            }),
        ).toBe('![image-20261210](./shot.png)');

        const samples = [
            '![架构图](./arch.png "图 1：Inkiva 本地渲染管线")\n',
            '![架构图](./arch.png "包含 \\"双引号\\" 的图注")\n',
            '![image-20261210](./shot.png)\n',
        ];
        const m2s = new MarkdownToState();
        const s2m = new ExportMarkdown();
        for (const md of samples) {
            const states = m2s.generate(md);
            expect(s2m.generate(states)).toBe(md);
        }
    });

    it('renders standalone captioned images as <figure class="inkiva-figure"> while keeping inline/badge images unwrapped', () => {
        const md = [
            '![架构图](./arch.png "图 1：示例")',
            '',
            '![image-20261210](./shot.png)',
            '',
            'Inline ![icon](./icon.png "tip") inside text.',
            '',
            '[![badge](https://img.shields.io/badge/test-pass-green "ci")](https://example.com)',
        ].join('\n');

        const rawHtml = getHighlightHtml(md, { imageCaptions: true });
        const cleanHtml = sanitize(rawHtml, EXPORT_DOMPURIFY_CONFIG, false) as string;

        expect(cleanHtml).toContain(
            '<figure class="inkiva-figure"><img src="./arch.png" alt="架构图" title="图 1：示例"><figcaption>图 1：示例</figcaption></figure>',
        );
        expect(cleanHtml).not.toContain('image-20261210</figcaption>');
        expect(cleanHtml).not.toContain('tip</figcaption>');
        expect(cleanHtml).not.toContain('ci</figcaption>');
        expect(cleanHtml).toContain('<p>Inline <img src="./icon.png" alt="icon" title="tip"> inside text.</p>');
    });

    it('supports fallbackToAlt in export HTML without stripping punctuation', () => {
        const md = '![v0.10.0-arch (draft)!](./arch.png)';
        const rawHtml = getHighlightHtml(md, {
            imageCaptions: true,
            fallbackImageCaptionToAlt: true,
        });
        const cleanHtml = sanitize(rawHtml, EXPORT_DOMPURIFY_CONFIG, false) as string;

        expect(cleanHtml).toContain(
            '<figure class="inkiva-figure"><img src="./arch.png" alt="v0.10.0-arch (draft)!"><figcaption>v0.10.0-arch (draft)!</figcaption></figure>',
        );
    });

    it('enforces break-inside: avoid on figure.inkiva-figure in exportStyle.css and desktop pdf.ts', () => {
        const exportCss = fs.readFileSync(
            path.resolve(__dirname, '../../assets/styles/exportStyle.css'),
            'utf8',
        );
        const pdfTs = fs.readFileSync(
            path.resolve(__dirname, '../../../../desktop/src/renderer/src/util/pdf.ts'),
            'utf8',
        );

        expect(exportCss).toMatch(/figure\.inkiva-figure[\s\S]*break-inside:\s*avoid/);
        expect(pdfTs).toContain('figure.inkiva-figure');
        expect(pdfTs).toContain('break-inside:avoid');
    });
});
