// @vitest-environment happy-dom
import type { Muya } from '../../../../muya';
import type { IDiagramMeta, IDiagramState } from '../../../../state/types';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { CLASS_NAMES } from '../../../../config';
import I18n from '../../../../i18n';
import { en } from '../../../../locales/en';
import { zhCN } from '../../../../locales/zh-CN';
import { DEFAULT_DIAGRAM_HEIGHT_HINT } from '../diagramHeightHint';
import DiagramPreview, { DIAGRAM_RENDER_DEBOUNCE_MS } from '../diagramPreview';
import DiagramBlock from '../index';

// The diagram renderer (`utils/diagram` default export) dynamically imports
// heavy renderer packages (mermaid / vega / flowchart) that don't load under
// happy-dom. We mock the loader so valid Mermaid rendering can still exercise
// the real preview -> adapter -> Mermaid API path, while invalid diagrams can
// throw a controlled message we assert is sanitized.
const loadRendererMock = vi.fn();
vi.mock('../../../../utils/diagram', () => ({
    default: (...args: unknown[]) => loadRendererMock(...args),
}));

const bootedHosts: HTMLElement[] = [];
const bootedPreviews: DiagramPreview[] = [];

beforeEach(() => {
    vi.stubGlobal('IntersectionObserver', undefined);
});

class TestIntersectionObserver {
    static instances: TestIntersectionObserver[] = [];
    private readonly _callback: IntersectionObserverCallback;
    private _target: Element | null = null;

    constructor(callback: IntersectionObserverCallback) {
        this._callback = callback;
        TestIntersectionObserver.instances.push(this);
    }

    observe(target: Element) {
        this._target = target;
    }

    disconnect() {
        this._target = null;
    }

    trigger(isIntersecting: boolean) {
        if (!this._target) {
            return;
        }

        this._callback([
            {
                target: this._target,
                isIntersecting,
                intersectionRatio: isIntersecting ? 1 : 0,
            } as IntersectionObserverEntry,
        ], this as unknown as IntersectionObserver);
    }
}

afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
    TestIntersectionObserver.instances = [];
    while (bootedPreviews.length) bootedPreviews.pop()!.dispose();
    while (bootedHosts.length) bootedHosts.pop()!.remove();
    loadRendererMock.mockReset();
});

// Build a structurally-typed fake `Muya` carrying only what DiagramPreview
// touches: an `i18n` with `.t(key)` and `options` with the diagram themes.
function makeFakeMuya(locale = en): { muya: Muya; i18n: I18n } {
    const domNode = document.createElement('div');
    domNode.style.overflowY = 'auto';
    const muya = {
        domNode,
        options: {
            mermaidTheme: 'default',
            vegaTheme: 'default',
            sequenceTheme: 'hand',
        },
    } as unknown as Muya;
    const i18n = new I18n(muya, locale);
    (muya as unknown as { i18n: I18n }).i18n = i18n;
    return { muya, i18n };
}

function makeState(text: string, type: IDiagramMeta['type'] = 'mermaid'): IDiagramState {
    return {
        name: 'diagram',
        text,
        meta: { lang: 'yaml', type },
    };
}

// DiagramPreview's constructor fires `update()` unawaited. To get a
// deterministic DOM, construct it, then await our own `update()` call.
function makePreview(text: string, type: IDiagramMeta['type'] = 'mermaid', locale = en) {
    const { muya, i18n } = makeFakeMuya(locale);
    const preview = new DiagramPreview(muya, makeState(text, type));
    bootedPreviews.push(preview);
    bootedHosts.push(preview.domNode!);
    return { preview, muya, i18n };
}

function mountPreview(preview: DiagramPreview, active = false) {
    const blockNode = document.createElement('figure');
    blockNode.className = 'mu-diagram-block';
    blockNode.append(preview.domNode!);
    preview.parent = {
        domNode: blockNode,
        active,
        firstContentInDescendant: vi.fn(),
    } as unknown as DiagramPreview['parent'];
    bootedHosts.push(blockNode);

    return blockNode;
}

