// @vitest-environment happy-dom

import { readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { Muya } from '../../muya';
import { ImageToolBar } from '../imageToolbar';
import imageIcons from '../imageToolbar/config';
import { InlineFormatToolbar } from '../inlineFormatToolbar';
import formatIcons from '../inlineFormatToolbar/config';
import { ParagraphQuickInsertMenu } from '../paragraphQuickInsertMenu';
import { MENU_CONFIG } from '../paragraphQuickInsertMenu/config';
import { TableColumnToolbar } from '../tableColumnToolbar';
import tableColumnIcons from '../tableColumnToolbar/config';
import { TableRowColumMenu } from '../tableRowColumMenu';

const uiDir = resolve(dirname(fileURLToPath(import.meta.url)), '..');
function readUiFile(relPath: string): string {
    return readFileSync(resolve(uiDir, relPath), 'utf8');
}

const bootedHosts: HTMLElement[] = [];

function createOverlayHarness() {
    window.MUYA_VERSION = 'test';
    if (typeof globalThis.ResizeObserver === 'undefined') {
        globalThis.ResizeObserver = class {
            observe() {}
            unobserve() {}
            disconnect() {}
        } as unknown as typeof ResizeObserver;
    }
    const container = document.createElement('div');
    document.body.appendChild(container);
    bootedHosts.push(container);
    const muya = new Muya(container, { markdown: 'hello' });
    return { container, muya };
}

describe('m5 BL-010 Muya overlays vector SVG & menu contract', () => {
    beforeEach(() => {
        document.body.innerHTML = '';
        vi.stubGlobal('requestAnimationFrame', (cb: FrameRequestCallback) => {
            cb(0);
            return 1;
        });
    });

    afterEach(() => {
        while (bootedHosts.length > 0) {
            bootedHosts.pop()!.remove();
        }
        vi.unstubAllGlobals();
    });

    it('replaces PNG icons and drop-shadow hacks in tableColumnToolbar, imageToolbar, and inlineFormatToolbar with vector SVGs', () => {
        for (const path of [
            'tableColumnToolbar/config.ts',
            'tableColumnToolbar/index.ts',
            'tableColumnToolbar/index.css',
            'imageToolbar/config.ts',
            'imageToolbar/index.ts',
            'imageToolbar/index.css',
            'inlineFormatToolbar/config.ts',
            'inlineFormatToolbar/index.ts',
            'inlineFormatToolbar/index.css',
        ]) {
            const source = readUiFile(path);
            expect(source, `${path} should not import PNG bitmaps`).not.toMatch(/\.png['"]/);
            expect(source, `${path} should not use filter: drop-shadow`).not.toContain('drop-shadow');
        }

        const { muya } = createOverlayHarness();

        const tableToolbar = new TableColumnToolbar(muya);
        const mockCell = {
            align: 'left',
            rowOffset: 0,
            table: {
                rowCount: 2,
                columnCount: 2,
                setColumnAlignment: vi.fn(),
            },
            row: {
                offset: () => 0,
            },
            domNode: document.createElement('td'),
        };
        muya.eventCenter.emit('muya-table-properties', { block: mockCell, focus: false });
        const tableSvgs = tableToolbar.floatBox!.querySelectorAll('li.item svg');
        expect(tableSvgs.length).toBe(tableColumnIcons.filter(i => 'svg' in i).length);
        expect(tableSvgs.length).toBe(3);
        expect(tableToolbar.floatBox!.querySelectorAll('i.icon-inner').length).toBe(0);
        for (const svg of tableSvgs) {
            expect(svg.getAttribute('viewBox')).toBe('0 0 16 16');
        }

        const imageToolbar = new ImageToolBar(muya);
        (imageToolbar as unknown as {
            _imageInfo: { token: { attrs: Record<string, string> }; imageId: string };
            _render: () => void;
        })._imageInfo = {
            token: { attrs: {} },
            imageId: 'img-1',
        };
        (imageToolbar as unknown as { _render: () => void })._render();
        const imageSvgs = imageToolbar.floatBox!.querySelectorAll('li.item svg');
        expect(imageSvgs.length).toBe(imageIcons.length);
        expect(imageToolbar.floatBox!.querySelectorAll('i.icon-inner').length).toBe(0);
        for (const svg of imageSvgs) {
            expect(svg.getAttribute('viewBox')).toBe('0 0 16 16');
        }

        const formatToolbar = new InlineFormatToolbar(muya);
        (formatToolbar as unknown as { _formats: unknown[]; _render: () => void })._formats = [];
        (formatToolbar as unknown as { _render: () => void })._render();
        const formatSvgs = formatToolbar.floatBox!.querySelectorAll('li.item svg');
        expect(formatSvgs.length).toBe(formatIcons.length);
        expect(formatToolbar.floatBox!.querySelectorAll('i.icon-inner').length).toBe(0);
        for (const svg of formatSvgs) {
            expect(svg.getAttribute('viewBox')).toBe('0 0 16 16');
        }

        const imageCss = readUiFile('imageToolbar/index.css');
        expect(imageCss).toContain('li.item.delete:hover');
        expect(imageCss).toContain('--interaction-danger-text');
        expect(imageCss).toContain('--interaction-danger-soft');
    });

    it('renders tableRowColumMenu with >=32px rows, SVG icons, single group divider, and danger colors on all remove items', () => {
        const menuCss = readUiFile('tableRowColumMenu/index.css');
        expect(menuCss).toMatch(/height:\s*32px;/);
        expect(menuCss).toMatch(/line-height:\s*32px;/);
        expect(menuCss).toContain('.is-danger');
        expect(menuCss).toContain('--interaction-danger-text');
        expect(menuCss).toContain('--interaction-danger-soft');

        const { muya } = createOverlayHarness();
        const menu = new TableRowColumMenu(muya);
        muya.eventCenter.emit('muya-table-bar', {
            reference: document.createElement('td'),
            tableInfo: { barType: 'cell' },
            block: null,
        });

        const items = Array.from(menu.floatBox!.querySelectorAll('li.item'));
        expect(items.length).toBe(7);

        for (const item of items) {
            const svg = item.querySelector('svg');
            expect(svg).not.toBeNull();
            expect(svg?.getAttribute('viewBox')).toBe('0 0 16 16');
        }

        const dangerItems = items.slice(4);
        for (const item of dangerItems) {
            expect(item.classList.contains('is-danger')).toBe(true);
        }
        expect(items[4].classList.contains('is-group-start')).toBe(true);
        expect(items[5].classList.contains('is-group-start')).toBe(false);
        expect(items[6].classList.contains('is-group-start')).toBe(false);
    });

    it('uses a dedicated dashed page-break SVG icon in slash quick insert instead of reusing hrIcon', () => {
        const quickConfig = readUiFile('paragraphQuickInsertMenu/config.ts');
        expect(quickConfig).not.toMatch(/label:\s*'page-break'[\s\S]{0,120}icon:\s*hrIcon/);

        const allItems = MENU_CONFIG.flatMap(section => section.children);
        const pageBreakItem = allItems.find(item => item.label === 'page-break');
        const hrItem = allItems.find(item => item.label === 'thematic-break');
        expect(pageBreakItem).toBeDefined();
        expect(hrItem).toBeDefined();
        expect('svgIcon' in pageBreakItem! && pageBreakItem!.svgIcon).toBeTruthy();

        const { muya } = createOverlayHarness();
        const quickInsert = new ParagraphQuickInsertMenu(muya);
        const pageBreakEl = quickInsert.floatBox!.querySelector('[data-label="page-break"]');
        expect(pageBreakEl).not.toBeNull();
        const pageBreakSvg = pageBreakEl!.querySelector('svg');
        expect(pageBreakSvg).not.toBeNull();
        expect(pageBreakSvg?.getAttribute('viewBox')).toBe('0 0 16 16');
    });
});
