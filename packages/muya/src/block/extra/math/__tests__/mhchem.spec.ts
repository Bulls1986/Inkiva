import { describe, expect, it } from 'vitest';
import { loadKatex } from '../../../../utils/katexLoader';
import '../mathPreview';

describe('mhchem (\\ce) extension registration', () => {
    it('patches the same katex instance the renderers use', async () => {
        const katex = await loadKatex();
        expect(() =>
            katex.renderToString('\\ce{Zn^2+ <=> Zn(OH)2}', {
                displayMode: true,
            }),
        ).not.toThrow();
    });
});
