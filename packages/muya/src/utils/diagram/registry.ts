export type DiagramRendererLoader = () => Promise<unknown>;
export type DiagramFallbackHandler = (name: string, error?: unknown) => unknown | Promise<unknown>;

export class DiagramRegistry {
    private readonly _loaders = new Map<string, DiagramRendererLoader>();
    private readonly _cache = new Map<string, unknown>();
    private _fallback: DiagramFallbackHandler | null = null;

    register(name: string, loader: DiagramRendererLoader): void {
        this._loaders.set(name, loader);
        this._cache.delete(name);
    }

    unregister(name: string): boolean {
        this._cache.delete(name);
        return this._loaders.delete(name);
    }

    has(name: string): boolean {
        return this._loaders.has(name);
    }

    list(): string[] {
        return Array.from(this._loaders.keys());
    }

    setFallback(handler: DiagramFallbackHandler | null): void {
        this._fallback = handler;
    }

    clearCache(name?: string): void {
        if (name !== undefined) {
            this._cache.delete(name);
        }
        else {
            this._cache.clear();
        }
    }

    async load(name: string): Promise<unknown> {
        if (this._cache.has(name)) {
            return this._cache.get(name);
        }

        const loader = this._loaders.get(name);
        if (!loader) {
            if (this._fallback) {
                return this._fallback(name);
            }
            throw new Error(`Unknown diagram name ${name}`);
        }

        try {
            const mod = await loader();
            const resolved = (mod && typeof mod === 'object' && 'default' in mod)
                ? (mod as { default: unknown }).default
                : mod;
            this._cache.set(name, resolved);
            return resolved;
        }
        catch (err) {
            if (this._fallback) {
                return this._fallback(name, err);
            }
            throw err;
        }
    }
}

export function createDefaultDiagramRegistry(): DiagramRegistry {
    const registry = new DiagramRegistry();
    registry.register('plantuml', () => import('./plantuml'));
    registry.register('mermaid', () => import('mermaid'));
    registry.register('vega-lite', () => import('vega-embed'));
    registry.register('flowchart', () => import('flowchart.js'));
    registry.register('sequence', () => import('./sequence'));
    return registry;
}

export const defaultDiagramRegistry = createDefaultDiagramRegistry();
