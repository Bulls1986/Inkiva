import type { IEmoji as EmojiType } from '../../config/emojis';
import { getEmojis, loadEmojiData } from '../../config/emojis';

let emojisForSearch: Record<string, EmojiType[]> | null = null;

function buildSearchIndex(): Record<string, EmojiType[]> {
    if (emojisForSearch)
        return emojisForSearch;

    const index: Record<string, EmojiType[]> = {};
    for (const emoji of getEmojis()) {
        if (index[emoji.category])
            index[emoji.category].push(emoji);
        else
            index[emoji.category] = [emoji];
    }
    emojisForSearch = index;
    return index;
}

class Emoji {
    // cache key is the search text, and the value is search results by category.
    private _cache: Map<string, Record<string, EmojiType[]>> = new Map();

    async search(text: string): Promise<Record<string, EmojiType[]>> {
        const { _cache: cache } = this;
        if (cache.has(text))
            return cache.get(text)!;

        // The dataset is a lazy chunk with no eager preload, and this search is
        // usually its first consumer. Await it before building the index: a
        // synchronous build here would memoize an empty index forever.
        await loadEmojiData();
        const emojisForSearch = buildSearchIndex();
        const { default: Fuse } = await import('fuse.js');
        const result: Record<string, EmojiType[]> = {};

        Object.keys(emojisForSearch).forEach((category) => {
            const fuse = new Fuse(emojisForSearch[category], {
                includeScore: true,
                keys: ['aliases', 'tags'],
            });
            const list = fuse.search(text).map(i => i.item);
            if (list.length)
                result[category] = list;
        });
        cache.set(text, result);

        return result;
    }

    destroy() {
        return this._cache.clear();
    }
}

export default Emoji;