describe('diagramPreview — empty state', () => {
    it('renders the empty-state class + localized "Empty Diagram" for empty code', async () => {
        const { preview } = makePreview('');
        await preview.update('');

        const html = preview.domNode!.innerHTML;
        expect(html).toContain(`class="${CLASS_NAMES.MU_EMPTY}"`);
        expect(CLASS_NAMES.MU_EMPTY).toBe('mu-empty');
        expect(html).toContain('Empty Diagram');
    });

    it('localizes the empty-state label via i18n (zh-CN)', async () => {
        const { preview } = makePreview('', 'mermaid', zhCN);
        await preview.update('');

        const html = preview.domNode!.innerHTML;
        expect(html).toContain(`class="${CLASS_NAMES.MU_EMPTY}"`);
        expect(html).toContain('空图表');
    });
});

describe('diagramPreview — lazy height restoration', () => {
    it('reserves a baseline height before the first render is ready', () => {
        const { preview } = makePreview('graph TD\n  A --> B');

        expect(preview.domNode!.style.minHeight).toBe(`${DEFAULT_DIAGRAM_HEIGHT_HINT}px`);
    });

    it('reuses the last successful rendered height as a lazy placeholder', async () => {
        loadRendererMock.mockResolvedValue({
            initialize: vi.fn(),
            registerIconPacks: vi.fn(),
            render: vi.fn().mockResolvedValue({
                svg: '<svg data-rendered="height-hint"></svg>',
            }),
        });

        const first = makePreview('graph TD\n  A --> B');
        await first.preview.update('graph TD\n  A --> B');
        Object.defineProperty(first.preview.domNode!, 'offsetHeight', {
            configurable: true,
            value: 640,
        });
        vi.spyOn(first.preview.domNode!, 'getBoundingClientRect').mockReturnValue({
            height: 640,
        } as DOMRect);
        first.preview.dispose();

        const second = makePreview('graph TD\n  A --> B');

        expect(second.preview.domNode!.style.minHeight).toBe('640px');
        expect(second.preview.domNode!.getAttribute('data-diagram-height-hint')).toBe('640');
    });
});

describe('diagramPreview — invalid / error state', () => {
    it('renders the error class + localized "Invalid Diagram Code" when the renderer throws', async () => {
        loadRendererMock.mockRejectedValue(new Error('Unknown diagram name mermaid'));
        const { preview } = makePreview('graph TD; A-->B');
        await preview.update('graph TD; A-->B');

        const html = preview.domNode!.innerHTML;
        expect(html).toContain('class="mu-diagram-error"');
        expect(html).toContain('Invalid Diagram Code');
        expect(html).toContain('class="mu-diagram-error-detail"');
        expect(html).toContain('Unknown diagram name mermaid');
    });

    it('sanitizes the error detail (escapes embedded HTML so no raw tag survives)', async () => {
        loadRendererMock.mockRejectedValue(new Error('boom <img src=x onerror=alert(1)>'));
        const { preview } = makePreview('graph TD; A-->B');
        await preview.update('graph TD; A-->B');

        const detail = preview.domNode!.querySelector('.mu-diagram-error-detail')!;
        expect(detail).not.toBeNull();
        // No live <img> element should be parsed into the DOM — the tag was escaped.
        expect(detail.querySelector('img')).toBeNull();
        expect(preview.domNode!.querySelector('img')).toBeNull();
        // The escaped text is still present as text content.
        expect(detail.textContent).toContain('boom');
    });

    it('localizes the error label via i18n (zh-CN)', async () => {
        loadRendererMock.mockRejectedValue(new Error('nope'));
        const { preview } = makePreview('graph TD; A-->B', 'mermaid', zhCN);
        await preview.update('graph TD; A-->B');

        const html = preview.domNode!.innerHTML;
        expect(html).toContain('class="mu-diagram-error"');
        expect(html).toContain('图表渲染失败');
    });

    it('exposes one render attempt and never retries a failed diagram', async () => {
        vi.useFakeTimers();
        loadRendererMock.mockRejectedValue(new Error('invalid diagram'));
        const { preview } = makePreview('invalid diagram');

        const pending = preview.update('invalid diagram');
        await vi.advanceTimersByTimeAsync(200);
        await pending;

        expect(preview.domNode!.getAttribute('data-diagram-render-attempts')).toBe('1');
    });

    it('offers an explicit retry action after a block-local render failure', async () => {
        loadRendererMock.mockRejectedValueOnce(new Error('temporary renderer failure'));
        const { preview } = makePreview('graph TD; A-->B');
        const blockNode = mountPreview(preview);

        await preview.update('graph TD; A-->B');

        expect(blockNode.classList.contains('mu-diagram-error-state')).toBe(true);
        expect(preview.domNode!.querySelector('.mu-diagram-error-detail')?.textContent)
            .toContain('temporary renderer failure');
        const retry = preview.domNode!.querySelector<HTMLButtonElement>('.mu-diagram-error-retry');
        expect(retry).not.toBeNull();

        const render = vi.fn().mockResolvedValue({
            svg: '<svg data-rendered="retry-success"></svg>',
        });
        loadRendererMock.mockResolvedValue({
            initialize: vi.fn(),
            registerIconPacks: vi.fn(),
            render,
        });

        retry!.click();

        await vi.waitFor(() => {
            expect(preview.domNode!.querySelector('[data-rendered="retry-success"]')).not.toBeNull();
        });
        expect(render).toHaveBeenCalledTimes(1);
        expect(preview.domNode!.hasAttribute('data-diagram-error')).toBe(false);
        expect(blockNode.classList.contains('mu-diagram-preview-only')).toBe(true);
    });
});

