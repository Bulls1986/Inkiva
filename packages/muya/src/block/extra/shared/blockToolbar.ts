import type Parent from '../../base/parent';

export interface IBlockZoomPayload {
    src: string;
    alt: string;
    diagramType?: string;
}

export interface IAttachBlockToolbarOptions {
    block: Parent;
    kind: 'diagram' | 'math';
    getCopyText: () => string;
    getZoomPayload?: () => IBlockZoomPayload | null;
    onEditSource: () => void;
}

const COPY_FEEDBACK_MS = 1500;

const COPY_ICON = '<svg viewBox="0 0 16 16" width="12" height="12" fill="none" stroke="currentColor" stroke-width="1.5" aria-hidden="true"><rect x="5" y="5" width="8" height="8" rx="1.5"/><path d="M3 11V3.5A1.5 1.5 0 0 1 4.5 2H11"/></svg>';
const ZOOM_ICON = '<svg viewBox="0 0 16 16" width="12" height="12" fill="none" stroke="currentColor" stroke-width="1.5" aria-hidden="true"><circle cx="7" cy="7" r="4.5"/><path d="M10.5 10.5 14 14M7 5v4M5 7h4"/></svg>';
const EDIT_ICON = '<svg viewBox="0 0 16 16" width="12" height="12" fill="none" stroke="currentColor" stroke-width="1.5" aria-hidden="true"><path d="m11.5 2.5 2 2L5.5 12.5 3 13l.5-2.5 8-8Z"/></svg>';

function fallbackCopyText(text: string): void {
    if (typeof document === 'undefined' || !document.body)
        return;
    const textarea = document.createElement('textarea');
    textarea.value = text;
    textarea.style.position = 'fixed';
    textarea.style.opacity = '0';
    document.body.appendChild(textarea);
    textarea.select();
    try {
        document.execCommand('copy');
    }
    catch {
        // Ignore clipboard fallback errors in restricted environments.
    }
    finally {
        textarea.remove();
    }
}

function parsePositiveSvgViewBox(viewBox: string | null): { width: number; height: number } | null {
    if (!viewBox)
        return null;
    const parts = viewBox.trim().split(/[\s,]+/).map(Number);
    if (parts.length !== 4 || parts.some(part => !Number.isFinite(part)))
        return null;
    const [, , width, height] = parts;
    if (width <= 0 || height <= 0)
        return null;
    return { width, height };
}

const SVG_LENGTH_UNIT_TO_PX: Record<string, number> = {
    px: 1,
    pt: 96 / 72,
    in: 96,
    cm: 96 / 2.54,
    mm: 96 / 25.4,
};

function parseExplicitSvgLength(raw: string | null): number | null {
    if (!raw)
        return null;
    const trimmed = raw.trim();
    if (!trimmed || trimmed.endsWith('%'))
        return null;
    const match = trimmed.match(/^([+-]?(?:\d+(?:\.\d*)?|\.\d+)(?:e[+-]?\d+)?)(px|pt|in|cm|mm)?$/i);
    if (!match)
        return null;
    const parsed = Number.parseFloat(match[1]);
    if (!Number.isFinite(parsed) || parsed <= 0)
        return null;
    const unit = (match[2] ?? 'px').toLowerCase();
    const factor = SVG_LENGTH_UNIT_TO_PX[unit];
    if (!factor)
        return null;
    return roundSvgDimension(parsed * factor);
}

function roundSvgDimension(value: number): number {
    return Math.round(value * 100) / 100;
}

function resolvePositiveRectLength(value: number | undefined): number | null {
    if (typeof value !== 'number' || !Number.isFinite(value) || value <= 0)
        return null;
    return roundSvgDimension(value);
}

function resolveSvgDimensions(svg: SVGElement): { width: number | null; height: number | null } {
    const viewBoxSize = parsePositiveSvgViewBox(svg.getAttribute('viewBox'));
    const rect = typeof svg.getBoundingClientRect === 'function'
        ? svg.getBoundingClientRect()
        : null;
    const rectWidth = resolvePositiveRectLength(rect?.width);
    const rectHeight = resolvePositiveRectLength(rect?.height);
    const attrWidth = parseExplicitSvgLength(svg.getAttribute('width'));
    const attrHeight = parseExplicitSvgLength(svg.getAttribute('height'));

    return {
        width: viewBoxSize?.width ?? rectWidth ?? attrWidth,
        height: viewBoxSize?.height ?? rectHeight ?? attrHeight,
    };
}

