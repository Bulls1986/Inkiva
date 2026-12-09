import { describe, expect, it } from 'vitest';
import { loadEmojiData } from '../../config/emojis';
import { validEmoji } from '../emoji';

describe('validEmoji', () => {
    it('resolves aliases without scanning the dataset', async () => {
        await loadEmojiData();
        expect(validEmoji('grinning')?.description).toBe('grinning face');
        expect(validEmoji('not-an-emoji')).toBeUndefined();
    });
});