describe('diagramPreview — Mermaid auto-rendering', () => {
    it('keeps source visible after background validation while the block is active', async () => {
        vi.useFakeTimers();
        const render = vi.fn().mockResolvedValue({
            svg: '<svg data-rendered="while-editing"></svg>',
        });
        loadRendererMock.mockResolvedValue({
            initialize: vi.fn(),
            registerIconPacks: vi.fn(),
            render,
        });

        const { preview } = makePreview('graph TD\n  A --> B');
        const blockNode = mountPreview(preview, true);
        const pending = preview.update('graph TD\n  A --> B');

        await vi.advanceTimersByTimeAsync(200);
        await pending;

        expect(render).toHaveBeenCalledTimes(1);
        expect(blockNode.classList.contains('mu-diagram-editing')).toBe(true);
        expect(blockNode.classList.contains('mu-diagram-preview-only')).toBe(false);
        expect(preview.domNode!.querySelector('[data-rendered="while-editing"]')).not.toBeNull();
    });

    it('reveals the prepared result only when the active block loses focus', async () => {
        const render = vi.fn().mockResolvedValue({
            svg: '<svg data-rendered="on-blur"></svg>',
        });
        loadRendererMock.mockResolvedValue({
            initialize: vi.fn(),
            registerIconPacks: vi.fn(),
            render,
        });

        const { preview } = makePreview('graph TD\n  A --> B');
        const blockNode = mountPreview(preview, true);
        await preview.update('graph TD\n  A --> B');

        expect(blockNode.classList.contains('mu-diagram-editing')).toBe(true);

        (preview.parent as unknown as { active: boolean }).active = false;
        await preview.showPreviewOnBlur();

        expect(blockNode.classList.contains('mu-diagram-preview-only')).toBe(true);
        expect(blockNode.classList.contains('mu-diagram-editing')).toBe(false);
    });

    it('renders immediately on blur when the debounce has not fired yet', async () => {
        vi.useFakeTimers();
        const render = vi.fn().mockResolvedValue({
            svg: '<svg data-rendered="immediate-blur"></svg>',
        });
        loadRendererMock.mockResolvedValue({
            initialize: vi.fn(),
            registerIconPacks: vi.fn(),
            render,
        });

        const { preview } = makePreview('graph TD\n  A --> B');
        const blockNode = mountPreview(preview, true);
        const pending = preview.update('graph TD\n  A --> B --> C');

        (preview.parent as unknown as { active: boolean }).active = false;
        await preview.showPreviewOnBlur();
        await pending;

        expect(render).toHaveBeenCalledTimes(1);
        expect(render.mock.calls[0][1]).toBe('graph TD\n  A --> B --> C');
        expect(blockNode.classList.contains('mu-diagram-preview-only')).toBe(true);
    });

    it('commits the SVG returned by Mermaid after the async preview update', async () => {
        const render = vi.fn().mockResolvedValue({
            svg: '<svg data-rendered="mermaid"></svg>',
            bindFunctions: vi.fn(),
        });
        loadRendererMock.mockResolvedValue({
            initialize: vi.fn(),
            registerIconPacks: vi.fn(),
            render,
        });

        const { preview } = makePreview('graph TD\n  A --> B');
        const blockNode = mountPreview(preview);
        await preview.update('graph TD\n  A --> B');

        expect(render).toHaveBeenCalledWith(
            expect.any(String),
            'graph TD\n  A --> B',
        );
        expect(
            preview.domNode!.querySelector('[data-rendered="mermaid"]'),
        ).not.toBeNull();
        expect(blockNode.classList.contains('mu-diagram-preview-only')).toBe(true);
        expect(blockNode.classList.contains('mu-diagram-editing')).toBe(false);
    });

    it('debounces rapid source changes and renders only the latest source', async () => {
        vi.useFakeTimers();
        const render = vi.fn().mockResolvedValue({
            svg: '<svg data-rendered="latest"></svg>',
        });
        loadRendererMock.mockResolvedValue({
            initialize: vi.fn(),
            registerIconPacks: vi.fn(),
            render,
        });

        const { preview } = makePreview('graph TD\n  A --> B');
        const blockNode = mountPreview(preview);
        const first = preview.update('graph TD\n  A --> B');
        const latest = preview.update('graph TD\n  A --> B --> C');

        expect(blockNode.classList.contains('mu-diagram-editing')).toBe(true);

        await vi.advanceTimersByTimeAsync(199);
        expect(render).not.toHaveBeenCalled();
        await vi.advanceTimersByTimeAsync(1);
        await latest;
        await first;

        expect(render).toHaveBeenCalledTimes(1);
        expect(render.mock.calls[0][1]).toBe('graph TD\n  A --> B --> C');
    });

    it('shows source + error instead of appending a stale SVG below the source', async () => {
        const render = vi.fn()
            .mockResolvedValueOnce({ svg: '<svg data-rendered="valid"></svg>' })
            .mockRejectedValueOnce(new Error('Parse error'));
        loadRendererMock.mockResolvedValue({
            initialize: vi.fn(),
            registerIconPacks: vi.fn(),
            render,
        });

        const { preview } = makePreview('graph TD\n  A --> B');
        const blockNode = mountPreview(preview);
        await preview.update('graph TD\n  A --> B');
        await preview.update('graph TD\n  A -->');

        expect(preview.domNode!.querySelector('[data-rendered="valid"]')).toBeNull();
        expect(preview.domNode!.getAttribute('data-diagram-error')).toBe('Parse error');
        expect(blockNode.classList.contains('mu-diagram-error-state')).toBe(true);
        expect(blockNode.classList.contains('mu-diagram-preview-only')).toBe(false);
    });
});

