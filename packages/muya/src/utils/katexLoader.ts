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
    if (isEmptyMacroMap(rawMacros)) {
        return katex.renderToString(math, {
            ...restOptions,
            maxExpand: options.maxExpand ?? DEFAULT_KATEX_MAX_EXPAND,
        });
    }
    const resolvedMacros = resolveKatexMacros(rawMacros);
    const macroKeys = Object.keys(resolvedMacros);
    if (macroKeys.length === 0) {
        return katex.renderToString(math, {
            ...restOptions,
            maxExpand: options.maxExpand ?? DEFAULT_KATEX_MAX_EXPAND,
        });
    }
    return katex.renderToString(math, {
        ...restOptions,
        macros: { ...resolvedMacros },
        maxExpand: options.maxExpand ?? DEFAULT_KATEX_MAX_EXPAND,
    });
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
