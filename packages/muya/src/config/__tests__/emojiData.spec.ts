import { describe, expect, it } from 'vitest';
import { getEmojiByAlias, getEmojis, loadEmojiData } from '../emojis';

describe('emoji data', () => {
    it('loads the original compact dataset', async () => {
        const emojis = await loadEmojiData();
        expect(getEmojis()).toBe(emojis);
        expect(emojis.length).toBeGreaterThan(1000);
        expect(emojis[0].emoji).toBe('😀');
        expect(emojis[0].aliases).toContain('grinning');
    });

    it('looks up emojis by alias in O(1)', () => {
        expect(getEmojiByAlias('smile')?.emoji).toBe('😄');
        expect(getEmojiByAlias('grinning')?.emoji).toBe('😀');
        expect(getEmojiByAlias('not-an-emoji')).toBeUndefined();
    });
});
