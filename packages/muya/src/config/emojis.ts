export interface IEmoji {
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
let emojiList: IEmoji[] = [];
const emojisByAlias = new Map<string, IEmoji>();
let emojiLoadPromise: Promise<IEmoji[]> | null = null;

// The JSON chunk is an untyped dynamic import: narrow it once at this single
// trusted boundary instead of leaking casts through the call sites.
function readEmojiDataset(mod: unknown): IEmoji[] {
    const raw: unknown = (mod as { default?: unknown }).default ?? mod;
    if (!Array.isArray(raw)) {
        throw new TypeError('emoji dataset did not resolve to an array');
    }
    return raw as IEmoji[];
}

export function loadEmojiData(): Promise<IEmoji[]> {
    emojiLoadPromise ??= (async () => {
        emojiList = readEmojiDataset(await import('./emojis.json'));
        for (const emoji of emojiList) {
            for (const alias of emoji.aliases) {
                emojisByAlias.set(alias, emoji);
            }
        }
        return emojiList;
    })();
    return emojiLoadPromise;
}

export function getEmojis(): IEmoji[] {
    return emojiList;
}

export function getEmojiByAlias(alias: string): IEmoji | undefined {
    return emojisByAlias.get(alias);
}
