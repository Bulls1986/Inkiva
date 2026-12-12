import { describe, expect, it, vi } from 'vitest';
import { createDefaultDiagramRegistry, DiagramRegistry } from '../registry';

describe('diagramRegistry (Seam 1)', () => {
    it('registers, caches, and unregisters custom diagram loaders', async () => {
        const registry = new DiagramRegistry();
        const loader = vi.fn(async () => ({
            default: {
                render: () => '<svg />',
            },
        }));

        registry.register('custom-chart', loader);
        expect(registry.has('custom-chart')).toBe(true);
        expect(registry.list()).toContain('custom-chart');

        const first = await registry.load('custom-chart');
        const second = await registry.load('custom-chart');
        expect(first).toBe(second);
        expect(loader).toHaveBeenCalledTimes(1);

        expect(registry.unregister('custom-chart')).toBe(true);
        expect(registry.has('custom-chart')).toBe(false);
    });

    it('invokes fallback safely when diagram type is unregistered or loader fails', async () => {
        const registry = new DiagramRegistry();
        await expect(registry.load('missing')).rejects.toThrow('Unknown diagram name missing');

        const fallback = vi.fn((name: string) => ({ fallbackFor: name }));
        registry.setFallback(fallback);

        await expect(registry.load('missing')).resolves.toEqual({ fallbackFor: 'missing' });

        registry.register('broken', async () => {
            throw new Error('module unavailable');
        });
        await expect(registry.load('broken')).resolves.toEqual({ fallbackFor: 'broken' });
        expect(fallback).toHaveBeenCalledTimes(2);
    });

    it('pre-registers Tier 1 diagram renderers and leaves Tier 2 extensible', async () => {
        const registry = createDefaultDiagramRegistry();
        expect(registry.list()).toEqual(
            expect.arrayContaining(['plantuml', 'mermaid']),
        );
        expect(registry.has('vega-lite')).toBe(false);
        expect(registry.has('flowchart')).toBe(false);
        expect(registry.has('sequence')).toBe(false);

        const vegaRenderer = vi.fn();
        registry.register('vega-lite', async () => ({ default: vegaRenderer }));
        expect(registry.has('vega-lite')).toBe(true);
        await expect(registry.load('vega-lite')).resolves.toBe(vegaRenderer);
    });
});
