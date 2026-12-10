// @vitest-environment jsdom

import { describe, expect, it } from 'vitest';
import { MarkdownToHtml } from '../markdownToHtml';

// The static export path renders emoji shortcodes through the marked emoji
// extension, whose lookups read the lazy emoji dataset. renderHtml must await
// the dataset so exports resolve shortcodes deterministically without any
// caller-side preload.

describe('markdownToHtml.renderHtml — lazy emoji dataset', () => {
    it('renders :smile: as its glyph without a caller-side preload', async () => {
        const html = await new MarkdownToHtml('lunch :smile: today').renderHtml();
        expect(html).toContain('😄');
    });
});