describe('diagramPreview — viewport lazy rendering', () => {
    it('does not start the renderer until the preview intersects the viewport', async () => {
        vi.stubGlobal('IntersectionObserver', TestIntersectionObserver);
        const frames: FrameRequestCallback[] = [];
        vi.stubGlobal('requestAnimationFrame', vi.fn((callback: FrameRequestCallback) => {
            frames.push(callback);
            return frames.length;
        }));
        vi.stubGlobal('cancelAnimationFrame', vi.fn());
        const render = vi.fn().mockResolvedValue({
            svg: '<svg data-rendered="lazy"></svg>',
        });
        loadRendererMock.mockResolvedValue({
            initialize: vi.fn(),
            registerIconPacks: vi.fn(),
            render,
        });

        const { preview } = makePreview('graph TD\n  A --> B');
        expect(TestIntersectionObserver.instances).toHaveLength(0);
        await new Promise<void>(resolve => setTimeout(resolve, 0));

        expect(loadRendererMock).not.toHaveBeenCalled();
        expect(preview.domNode!.getAttribute('data-diagram-lazy')).toBe('pending');
        expect(TestIntersectionObserver.instances).toHaveLength(1);

        const observer = TestIntersectionObserver.instances[0];
        observer.trigger(false);
        await Promise.resolve();
        expect(loadRendererMock).not.toHaveBeenCalled();

        observer.trigger(true);
        expect(loadRendererMock).not.toHaveBeenCalled();
        let timestamp = 0;
        for (let index = 0; index < 4; index += 1) {
            const frame = frames.shift();
            expect(frame).toBeDefined();
            timestamp += 16;
            frame!(timestamp);
            expect(loadRendererMock).not.toHaveBeenCalled();
        }
        await new Promise<void>(resolve =>
            setTimeout(resolve, DIAGRAM_RENDER_DEBOUNCE_MS + 50));

        expect(render).toHaveBeenCalledTimes(1);
        expect(preview.domNode!.getAttribute('data-diagram-lazy')).toBeNull();
    });

    it('restarts the lazy-render quiet window after global input activity', async () => {
        vi.stubGlobal('IntersectionObserver', TestIntersectionObserver);
        const frames: FrameRequestCallback[] = [];
        vi.stubGlobal('requestAnimationFrame', vi.fn((callback: FrameRequestCallback) => {
            frames.push(callback);
            return frames.length;
        }));
        vi.stubGlobal('cancelAnimationFrame', vi.fn());
        const render = vi.fn().mockResolvedValue({
            svg: '<svg data-rendered="after-global-quiet"></svg>',
        });
        loadRendererMock.mockResolvedValue({
            initialize: vi.fn(),
            registerIconPacks: vi.fn(),
            render,
        });

        makePreview('graph TD\n  A --> B');
        await new Promise<void>(resolve => setTimeout(resolve, 0));
        const observer = TestIntersectionObserver.instances[0];
        observer.trigger(true);

        let timestamp = 0;
        for (let index = 0; index < 2; index += 1) {
            const frame = frames.shift();
            expect(frame).toBeDefined();
            timestamp += 16;
            frame!(timestamp);
        }
        window.dispatchEvent(new Event('input'));
        for (let index = 0; index < 5; index += 1) {
            const frame = frames.shift();
            expect(frame).toBeDefined();
            timestamp += 16;
            frame!(timestamp);
            if (index < 4)
                expect(loadRendererMock).not.toHaveBeenCalled();
        }
        await new Promise<void>(resolve =>
            setTimeout(resolve, DIAGRAM_RENDER_DEBOUNCE_MS + 50));

        expect(render).toHaveBeenCalledTimes(1);
    });

    it('rechecks global interaction quiet before the viewport debounce starts the renderer', async () => {
        vi.stubGlobal('IntersectionObserver', TestIntersectionObserver);
        const frames: FrameRequestCallback[] = [];
        vi.stubGlobal('requestAnimationFrame', vi.fn((callback: FrameRequestCallback) => {
            frames.push(callback);
            return frames.length;
        }));
        vi.stubGlobal('cancelAnimationFrame', vi.fn());
        const render = vi.fn().mockResolvedValue({
            svg: '<svg data-rendered="debounce-quiet"></svg>',
        });
        loadRendererMock.mockResolvedValue({
            initialize: vi.fn(),
            registerIconPacks: vi.fn(),
            render,
        });

        makePreview('graph TD\n  A --> B');
        await new Promise<void>(resolve => setTimeout(resolve, 0));
        const observer = TestIntersectionObserver.instances[0];
        observer.trigger(true);

        let timestamp = 0;
        for (let index = 0; index < 4; index += 1) {
            const frame = frames.shift();
            expect(frame).toBeDefined();
            timestamp += 16;
            frame!(timestamp);
        }
        window.dispatchEvent(new Event('scroll'));
        await new Promise<void>(resolve =>
            setTimeout(resolve, DIAGRAM_RENDER_DEBOUNCE_MS + 30));
        expect(loadRendererMock).not.toHaveBeenCalled();

        for (let index = 0; index < 4; index += 1) {
            const frame = frames.shift();
            expect(frame).toBeDefined();
            timestamp += 16;
            frame!(timestamp);
        }
        await new Promise<void>(resolve =>
            setTimeout(resolve, DIAGRAM_RENDER_DEBOUNCE_MS + 50));

        expect(render).toHaveBeenCalledTimes(1);
    });

    it('does not start the renderer while the scroll container is still moving', async () => {
        vi.stubGlobal('IntersectionObserver', TestIntersectionObserver);
        const frames: FrameRequestCallback[] = [];
        vi.stubGlobal('requestAnimationFrame', vi.fn((callback: FrameRequestCallback) => {
            frames.push(callback);
            return frames.length;
        }));
        vi.stubGlobal('cancelAnimationFrame', vi.fn());
        const render = vi.fn().mockResolvedValue({
            svg: '<svg data-rendered="after-scroll-settle"></svg>',
        });
        loadRendererMock.mockResolvedValue({
            initialize: vi.fn(),
            registerIconPacks: vi.fn(),
            render,
        });

        const { preview, muya } = makePreview('graph TD\n  A --> B');
        const scrollHost = muya.domNode;
        scrollHost.append(preview.domNode!);
        bootedHosts.push(scrollHost);
        await new Promise<void>(resolve => setTimeout(resolve, 0));

        const observer = TestIntersectionObserver.instances[0];
        observer.trigger(true);

        let timestamp = 0;
        for (let index = 0; index < 6; index += 1) {
            scrollHost.scrollTop = (index + 1) * 100;
            const frame = frames.shift();
            expect(frame).toBeDefined();
            timestamp += 16;
            frame!(timestamp);
            expect(loadRendererMock).not.toHaveBeenCalled();
        }
        for (let index = 0; index < 4; index += 1) {
            const frame = frames.shift();
            expect(frame).toBeDefined();
            timestamp += 16;
            frame!(timestamp);
            if (index < 3)
                expect(loadRendererMock).not.toHaveBeenCalled();
        }
        await new Promise<void>(resolve =>
            setTimeout(resolve, DIAGRAM_RENDER_DEBOUNCE_MS + 50));

        expect(render).toHaveBeenCalledTimes(1);
    });
});
describe('diagramBlock — focus lifecycle', () => {
    it('reveals the prepared preview only on the active block blur transition', async () => {
        const { muya } = makeFakeMuya();
        const block = new DiagramBlock(muya, makeState('graph TD\n  A --> B'));
        const showSource = vi.fn();
        const showPreviewOnBlur = vi.fn().mockResolvedValue(undefined);
        const preview = {
            blockName: 'diagram-preview',
            next: null,
            prev: null,
            showSource,
            showPreviewOnBlur,
        } as never;
        block.attachments.append(preview);
        bootedHosts.push(block.domNode!);

        block.active = true;
        block.active = false;
        block.active = false;
        await Promise.resolve();

        expect(showSource).toHaveBeenCalledTimes(1);
        expect(showPreviewOnBlur).toHaveBeenCalledTimes(1);
    });
});

