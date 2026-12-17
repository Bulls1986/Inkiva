import type { IDiagramMeta } from '../../state/types';
import type {
    ExternalDiagramRenderResult,
    IExternalDiagramRenderRequest,
    IExternalDiagramUiLabels,
} from '../../types';
import sanitizeHtml from '../dompurify';
import loadRenderer from './index';
import { normalizeMermaidSource, renderMermaid } from './mermaid';
import { defaultDiagramRegistry, TIER2_DIAGRAM_TYPES } from './registry';

export interface IDiagramRenderOptions {
    type: IDiagramMeta['type'];
    code: string;
    target: HTMLElement;
    mermaidTheme: string;
    vegaTheme: string;
    plantumlServer?: string;
    sequenceTheme: 'hand' | 'simple';
    /** Localized hint shown when a Tier 2 diagram renderer is not bundled. */
    fallbackMessage?: string;
    /** Used by live previews to discard a renderer result that became stale. */
    isCurrent?: () => boolean;
    /** Optional external CLI renderer for d2 / plantuml (BL-036). */
    externalDiagramRenderer?: (
        request: IExternalDiagramRenderRequest,
    ) => Promise<ExternalDiagramRenderResult>;
    /** Localized labels for BL-036 CLI banners & error diagnostics. */
    externalDiagramUiLabels?: IExternalDiagramUiLabels;
    /** Force fresh CLI probing on manual Re-check. */
    refreshProbe?: boolean;
}

export interface IDiagramRenderResult {
    /** Mermaid returns SVG for the caller to commit after a stale-render check. */
    svg?: string;
    bindFunctions?: (element: HTMLElement) => void;
    /** Commit staged output after the caller has confirmed it is current. */
    commit?: () => void;
    /** Releases renderer resources while preserving already generated markup. */
    dispose: () => void;
}

interface IVegaView {
    finalize?: () => void;
}

interface IVegaEmbedResult {
    view?: IVegaView;
}

const vegaViews = new WeakMap<HTMLElement, IVegaView>();

/**
 * Normalize transport-level line endings only. Do not trim or collapse
 * whitespace: indentation and newlines are meaningful to several diagram
 * grammars, especially Mermaid directives and sequence notes.
 */
export function normalizeDiagramSource(source: string): string {
    return normalizeMermaidSource(source);
}

function disposeVegaView(target: HTMLElement) {
    const view = vegaViews.get(target);
    if (!view)
        return;

    view.finalize?.();
    vegaViews.delete(target);
}

/**
 * Add a viewBox to the two legacy SVG renderers when they expose only fixed
 * pixel dimensions. This keeps wide diagrams usable both in the editor and in
 * exported HTML instead of clipping them at the container width.
 */
export function addDiagramViewBox(target: HTMLElement): boolean {
    const svg = target.querySelector('svg');
    if (!svg || svg.getAttribute('viewBox'))
        return !!svg;

    const width = Number.parseFloat(svg.getAttribute('width') ?? '');
    const height = Number.parseFloat(svg.getAttribute('height') ?? '');
    if (width > 0 && height > 0) {
        svg.setAttribute('viewBox', `0 0 ${width} ${height}`);
        return true;
    }

    return false;
}

function waitForDiagramOutput(target: HTMLElement): Promise<void> {
    if (target.querySelector('svg')) {
        addDiagramViewBox(target);
        return Promise.resolve();
    }

    if (typeof MutationObserver === 'undefined')
        return Promise.resolve();

    return new Promise((resolve) => {
        let settled = false;
        let timeout: ReturnType<typeof setTimeout>;
        const observer = new MutationObserver(() => {
            if (!target.querySelector('svg'))
                return;

            addDiagramViewBox(target);
            observer.disconnect();
            clearTimeout(timeout);
            settled = true;
            resolve();
        });
        observer.observe(target, {
            childList: true,
            subtree: true,
            attributes: true,
            attributeFilter: ['width', 'height'],
        });

        // Avoid retaining a detached editor/export node indefinitely if the
        // renderer never produces an SVG.
        timeout = setTimeout(() => {
            if (settled)
                return;
            observer.disconnect();
            settled = true;
            resolve();
        }, 5000);
    });
}

