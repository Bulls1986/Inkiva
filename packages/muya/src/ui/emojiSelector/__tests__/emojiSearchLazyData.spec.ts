import { describe, expect, it } from 'vitest';
import Emoji from '../emoji';

// The emoji dataset is a lazy JSON chunk with no eager preload. The selector
// search is usually the first consumer to run, so it must await the dataset
// instead of building (and permanently memoizing) an empty search index.

describe('emoji selector search — lazy emoji dataset', () => {
    it('returns matches for a search fired before any explicit loadEmojiData()', async () => {
        const emoji = new Emoji();
        const result = await emoji.search('smile');
        const total = Object.values(result).reduce((n, list) => n + list.length, 0);
        expect(total).toBeGreaterThan(0);
    });

    it('does not poison the memoized index with a pre-load search', async () => {
        const emoji = new Emoji();
        // A second search on the same instance must still find the dataset
        // even if an earlier call raced the chunk load.
        const first = await emoji.search('smile');
        const second = await emoji.search('smile');
        const total = (result: Record<string, unknown[]>) =>
            Object.values(result).reduce((n, list) => n + list.length, 0);
        expect(total(first)).toBe(total(second));
        expect(total(second)).toBeGreaterThan(0);
    });
});
