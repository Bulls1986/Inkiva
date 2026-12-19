// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
    clearKatexRenderCache,
    renderKatexString,
} from '../../../utils/katexLoader';
import DiagramBlock from '../diagram';
import MathBlock from '../math';
import MathPreview from '../math/mathPreview';
import { serializeSvgToDataUrl } from '../shared/blockToolbar';

describe('bl-040 diagram/math lazy render, LRU cache, and floating toolbar', () => {
    afterEach(() => {
        clearKatexRenderCache();
        vi.unstubAllGlobals();
        vi.restoreAllMocks();
    });

    it('caches KaTeX render results in a bounded 64-entry LRU and isolates katexMacros', () => {
        const renderToString = vi.fn((math: string, opts?: { macros?: Record<string, string> }) => {
            const macroCount = opts?.macros
                ? Object.keys(opts.macros).length
                : 0;
            return `<span data-m="${macroCount}">${math}</span>`;
        });
        const mockKatex = { renderToString } as unknown as Parameters<typeof renderKatexString>[0];

        // Cache hit for identical math + options
        const first = renderKatexString(mockKatex, 'x^2', { displayMode: true });
        const second = renderKatexString(mockKatex, 'x^2', { displayMode: true });
        expect(first).toBe(second);
        expect(renderToString).toHaveBeenCalledTimes(1);

        // Different katexMacros must not collide
        const withMacros = renderKatexString(mockKatex, 'x^2', {
            displayMode: true,
            macros: { '\\R': '\\mathbb{R}' },
        });
        expect(withMacros).toBe('<span data-m="1">x^2</span>');
        expect(renderToString).toHaveBeenCalledTimes(2);

        // Fill > 64 distinct entries to evict oldest ('x^2' without macros)
        for (let i = 0; i < 65; i++) {
            renderKatexString(mockKatex, `eq_${i}`, { displayMode: true });
        }
        expect(renderToString).toHaveBeenCalledTimes(67);

        // 'x^2' without macros was evicted, so it must re-render
        renderKatexString(mockKatex, 'x^2', { displayMode: true });
        expect(renderToString).toHaveBeenCalledTimes(68);
    });

    it('lazy-renders MathPreview with IntersectionObserver rootMargin 400px 0px and disconnects on dispose', () => {
        const observe = vi.fn();
        const disconnect = vi.fn();
        let capturedCallback: IntersectionObserverCallback | null = null;
        let capturedOptions: IntersectionObserverInit | undefined;

        class MockIntersectionObserver {
            constructor(cb: IntersectionObserverCallback, options?: IntersectionObserverInit) {
                capturedCallback = cb;
                capturedOptions = options;
            }

            observe = observe;
            disconnect = disconnect;
            unobserve = vi.fn();
            takeRecords = vi.fn(() => []);
            root = null;
            rootMargin = '';
            thresholds = [];
        }

        vi.stubGlobal('IntersectionObserver', MockIntersectionObserver);

        const mockMuya = {
            destroyed: false,
            options: { katexMacros: {} },
            i18n: {
                t: (k: string) => k,
            },
            eventCenter: {
                emit: vi.fn(),
            },
        } as unknown as ConstructorParameters<typeof MathPreview>[0];

        const preview = MathPreview.create(mockMuya, {
            name: 'math-block',
            text: 'E = mc^2',
            meta: { mathStyle: '' },
        });

        expect(capturedOptions?.rootMargin).toBe('400px 0px');
        expect(observe).toHaveBeenCalledWith(preview.domNode);
        expect(preview.domNode?.getAttribute('data-math-lazy')).toBe('pending');

        // Simulate entering viewport
        capturedCallback!(
            [
                { isIntersecting: true, intersectionRatio: 1 } as IntersectionObserverEntry,
            ],
            {} as IntersectionObserver,
        );
        expect(preview.domNode?.hasAttribute('data-math-lazy')).toBe(false);
        expect(disconnect).toHaveBeenCalledTimes(1);

        preview.dispose();
        expect(disconnect).toHaveBeenCalledTimes(1);
    });

    it('attaches .mu-diagram-toolbar to DiagramBlock with copy SVG, zoom, edit, and readOnly guard', async () => {
        const emit = vi.fn();
        const writeText = vi.fn<(text: string) => Promise<void>>(async () => undefined);
        vi.stubGlobal('navigator', {
            clipboard: { writeText },
        });

        const mockMuya = {
            destroyed: false,
            options: { readOnly: false },
            i18n: {
                t: (k: string) => k,
            },
            eventCenter: { emit },
        } as unknown as ConstructorParameters<typeof DiagramBlock>[0];

        const diagramBlock = new DiagramBlock(mockMuya, {
            name: 'diagram',
            text: 'graph TD; A-->B;',
            meta: { type: 'mermaid', lang: 'mermaid' },
        });

        const previewDiv = document.createElement('div');
        previewDiv.className = 'mu-diagram-preview';
        previewDiv.innerHTML = '<svg viewBox="0 0 10 10"><rect width="10" height="10"/></svg>';
        diagramBlock.domNode!.appendChild(previewDiv);

        const toolbar = diagramBlock.domNode!.querySelector('.mu-diagram-toolbar');
        expect(toolbar).not.toBeNull();

        const copyBtn = toolbar!.querySelector('[data-action="copy"]') as HTMLButtonElement;
        const zoomBtn = toolbar!.querySelector('[data-action="zoom"]') as HTMLButtonElement;
        const editBtn = toolbar!.querySelector('[data-action="edit"]') as HTMLButtonElement;

        expect(copyBtn).not.toBeNull();
        expect(zoomBtn).not.toBeNull();
        expect(editBtn).not.toBeNull();
        expect(editBtn.hidden).toBe(false);

        // Copy SVG
        copyBtn.click();
        await Promise.resolve();
        expect(writeText).toHaveBeenCalledTimes(1);
        expect(writeText.mock.calls[0][0]).toContain('<svg');
        expect(copyBtn.getAttribute('data-copied')).toBe('true');

        // Zoom -> emits muya-diagram-zoom with SVG data URL
        zoomBtn.click();
        expect(emit).toHaveBeenCalledWith(
            'muya-diagram-zoom',
            expect.objectContaining({
                src: expect.stringContaining('data:image/svg+xml;charset=utf-8,'),
            }),
        );

        // readOnly hides & disables edit button while keeping copy & zoom available
        mockMuya.options.readOnly = true;
        diagramBlock.domNode!.dispatchEvent(new Event('mouseenter'));
        expect(editBtn.hidden).toBe(true);
        expect(editBtn.disabled).toBe(true);
        expect(copyBtn.hidden).toBe(false);
        expect(zoomBtn.hidden).toBe(false);

        diagramBlock.dispose();
        expect(diagramBlock.domNode!.querySelector('.mu-diagram-toolbar')).toBeNull();
    });

    it('attaches .mu-diagram-toolbar to MathBlock for copying LaTeX source', async () => {
        const writeText = vi.fn<(text: string) => Promise<void>>(async () => undefined);
        vi.stubGlobal('navigator', {
            clipboard: { writeText },
        });

        const mockMuya = {
            destroyed: false,
            options: { readOnly: false },
            i18n: {
                t: (k: string) => k,
            },
            eventCenter: {
                emit: vi.fn(),
            },
        } as unknown as ConstructorParameters<typeof MathBlock>[0];

        const mathBlock = new MathBlock(mockMuya, {
            name: 'math-block',
            text: '\\frac{1}{2}',
            meta: { mathStyle: '' },
        });
        const contentStub = {
            text: '\\frac{1}{2}',
            setCursor: vi.fn(),
        };
        vi.spyOn(mathBlock, 'firstContentInDescendant').mockReturnValue(contentStub as never);

        const toolbar = mathBlock.domNode!.querySelector('.mu-diagram-toolbar');
        expect(toolbar).not.toBeNull();

        const copyBtn = toolbar!.querySelector('[data-action="copy"]') as HTMLButtonElement;
        const editBtn = toolbar!.querySelector('[data-action="edit"]') as HTMLButtonElement;
        copyBtn.click();
        await Promise.resolve();
        expect(writeText).toHaveBeenCalledWith('\\frac{1}{2}');

        editBtn.click();
        expect(contentStub.setCursor).toHaveBeenCalledWith(0, 0);

        mathBlock.dispose();
    });

    it('serializes Mermaid sequenceDiagram SVG with explicit numeric width/height from viewBox and strips percentage width', () => {
        const container = document.createElement('div');
        container.innerHTML = '<svg id="muya-mermaid-1" width="100%" style="max-width: 1412px; width: 100%;" viewBox="-50 -10 1412 1039"><g></g></svg>';
        const svg = container.querySelector('svg') as SVGElement;

        const dataUrl = serializeSvgToDataUrl(svg);
        const rawSvg = decodeURIComponent(dataUrl.replace('data:image/svg+xml;charset=utf-8,', ''));

        expect(rawSvg).toContain('xmlns="http://www.w3.org/2000/svg"');
        expect(rawSvg).not.toContain('width="100%"');
        expect(rawSvg).toContain('width="1412"');
        expect(rawSvg).toContain('height="1039"');
    });

    it('falls back to getBoundingClientRect() when SVG lacks viewBox and has percentage dimensions', () => {
        const container = document.createElement('div');
        container.innerHTML = '<svg width="100%" height="100%" style="width: 100%; height: 100%;"><rect width="10" height="10"/></svg>';
        const svg = container.querySelector('svg') as SVGElement;
        vi.spyOn(svg, 'getBoundingClientRect').mockReturnValue({
            width: 640,
            height: 320,
            top: 0,
            left: 0,
            right: 640,
            bottom: 320,
            x: 0,
            y: 0,
            toJSON: () => ({}),
        });

        const dataUrl = serializeSvgToDataUrl(svg);
        const rawSvg = decodeURIComponent(dataUrl.replace('data:image/svg+xml;charset=utf-8,', ''));

        expect(rawSvg).not.toContain('width="100%"');
        expect(rawSvg).not.toContain('height="100%"');
        expect(rawSvg).toContain('width="640"');
        expect(rawSvg).toContain('height="320"');
        expect(rawSvg).toContain('viewBox="0 0 640 320"');
    });

    it('converts physical CSS length units (pt, cm, mm, in) to px when SVG lacks viewBox and rect', () => {
        const typstContainer = document.createElement('div');
        typstContainer.innerHTML = '<svg width="595pt" height="10cm"><rect width="10" height="10"/></svg>';
        const typstSvg = typstContainer.querySelector('svg') as SVGElement;

        const typstRaw = decodeURIComponent(
            serializeSvgToDataUrl(typstSvg).replace('data:image/svg+xml;charset=utf-8,', ''),
        );
        expect(typstRaw).toContain('width="793.33"');
        expect(typstRaw).toContain('height="377.95"');
        expect(typstRaw).toContain('viewBox="0 0 793.33 377.95"');

        const d2Container = document.createElement('div');
        d2Container.innerHTML = '<svg width="2in" height="25.4mm"><rect width="10" height="10"/></svg>';
        const d2Svg = d2Container.querySelector('svg') as SVGElement;

        const d2Raw = decodeURIComponent(
            serializeSvgToDataUrl(d2Svg).replace('data:image/svg+xml;charset=utf-8,', ''),
        );
        expect(d2Raw).toContain('width="192"');
        expect(d2Raw).toContain('height="96"');
        expect(d2Raw).toContain('viewBox="0 0 192 96"');
    });

    it('includes diagramType in muya-diagram-zoom payload for both inline SVG and remote PlantUML img', () => {
        const emit = vi.fn();
        const mockMuya = {
            destroyed: false,
            options: { readOnly: false },
            i18n: {
                t: (k: string) => k,
            },
            eventCenter: { emit },
        } as unknown as ConstructorParameters<typeof DiagramBlock>[0];

        const plantumlBlock = new DiagramBlock(mockMuya, {
            name: 'diagram',
            text: '@startuml\nA -> B\n@enduml',
            meta: { type: 'plantuml', lang: 'plantuml' },
        });
        const previewDiv = document.createElement('div');
        previewDiv.className = 'mu-diagram-preview';
        const img = document.createElement('img');
        img.src = 'https://www.plantuml.com/plantuml/svg/SoWkIImgAStDuNBAJrBGjLDmpCbCJbMmKiX8pSd9vt98pKi1IW80';
        img.alt = 'PlantUML diagram';
        previewDiv.appendChild(img);
        plantumlBlock.domNode!.appendChild(previewDiv);

        const zoomBtn = plantumlBlock.domNode!.querySelector('[data-action="zoom"]') as HTMLButtonElement;
        zoomBtn.click();

        expect(emit).toHaveBeenCalledWith(
            'muya-diagram-zoom',
            expect.objectContaining({
                src: img.src,
                diagramType: 'plantuml',
            }),
        );

        plantumlBlock.dispose();
    });
});