export function ensureDiagramViewBox(target: HTMLElement): void {
    void waitForDiagramOutput(target);
}

function createStagedDiagramResult(
    target: HTMLElement,
    stagingTarget: HTMLElement,
    isCurrent?: () => boolean,
): IDiagramRenderResult {
    let committed = false;
    let disposed = false;

    const dispose = () => {
        disposed = true;
    };

    if (isCurrent && !isCurrent()) {
        return {
            dispose: () => {},
        };
    }

    return {
        commit: () => {
            if (committed || disposed)
                return;
            if (isCurrent && !isCurrent()) {
                dispose();
                return;
            }

            target.replaceChildren(...Array.from(stagingTarget.childNodes));
            committed = true;
        },
        dispose,
    };
}

const TIER2_TYPE_SET = new Set<string>(TIER2_DIAGRAM_TYPES);
const DEFAULT_DIAGRAM_FALLBACK_MESSAGE = 'Diagram renderer not bundled to keep Inkiva lightweight. Extend via plugin or click to edit source.';

export function sanitizeExternalDiagramSvg(rawSvg: string): string {
    return sanitizeHtml(rawSvg, {
        USE_PROFILES: {
            svg: true,
            svgFilters: true,
        },
        FORBID_TAGS: [
            'script',
            'foreignObject',
            'iframe',
            'object',
            'embed',
        ],
        FORBID_ATTR: ['contenteditable'],
        ALLOW_DATA_ATTR: false,
        RETURN_TRUSTED_TYPE: false,
    });
}

function createMissingCliBannerResult(
    cli: 'd2' | 'plantuml' | 'typst',
    installUrl: string,
    target: HTMLElement,
    isCurrent?: () => boolean,
    labels?: IExternalDiagramUiLabels,
): IDiagramRenderResult {
    const stagingTarget = document.createElement('div');
    const banner = document.createElement('div');
    banner.className = 'mu-diagram-cli-banner';
    banner.setAttribute('data-diagram-cli', cli);

    const left = document.createElement('div');
    left.className = 'mu-diagram-cli-banner-left';

    const icon = document.createElement('span');
    icon.className = 'mu-diagram-cli-warn-icon';
    icon.setAttribute('aria-hidden', 'true');
    icon.textContent = '⚠';

    const text = document.createElement('span');
    text.className = 'mu-diagram-cli-banner-text';
    text.textContent = labels?.cliMissingHint
        ? labels.cliMissingHint(cli)
        : `Local ${cli} CLI not found; showing source block`;

    left.append(icon, text);

    const actions = document.createElement('div');
    actions.className = 'mu-diagram-cli-actions';

    const installBtn = document.createElement('button');
    installBtn.type = 'button';
    installBtn.className = 'mu-diagram-cli-btn mu-diagram-cli-install';
    installBtn.setAttribute('data-install-url', installUrl);
    installBtn.textContent = labels?.installGuide ?? 'Install Guide ↗';

    const recheckBtn = document.createElement('button');
    recheckBtn.type = 'button';
    recheckBtn.className = 'mu-diagram-cli-btn mu-diagram-cli-recheck';
    recheckBtn.textContent = labels?.recheck ?? 'Re-check';

    actions.append(installBtn, recheckBtn);
    banner.append(left, actions);
    stagingTarget.appendChild(banner);

    return createStagedDiagramResult(target, stagingTarget, isCurrent);
}