export function serializeSvgToDataUrl(svg: SVGElement): string {
    const clone = svg.cloneNode(true) as SVGElement;
    if (!clone.getAttribute('xmlns'))
        clone.setAttribute('xmlns', 'http://www.w3.org/2000/svg');

    const { width, height } = resolveSvgDimensions(svg);
    if (width !== null)
        clone.setAttribute('width', String(width));
    else if ((clone.getAttribute('width') ?? '').trim().endsWith('%'))
        clone.removeAttribute('width');

    if (height !== null)
        clone.setAttribute('height', String(height));
    else if ((clone.getAttribute('height') ?? '').trim().endsWith('%'))
        clone.removeAttribute('height');

    if (clone.style) {
        if (clone.style.width.trim().endsWith('%'))
            clone.style.width = '';
        if (clone.style.height.trim().endsWith('%'))
            clone.style.height = '';
    }

    if (!clone.getAttribute('viewBox') && width !== null && height !== null)
        clone.setAttribute('viewBox', `0 0 ${width} ${height}`);

    const serialized = typeof XMLSerializer !== 'undefined'
        ? new XMLSerializer().serializeToString(clone)
        : clone.outerHTML;
    return `data:image/svg+xml;charset=utf-8,${encodeURIComponent(serialized)}`;
}

export function attachBlockToolbar(options: IAttachBlockToolbarOptions): () => void {
    const { block, kind, getCopyText, getZoomPayload, onEditSource } = options;
    const host = block.domNode;
    if (!host || typeof document === 'undefined')
        return () => {};

    const toolbar = document.createElement('div');
    toolbar.className = 'mu-diagram-toolbar';
    toolbar.setAttribute('contenteditable', 'false');
    toolbar.setAttribute('spellcheck', 'false');
    toolbar.setAttribute('data-role', 'block-toolbar');
    toolbar.setAttribute('data-block-kind', kind);

    const copyBtn = document.createElement('button');
    copyBtn.type = 'button';
    copyBtn.className = 'mu-diagram-toolbar-btn';
    copyBtn.setAttribute('data-action', 'copy');
    copyBtn.title = kind === 'diagram'
        ? 'Copy SVG'
        : 'Copy LaTeX';
    copyBtn.setAttribute('aria-label', copyBtn.title);
    copyBtn.innerHTML = COPY_ICON;

    const zoomBtn = document.createElement('button');
    zoomBtn.type = 'button';
    zoomBtn.className = 'mu-diagram-toolbar-btn';
    zoomBtn.setAttribute('data-action', 'zoom');
    zoomBtn.title = 'Zoom preview';
    zoomBtn.setAttribute('aria-label', zoomBtn.title);
    zoomBtn.innerHTML = ZOOM_ICON;
    if (!getZoomPayload) {
        zoomBtn.hidden = true;
        zoomBtn.disabled = true;
    }

    const editBtn = document.createElement('button');
    editBtn.type = 'button';
    editBtn.className = 'mu-diagram-toolbar-btn';
    editBtn.setAttribute('data-action', 'edit');
    editBtn.title = 'Edit source';
    editBtn.setAttribute('aria-label', editBtn.title);
    editBtn.innerHTML = EDIT_ICON;

    const syncReadOnlyState = () => {
        const isReadOnly = Boolean(block.muya?.options?.readOnly);
        editBtn.hidden = isReadOnly;
        editBtn.disabled = isReadOnly;
        if (isReadOnly)
            editBtn.setAttribute('aria-hidden', 'true');
        else
            editBtn.removeAttribute('aria-hidden');
    };
    syncReadOnlyState();

    let copyTimer: ReturnType<typeof setTimeout> | null = null;
    const controller = new AbortController();
    const { signal } = controller;

    const stopPointer = (event: Event) => {
        event.preventDefault();
        event.stopPropagation();
    };

    toolbar.addEventListener('mousedown', stopPointer, { signal });
    host.addEventListener('mouseenter', syncReadOnlyState, { signal });
    host.addEventListener('focusin', syncReadOnlyState, { signal });

    copyBtn.addEventListener('click', (event) => {
        stopPointer(event);
        const text = getCopyText();
        if (!text)
            return;

        if (typeof navigator !== 'undefined' && navigator.clipboard?.writeText)
            void navigator.clipboard.writeText(text).catch(() => fallbackCopyText(text));
        else
            fallbackCopyText(text);

        copyBtn.classList.add('is-copied');
        copyBtn.setAttribute('data-copied', 'true');
        if (copyTimer !== null)
            clearTimeout(copyTimer);
        copyTimer = setTimeout(() => {
            copyTimer = null;
            copyBtn.classList.remove('is-copied');
            copyBtn.removeAttribute('data-copied');
        }, COPY_FEEDBACK_MS);
    }, { signal });

    zoomBtn.addEventListener('click', (event) => {
        stopPointer(event);
        const payload = getZoomPayload?.();
        if (!payload?.src)
            return;
        block.muya?.eventCenter?.emit('muya-diagram-zoom', payload);
    }, { signal });

    editBtn.addEventListener('click', (event) => {
        stopPointer(event);
        syncReadOnlyState();
        if (block.muya?.options?.readOnly)
            return;
        onEditSource();
    }, { signal });

    toolbar.append(copyBtn, zoomBtn, editBtn);
    host.appendChild(toolbar);

    return () => {
        controller.abort();
        if (copyTimer !== null) {
            clearTimeout(copyTimer);
            copyTimer = null;
        }
        toolbar.remove();
    };
}
