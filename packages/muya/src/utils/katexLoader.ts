type KatexModule = typeof import('katex/dist/katex.mjs');
type Katex = KatexModule['default'];

export const DEFAULT_KATEX_MAX_EXPAND = 1000;

const FORBIDDEN_MACRO_KEYS = new Set(['__proto__', 'constructor', 'prototype']);

export function resolveKatexMacros(raw: unknown): Record<string, string> {
    let source: unknown = raw;
    if (typeof raw === 'string') {
        const trimmed = raw.trim();
        if (!trimmed)
            return {};
        try {
            source = JSON.parse(trimmed);
        }
        catch {
            return {};
        }
    }
    if (!source || typeof source !== 'object' || Array.isArray(source))
        return {};

    const resolved: Record<string, string> = {};
    for (const [key, value] of Object.entries(source as Record<string, unknown>)) {
        if (FORBIDDEN_MACRO_KEYS.has(key))
            continue;
        if (!key.startsWith('\\') || key.length < 2)
            continue;
        if (typeof value !== 'string')
            continue;
        resolved[key] = value;
    }
    return resolved;
}

function isEmptyMacroMap(raw: unknown): boolean {
    if (!raw || typeof raw !== 'object' || Array.isArray(raw))
        return true;
    for (const key in raw as Record<string, unknown>) {
        if (Object.hasOwn(raw as object, key))
            return false;
    }
    return true;
}

export function getKatexMacrosCacheKey(raw: unknown): string {
    if (isEmptyMacroMap(raw))
        return '';
    const resolved = resolveKatexMacros(raw);
    const keys = Object.keys(resolved).sort();
    if (keys.length === 0)
        return '';
    return keys.map(k => `${k}=${resolved[k]}`).join('\u0000');
}

export const KATEX_RENDER_CACHE_MAX_ENTRIES = 64;

let katexRenderCaches = new WeakMap<Katex, Map<string, string>>();

export function clearKatexRenderCache(katex?: Katex): void {
    if (katex) {
        katexRenderCaches.delete(katex);
        return;
    }
    katexRenderCaches = new WeakMap<Katex, Map<string, string>>();
}

function getKatexCache(katex: Katex): Map<string, string> {
    let cache = katexRenderCaches.get(katex);
    if (!cache) {
        cache = new Map<string, string>();
        katexRenderCaches.set(katex, cache);
    }
    return cache;
}

export function renderKatexString(
    katex: Katex,
    math: string,
    options: {
        displayMode?: boolean;
        throwOnError?: boolean;
        macros?: Record<string, string>;
        maxExpand?: number;
    } = {},
): string {
    const { macros: rawMacros, ...restOptions } = options;
    const maxExpand = options.maxExpand ?? DEFAULT_KATEX_MAX_EXPAND;
    const macrosKey = getKatexMacrosCacheKey(rawMacros);
    const cacheKey = `${restOptions.displayMode ? 'D' : 'I'}\u0000${maxExpand}\u0000${restOptions.throwOnError ? '1' : '0'}\u0000${macrosKey}\u0000${math}`;
    const cache = getKatexCache(katex);
    const cached = cache.get(cacheKey);
    if (cached !== undefined) {
        cache.delete(cacheKey);
        cache.set(cacheKey, cached);
        return cached;
    }

    let html: string;
    if (isEmptyMacroMap(rawMacros) || macrosKey.length === 0) {
        html = katex.renderToString(math, {
            ...restOptions,
            maxExpand,
        });
    }
    else {
        const resolvedMacros = resolveKatexMacros(rawMacros);
        html = katex.renderToString(math, {
            ...restOptions,
            macros: { ...resolvedMacros },
            maxExpand,
        });
    }

    if (cache.size >= KATEX_RENDER_CACHE_MAX_ENTRIES) {
        const oldestKey = cache.keys().next().value;
        if (oldestKey !== undefined)
            cache.delete(oldestKey);
    }
    cache.set(cacheKey, html);
    return html;
}

// KaTeX is fetched as a lazy chunk: the editor renders math placeholders on
// first paint and re-renders once the module resolves. Callers that need the
// rendered output synchronously await `loadKatex()` first.
let katexInstance: Katex | null = null;
let katexLoadPromise: Promise<Katex> | null = null;
const loadedCallbacks = new Set<() => void>();

export function getKatex(): Katex | null {
    return katexInstance;
}

export function onKatexLoaded(callback: () => void): void {
    if (katexInstance) {
        callback();
        return;
    }
    loadedCallbacks.add(callback);
}

export function offKatexLoaded(callback: () => void): void {
    loadedCallbacks.delete(callback);
}

export function loadKatex(): Promise<Katex> {
    katexLoadPromise ??= Promise.all([
        import('katex/dist/katex.mjs'),
        import('katex/dist/contrib/mhchem.mjs'),
    ]).then(([mod]) => {
        katexInstance = mod.default;
        for (const callback of loadedCallbacks)
            callback();
        loadedCallbacks.clear();
        return katexInstance;
    });
    return katexLoadPromise;
}
