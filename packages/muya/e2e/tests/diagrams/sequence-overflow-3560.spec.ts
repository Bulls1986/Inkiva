import type { TState } from '@muyajs/core';
import { expect, test } from '../fixtures/muya';
import { editor } from '../helpers/selectors';

// marktext #3560: a wide rendered sequence-diagram <svg> overflowed the block
// and was clipped. The fix gives the fixed-size (no-viewBox) <svg> a viewBox
// derived from its width/height so `max-width: 100%` SCALES it to fit (rather
// than just clipping the box). A wide diagram must end up no wider than its
// block — i.e. fully visible, scaled down.
test('a wide sequence diagram scales to fit its block, not clipped (#3560)', async ({ page }) => {
    // Keep the fixture deterministic across CI viewport sizes: the regression
    // only exists when the diagram is intrinsically wider than its block.
    await page.setViewportSize({ width: 800, height: 720 });
    await page.evaluate(() => {
        // Inject a lightweight Tier 2 sequence renderer stub via DiagramRegistry
        // that emits a wide fixed-size SVG without viewBox so Muya's viewBox
        // normalization and scaling path (#3560) are verified end-to-end.
        window.__e2e!.defaultDiagramRegistry.register('sequence', async () => ({
            parse: () => ({
                drawSVG: (target: HTMLElement) => {
                    target.innerHTML = '<svg width="2400" height="400"><rect width="2400" height="400" /></svg>';
                },
            }),
        }));
    });
    try {
        await page.evaluate(() => {
            // many actors + long messages → a diagram far wider than the editor
            const seq = Array.from({ length: 18 }, (_, i) =>
                `Actor${i}->Actor${i + 1}: ${'a reasonably long message '.repeat(12)}${i}`).join('\n');
            window.muya!.setContent([{
                name: 'diagram',
                text: seq,
                meta: { lang: 'yaml', type: 'sequence' },
            }] as TState[]);
        });

        const svg = page.locator(`${editor.diagramPreview} > svg`).first();
        await expect(svg).toBeAttached({ timeout: 15_000 });
        await page.evaluate(() => {
            window.muya!.editor.activeContentBlock = null;
        });
        await expect(svg).toBeVisible({ timeout: 15_000 });

        await expect.poll(() => svg.getAttribute('viewBox'), { timeout: 8_000 }).not.toBeNull();

        await expect.poll(() => page.evaluate((sel) => {
            const svgEl = document.querySelector(`${sel} > svg`) as SVGSVGElement;
            if (!svgEl) return { wideEnough: false, fits: false };
            const block = svgEl.closest('figure.mu-diagram-block') as HTMLElement | null;
            if (!block) return { wideEnough: false, fits: false };
            const intrinsic = svgEl.viewBox.baseVal.width;
            const rendered = svgEl.getBoundingClientRect().width;
            const blockWidth = block.getBoundingClientRect().width;
            return {
                wideEnough: intrinsic > blockWidth,
                fits: rendered <= blockWidth + 1,
                intrinsic,
                rendered,
                blockWidth,
            };
        }, editor.diagramPreview), { timeout: 8_000 }).toMatchObject({
            wideEnough: true,
            fits: true,
        });
    }
    finally {
        await page.evaluate(() => {
            window.__e2e!.defaultDiagramRegistry.unregister('sequence');
        });
    }
});