describe('diagramPreview — clickHandler routing', () => {
    it('preventDefault + stopPropagation + setCursor(0,0) on the parent first content', () => {
        const { preview } = makePreview('');
        const setCursor = vi.fn();
        const cursorBlock = { setCursor };
        const parent = {
            firstContentInDescendant: vi.fn(() => cursorBlock),
        };
        // parent is typed as Parent | null; the fake only implements what
        // clickHandler calls.
        preview.parent = parent as unknown as DiagramPreview['parent'];

        const event = {
            preventDefault: vi.fn(),
            stopPropagation: vi.fn(),
        } as unknown as Event;

        preview.clickHandler(event);

        expect(event.preventDefault).toHaveBeenCalledTimes(1);
        expect(event.stopPropagation).toHaveBeenCalledTimes(1);
        expect(parent.firstContentInDescendant).toHaveBeenCalledTimes(1);
        expect(setCursor).toHaveBeenCalledWith(0, 0);
    });

    it('still preventDefault/stopPropagation but does not throw when parent is null', () => {
        const { preview } = makePreview('');
        preview.parent = null;

        const event = {
            preventDefault: vi.fn(),
            stopPropagation: vi.fn(),
        } as unknown as Event;

        expect(() => preview.clickHandler(event)).not.toThrow();
        expect(event.preventDefault).toHaveBeenCalledTimes(1);
        expect(event.stopPropagation).toHaveBeenCalledTimes(1);
    });

    it('does not throw when parent has no content (firstContentInDescendant returns null)', () => {
        const { preview } = makePreview('');
        const parent = {
            firstContentInDescendant: vi.fn(() => null),
        };
        preview.parent = parent as unknown as DiagramPreview['parent'];

        const event = {
            preventDefault: vi.fn(),
            stopPropagation: vi.fn(),
        } as unknown as Event;

        expect(() => preview.clickHandler(event)).not.toThrow();
        expect(parent.firstContentInDescendant).toHaveBeenCalledTimes(1);
    });
});

