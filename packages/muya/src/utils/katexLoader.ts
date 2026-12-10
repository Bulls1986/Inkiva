type KatexModule = typeof import('katex/dist/katex.mjs');
type Katex = KatexModule['default'];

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
