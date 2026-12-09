import { describe, expect, it, vi } from 'vitest';

// The emoji dataset ships as a lazy JSON chunk and nothing preloads it during
// startup anymore. Renderers that read it synchronously need a katexLoader
// shaped contract to (a) tell "not loaded yet" apart from "unknown alias" and
// (b) re-render once the data lands. These tests pin that contract.

async function freshEmojis(): Promise<typeof import('../emojis')> {
    // config/emojis.ts is a leaf module (dataset + maps only), so a module
    // reset per test is cheap and keeps every case on clean load state.
    vi.resetModules();
    return await import('../emojis');
}

describe('emoji data — lazy-load notification contract', () => {
    it('isEmojiDataLoaded() flips from false to true when loadEmojiData() resolves', async () => {
        const emojis = await freshEmojis();
        expect(typeof emojis.isEmojiDataLoaded).toBe('function');
        expect(emojis.isEmojiDataLoaded()).toBe(false);
        await emojis.loadEmojiData();
        expect(emojis.isEmojiDataLoaded()).toBe(true);
    });

    it('fires callbacks registered before the load exactly once when it lands', async () => {
        const emojis = await freshEmojis();
        expect(typeof emojis.onEmojiLoaded).toBe('function');
        let calls = 0;
        emojis.onEmojiLoaded(() => {
            calls++;
        });
        expect(calls).toBe(0);
        await emojis.loadEmojiData();
        expect(calls).toBe(1);
    });

    it('fires callbacks registered after the load immediately', async () => {
        const emojis = await freshEmojis();
        await emojis.loadEmojiData();
        let calls = 0;
        emojis.onEmojiLoaded(() => {
            calls++;
        });
        expect(calls).toBe(1);
    });

    it('offEmojiLoaded removes a pending callback before the load lands', async () => {
        const emojis = await freshEmojis();
        expect(typeof emojis.offEmojiLoaded).toBe('function');
        let calls = 0;
        const callback = () => {
            calls++;
        };
        emojis.onEmojiLoaded(callback);
        emojis.offEmojiLoaded(callback);
        await emojis.loadEmojiData();
        expect(calls).toBe(0);
    });
});