// Pins that the diagram-theme options flow from muya.options through
// renderDiagram into the underlying renderer call (not just that the
// default options carry the right value — diagramFlowchartSequence.spec
// only asserts MUYA_DEFAULT_OPTIONS.sequenceTheme === 'hand').
describe('diagramPreview — renderer theme pass-through', () => {
    // The constructor fires update() unawaited, so assert on lastCall — our
    // explicit update() (after mutating the option) is always the latest.
    it('passes sequenceTheme into the sequence renderer drawSVG options (simple)', async () => {
        const drawSVG = vi.fn((target: HTMLElement, _options?: object) => {
            target.innerHTML = '<svg width="320" height="240"></svg>';
        });
        loadRendererMock.mockResolvedValue({
            parse: () => ({ drawSVG }),
        });

        const { preview, muya } = makePreview('Alice->Bob: Hi', 'sequence');
        muya.options.sequenceTheme = 'simple';
        await preview.update('Alice->Bob: Hi');

        expect(drawSVG).toHaveBeenCalled();
        expect(drawSVG.mock.lastCall![1]).toMatchObject({ theme: 'simple' });
    });

    it('defaults sequenceTheme to the muya option value (hand) when unchanged', async () => {
        const drawSVG = vi.fn((target: HTMLElement, _options?: object) => {
            target.innerHTML = '<svg width="320" height="240"></svg>';
        });
        loadRendererMock.mockResolvedValue({
            parse: () => ({ drawSVG }),
        });

        const { preview } = makePreview('Alice->Bob: Hi', 'sequence');
        await preview.update('Alice->Bob: Hi');

        expect(drawSVG).toHaveBeenCalled();
        expect(drawSVG.mock.lastCall![1]).toMatchObject({ theme: 'hand' });
    });

    it('passes vegaTheme + ast:true into the vega-lite renderer options', async () => {
        const render = vi.fn();
        loadRendererMock.mockResolvedValue(render);

        const { preview, muya } = makePreview('{}', 'vega-lite');
        muya.options.vegaTheme = 'dark';
        await preview.update('{"mark":"bar"}');

        expect(render).toHaveBeenCalled();
        expect(render.mock.lastCall![2]).toMatchObject({
            theme: 'dark',
            ast: true,
            actions: false,
            tooltip: false,
            renderer: 'svg',
        });
    });
});