function createCliCompileErrorResult(
    cli: 'd2' | 'plantuml' | 'typst',
    message: string,
    stderr: string,
    target: HTMLElement,
    isCurrent?: () => boolean,
    labels?: IExternalDiagramUiLabels,
): IDiagramRenderResult {
    const stagingTarget = document.createElement('div');
    const card = document.createElement('div');
    card.className = 'mu-diagram-error mu-diagram-cli-compile-error';
    card.setAttribute('data-diagram-cli', cli);

    const header = document.createElement('div');
    header.className = 'mu-diagram-cli-error-header';

    const summary = document.createElement('span');
    summary.className = 'mu-diagram-cli-error-summary';
    summary.textContent = labels?.compileFailed
        ? `${labels.compileFailed(cli)}: ${message}`
        : `${cli} error: ${message}`;

    const retryBtn = document.createElement('button');
    retryBtn.type = 'button';
    retryBtn.className = 'mu-diagram-error-retry';
    retryBtn.textContent = 'Retry';

    header.append(summary, retryBtn);
    card.appendChild(header);

    if (stderr.trim()) {
        const details = document.createElement('details');
        details.className = 'mu-diagram-stderr-details';
        const summaryEl = document.createElement('summary');
        summaryEl.textContent = labels?.stderrDetailsTitle ?? 'stderr';
        const pre = document.createElement('pre');
        pre.className = 'mu-diagram-stderr';
        pre.textContent = stderr;
        details.append(summaryEl, pre);
        card.appendChild(details);
    }

    stagingTarget.appendChild(card);
    return createStagedDiagramResult(target, stagingTarget, isCurrent);
}

function createFallbackDiagramResult(
    type: IDiagramMeta['type'],
    source: string,
    target: HTMLElement,
    isCurrent?: () => boolean,
    fallbackMessage?: string,
): IDiagramRenderResult {
    const stagingTarget = document.createElement('div');
    const card = document.createElement('div');
    card.className = 'mu-diagram-fallback';
    card.setAttribute('data-diagram-type', type);

    const header = document.createElement('div');
    header.className = 'mu-diagram-fallback-header';

    const badge = document.createElement('span');
    badge.className = 'mu-diagram-fallback-badge';
    badge.textContent = type;

    const hint = document.createElement('span');
    hint.className = 'mu-diagram-fallback-hint';
    hint.textContent = fallbackMessage ?? DEFAULT_DIAGRAM_FALLBACK_MESSAGE;

    header.append(badge, hint);

    const pre = document.createElement('pre');
    pre.className = 'mu-diagram-fallback-source';
    const codeEl = document.createElement('code');
    codeEl.textContent = source;
    pre.appendChild(codeEl);

    card.append(header, pre);
    stagingTarget.appendChild(card);

    return createStagedDiagramResult(target, stagingTarget, isCurrent);
}

/**
 * Render any diagram type through one adapter. The editor preview and HTML
 * export both use this function so parsing, source handling, sizing, and
 * cleanup cannot drift apart.
 */
