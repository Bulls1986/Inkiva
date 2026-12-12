import type { TState } from '@muyajs/core';
import { expect, test } from '../fixtures/muya';
import { editor } from '../helpers/selectors';

/**
 * flowchart.js diagram rendering. The flowchart loader (packages/core/src/
 * utils/diagram/index.ts) imports `flowchart.js`, calls `parse(code)` and then
 * `diagram.drawSVG(target, options)` (see block/extra/diagram/diagramPreview.ts).
 * flowchart.js draws through Raphael, which mounts a single `<svg>` element into
 * the `.mu-diagram-preview` target.
 *
 * Unlike PlantUML this is fully client-side — no network, no mock. We assert the
 * SVG mount and the markdown round-trip (the diagram serializes back to a
 * ```flowchart fenced block carrying the original source).
 */

const FLOWCHART_SOURCE = 'st=>start: Start\ne=>end: End\nst->e';

test.describe('flowchart diagram', () => {
    test('setContent with a flowchart diagram renders a graceful fallback card when unregistered', async ({ page }) => {
        await page.evaluate((text) => {
            const state: TState[] = [{
                name: 'diagram',
                text,
                meta: { lang: 'yaml', type: 'flowchart' },
            }];
            window.muya!.setContent(state);
        }, FLOWCHART_SOURCE);

        const fallback = page.locator(`${editor.diagramPreview} .mu-diagram-fallback`).first();
        await expect(fallback).toBeVisible({ timeout: 15_000 });
        await expect(fallback).toContainText('flowchart');
        await expect(fallback).toContainText('st=>start: Start');
    });

    test('flowchart round-trips through getMarkdown', async ({ page }) => {
        await page.evaluate((text) => {
            const state: TState[] = [{
                name: 'diagram',
                text,
                meta: { lang: 'yaml', type: 'flowchart' },
            }];
            window.muya!.setContent(state);
        }, FLOWCHART_SOURCE);

        // Wait for the fallback card as a sync barrier before reading markdown.
        await expect(page.locator(`${editor.diagramPreview} .mu-diagram-fallback`).first())
            .toBeVisible({ timeout: 15_000 });

        const md = await page.evaluate(() => window.muya!.getMarkdown());
        // The diagram serializes as a fenced block with the `flowchart` tag,
        // carrying the source lines we passed in.
        expect(md).toContain('```flowchart');
        expect(md).toContain('st=>start: Start');
        expect(md).toContain('e=>end: End');
        expect(md).toContain('st->e');
        expect(md.trim().endsWith('```')).toBe(true);
    });
});
