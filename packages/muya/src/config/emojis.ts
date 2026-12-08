export interface Emoji {
    emoji: string;
    description: string;
    category: string;
    aliases: string[];
    tags: string[];
}

// The emoji dataset ships as a lazy JSON chunk (see `loadEmojiData`): it is
// fetched in the background at startup instead of weighing down the entry
// bundle. Until it resolves, lookups return `undefined` the same way an
// unknown alias does.
let emojiList: Emoji[] = [];
const emojisByAlias = new Map<string, Emoji>();
let emojiLoadPromise: Promise<Emoji[]> | null = null;

export function loadEmojiData(): Promise<Emoji[]> {
    emojiLoadPromise ??= (async () => {
        const mod = await import('./emojis.json');
        emojiList = ((mod as { default?: unknown }).default ?? mod) as unknown as Emoji[];
        for (const emoji of emojiList) {
            for (const alias of emoji.aliases) {
                emojisByAlias.set(alias, emoji);
            }
        }
        return emojiList;
    })();
    return emojiLoadPromise;
}

export function getEmojis(): Emoji[] {
    return emojiList;
}

export function getEmojiByAlias(alias: string): Emoji | undefined {
    return emojisByAlias.get(alias);
}