export async function renderDiagram(
    options: IDiagramRenderOptions,
): Promise<IDiagramRenderResult> {
    const {
        type,
        code,
        target,
        mermaidTheme,
        vegaTheme,
        plantumlServer,
        sequenceTheme,
    } = options;
    const source = normalizeDiagramSource(code);

    if (type === 'mermaid') {
        const result = await renderMermaid(source, mermaidTheme);
        return {
            ...result,
            dispose: () => {},
        };
    }

    if ((type === 'd2' || type === 'plantuml' || type === 'typst') && options.externalDiagramRenderer) {
        const cliOutcome = await options.externalDiagramRenderer({
            type,
            source,
            refreshProbe: options.refreshProbe,
        });
        if (cliOutcome.status === 'ok') {
            const stagingTarget = document.createElement('div');
            stagingTarget.innerHTML = sanitizeExternalDiagramSvg(cliOutcome.svg);
            addDiagramViewBox(stagingTarget);
            return createStagedDiagramResult(target, stagingTarget, options.isCurrent);
        }
        if (cliOutcome.status === 'cli-missing') {
            return createMissingCliBannerResult(
                cliOutcome.cli,
                cliOutcome.installUrl,
                target,
                options.isCurrent,
                options.externalDiagramUiLabels,
            );
        }
        if (cliOutcome.status === 'compile-error') {
            return createCliCompileErrorResult(
                cliOutcome.cli,
                cliOutcome.message,
                cliOutcome.stderr ?? '',
                target,
                options.isCurrent,
                options.externalDiagramUiLabels,
            );
        }
        // 'fallback-remote' for plantuml falls through to plantuml-encoder below.
    }

    if (type === 'd2') {
        return createMissingCliBannerResult(
            'd2',
            'https://d2lang.com/tour/install',
            target,
            options.isCurrent,
            options.externalDiagramUiLabels,
        );
    }

    if (type === 'typst') {
        return createMissingCliBannerResult(
            'typst',
            'https://typst.app/open-source/#download',
            target,
            options.isCurrent,
            options.externalDiagramUiLabels,
        );
    }

    // eslint-disable-next-line ts/no-explicit-any
    let renderer: any;
    try {
        renderer = await loadRenderer(type);
    }
    catch (error) {
        if (TIER2_TYPE_SET.has(type) && !defaultDiagramRegistry.has(type)) {
            return createFallbackDiagramResult(
                type,
                source,
                target,
                options.isCurrent,
                options.fallbackMessage,
            );
        }
        throw error;
    }

    if (!renderer || (typeof renderer === 'object' && '__diagramFallback' in renderer)) {
        if (TIER2_TYPE_SET.has(type)) {
            return createFallbackDiagramResult(
                type,
                source,
                target,
                options.isCurrent,
                options.fallbackMessage,
            );
        }
        throw new Error(`Unknown diagram name ${type}`);
    }

    const stagingTarget = document.createElement('div');

    if (type === 'vega-lite') {
        // Render into a detached node. Vega-embed is asynchronous; rendering
        // directly into the live target lets an older edit overwrite a newer
        // chart when promises resolve out of order.
        const result = await renderer(
            stagingTarget,
            JSON.parse(source),
            {
                actions: false,
                tooltip: false,
                renderer: 'svg',
                theme: vegaTheme,
                // Parse expressions as an AST so the renderer does not need
                // `unsafe-eval` in the Electron CSP.
                ast: true,
            },
        ) as IVegaEmbedResult | undefined;
        const view = result?.view;
        let committed = false;
        let disposed = false;

        const dispose = () => {
            if (disposed)
                return;
            disposed = true;

            if (committed) {
                if (vegaViews.get(target) === view)
                    disposeVegaView(target);
            }
            else {
                view?.finalize?.();
            }
        };

        if (options.isCurrent && !options.isCurrent()) {
            dispose();
            return {
                dispose: () => {},
            };
        }

        return {
            commit: () => {
                if (committed || disposed)
                    return;
                if (options.isCurrent && !options.isCurrent()) {
                    dispose();
                    return;
                }

                disposeVegaView(target);
                target.replaceChildren(...Array.from(stagingTarget.childNodes));
                if (view)
                    vegaViews.set(target, view);
                committed = true;
            },
            dispose,
        };
    }

    if (type === 'plantuml') {
        const diagram = renderer.parse(source, plantumlServer);
        diagram.insertImgElement(stagingTarget);
        return createStagedDiagramResult(target, stagingTarget, options.isCurrent);
    }

    if (type === 'flowchart' || type === 'sequence') {
        const diagram = renderer.parse(source);
        diagram.drawSVG(stagingTarget, type === 'sequence'
            ? { theme: sequenceTheme }
            : {});
        await waitForDiagramOutput(stagingTarget);
        return createStagedDiagramResult(target, stagingTarget, options.isCurrent);
    }

    throw new Error(`Unknown diagram name ${type}`);
}

export function disposeDiagram(target: HTMLElement): void {
    disposeVegaView(target);
}
