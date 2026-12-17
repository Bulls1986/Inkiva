// @vitest-environment jsdom
import { beforeEach, describe, expect, it, vi } from 'vitest';

const loadRenderer = vi.fn();
const renderMermaid = vi.fn();

vi.mock('../index', () => ({
    default: loadRenderer,
}));

vi.mock('../mermaid', () => ({
    normalizeMermaidSource: (source: string) => source.replace(/\r\n?/g, '\n'),
    renderMermaid,
}));

const { renderDiagram } = await import('../renderer');

function options(
    target: HTMLElement,
    type: 'mermaid' | 'plantuml' | 'd2' | 'typst' | 'vega-lite' | 'flowchart' | 'sequence',
    code = '{}',
) {
    return {
        type,
        code,
        target,
        mermaidTheme: 'default',
        vegaTheme: 'latimes',
        sequenceTheme: 'hand' as const,
    };
}

beforeEach(() => {
    loadRenderer.mockReset();
    renderMermaid.mockReset();
});

describe('renderDiagram adapter', () => {
    it('passes Mermaid source with line endings preserved and returns SVG', async () => {
        renderMermaid.mockResolvedValue({ svg: '<svg></svg>' });
        const target = document.createElement('div');

        const result = await renderDiagram(options(
            target,
            'mermaid',
            'graph TD\r\n  A --> B',
        ));

        expect(renderMermaid).toHaveBeenCalledWith('graph TD\n  A --> B', 'default');
        expect(result.svg).toBe('<svg></svg>');
    });

    it('stages Vega-Lite output, commits it, and finalizes the old view', async () => {
        const oldView = {
            finalize: vi.fn(),
        };
        const newView = {
            finalize: vi.fn(),
        };
        let renderCount = 0;
        const render = vi.fn((target: HTMLElement) => {
            target.innerHTML = '<svg data-chart="new"></svg>';
            const view = renderCount++ === 0
                ? oldView
                : newView;
            return Promise.resolve({ view });
        });
        loadRenderer.mockResolvedValue(render);
        const target = document.createElement('div');

        const first = await renderDiagram(options(target, 'vega-lite'));
        first.commit?.();
        // Simulate an already committed chart owned by the target. The next
        // render must release it before taking ownership of the new view.
        const second = await renderDiagram(options(target, 'vega-lite'));
        second.commit?.();

        expect(render.mock.calls[0][0]).not.toBe(target);
        expect(target.querySelector('[data-chart="new"]')).not.toBeNull();
        second.dispose();
        expect(oldView.finalize).toHaveBeenCalledTimes(1);
        expect(newView.finalize).toHaveBeenCalledTimes(1);
    });

    it('adds a viewBox to fixed-size flowchart output', async () => {
        const render = {
            parse: vi.fn(() => ({
                drawSVG: vi.fn((target: HTMLElement) => {
                    target.innerHTML = '<svg width="640" height="480"></svg>';
                }),
            })),
        };
        loadRenderer.mockResolvedValue(render);
        const target = document.createElement('div');

        const result = await renderDiagram(options(target, 'flowchart', 'st=>start: Start'));
        result.commit?.();

        expect(target.querySelector('svg')?.getAttribute('viewBox')).toBe('0 0 640 480');
    });

    it('stages asynchronous sequence output until it is ready to commit', async () => {
        const drawSVG = vi.fn((target: HTMLElement) => {
            setTimeout(() => {
                target.innerHTML = '<svg width="320" height="240"></svg>';
            }, 0);
        });
        loadRenderer.mockResolvedValue({
            parse: vi.fn(() => ({ drawSVG })),
        });
        const target = document.createElement('div');

        const result = await renderDiagram(options(target, 'sequence', 'Alice->Bob: Hi'));

        expect(target.childElementCount).toBe(0);
        result.commit?.();
        expect(target.querySelector('svg')?.getAttribute('viewBox')).toBe('0 0 320 240');
    });

    it('renders a safe readable fallback card when a Tier 2 diagram renderer is unregistered', async () => {
        loadRenderer.mockRejectedValue(new Error('Unknown diagram name vega-lite'));
        const target = document.createElement('div');
        const source = '{"mark":"<script>alert(1)</script>"}';

        const result = await renderDiagram({
            ...options(target, 'vega-lite', source),
            fallbackMessage: 'Custom fallback hint',
        });
        result.commit?.();

        const fallback = target.querySelector('.mu-diagram-fallback');
        expect(fallback).not.toBeNull();
        expect(fallback?.getAttribute('data-diagram-type')).toBe('vega-lite');
        expect(target.querySelector('.mu-diagram-fallback-hint')?.textContent).toBe('Custom fallback hint');
        expect(target.querySelector('.mu-diagram-fallback-source code')?.textContent).toBe(source);
        expect(target.querySelector('script')).toBeNull();
    });

    it('falls back gracefully for flowchart and sequence when loader returns undefined', async () => {
        loadRenderer.mockResolvedValue(undefined);
        for (const type of ['flowchart', 'sequence'] as const) {
            const target = document.createElement('div');
            const result = await renderDiagram(options(target, type, 'A->B: hi'));
            result.commit?.();
            expect(target.querySelector('.mu-diagram-fallback')?.getAttribute('data-diagram-type')).toBe(type);
            expect(target.querySelector('.mu-diagram-fallback-source code')?.textContent).toBe('A->B: hi');
        }
    });

    it('renders typst via externalDiagramRenderer with sanitization and missing-CLI banner fallback', async () => {
        const targetOk = document.createElement('div');
        const resOk = await renderDiagram({
            ...options(targetOk, 'typst', '= Hello'),
            externalDiagramRenderer: async () => ({
                status: 'ok',
                svg: '<svg width="120" height="40"><script>alert(1)</script><rect width="10" height="10"/></svg>',
            }),
        });
        resOk.commit?.();
        expect(targetOk.querySelector('svg')?.getAttribute('viewBox')).toBe('0 0 120 40');
        expect(targetOk.querySelector('script')).toBeNull();

        const targetMissing = document.createElement('div');
        const resMissing = await renderDiagram(options(targetMissing, 'typst', '= Hello'));
        resMissing.commit?.();
        const banner = targetMissing.querySelector('.mu-diagram-cli-banner');
        expect(banner?.getAttribute('data-diagram-cli')).toBe('typst');
        expect(targetMissing.querySelector('.mu-diagram-cli-install')?.getAttribute('data-install-url')).toContain('typst.app');
    });
});
