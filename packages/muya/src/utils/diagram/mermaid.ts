import type { Mermaid, MermaidConfig, RenderResult } from 'mermaid';
import loadRenderer from './index';

type MermaidRenderResult = Pick<RenderResult, 'svg' | 'bindFunctions'>;

let renderId = 0;
let renderQueue: Promise<void> = Promise.resolve();

/** Preserve diagram whitespace while making pasted files' line endings stable. */
export function normalizeMermaidSource(source: string): string {
    return source
        .replace(/^\uFEFF/, '')
        .replace(/\r\n?/g, '\n');
}

function getNextRenderId(): string {
    const id = `muya-mermaid-${++renderId}`;
    if (typeof document !== 'undefined' && document.getElementById(id))
        return getNextRenderId();
    return id;
}

/**
 * Mermaid creates a temporary `d${id}` wrapper in `document.body` while it
 * renders. Its built-in error renderer leaves that wrapper behind when the
 * parse/draw promise rejects, which would paint a 2412px-wide error SVG over
 * the editor and its sidebars. Remove every temporary form in both success
 * and failure paths; the caller only needs the serialized SVG string.
 */
function cleanupMermaidRenderNodes(id: string) {
    if (typeof document === 'undefined')
        return;

    [id, `d${id}`, `i${id}`].forEach((nodeId) => {
        document.getElementById(nodeId)?.remove();
    });
}

/**
 * Run Mermaid renders serially because Mermaid's configuration is global.
 * Serialising initialization and rendering prevents a light export or a
 * second preview from changing the theme of a render already in flight.
 */
function enqueueMermaidRender<T>(task: () => Promise<T>): Promise<T> {
    const next = renderQueue.then(task);
    renderQueue = next.then(
        () => undefined,
        () => undefined,
    );
    return next;
}

/**
 * Render Mermaid from the original source text using Mermaid's current API.
 *
 * The old integration put the source in `innerHTML` and called `run`. That
 * treats Mermaid code as HTML and also creates a new ID generator for every
 * call. `render` keeps the source as text, returns an isolated SVG, and lets
 * us give every diagram a unique root ID.
 */
export function renderMermaid(
    code: string,
    theme: string,
): Promise<MermaidRenderResult> {
    return enqueueMermaidRender(async () => {
        const source = normalizeMermaidSource(code);
        const mermaid = (await loadRenderer('mermaid')) as Mermaid;
        mermaid.initialize({
            startOnLoad: false,
            securityLevel: 'strict',
            layout: 'dagre',
            state: {
                layout: 'dagre',
            },
            theme: theme as MermaidConfig['theme'],
        } as MermaidConfig);

        const id = getNextRenderId();
        try {
            const { svg, bindFunctions } = await mermaid.render(id, source);
            return { svg, bindFunctions };
        }
        finally {
            cleanupMermaidRenderNodes(id);
        }
    });
}
