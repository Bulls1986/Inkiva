import type { Page } from '@playwright/test';
import { expect, test } from '../fixtures/muya';
import { getMarkdown, getState } from '../helpers/api';
import { metaKey } from '../helpers/keyboard';
import { editor } from '../helpers/selectors';

interface IStateNode {
    name: string;
    text?: string;
    children?: IStateNode[];
}

async function getBlocks(page: Page): Promise<IStateNode[]> {
    return (await getState(page)) as IStateNode[];
}

async function setContentAndWait(page: Page, md: string): Promise<void> {
    await page.evaluate((content) => window.muya!.setContent(content), md);
    await expect.poll(async () => getMarkdown(page)).toBe(md.endsWith('\n') ? md : `${md}\n`);
}

async function getActiveCursor(page: Page): Promise<{
    anchorBlockName: string | null;
    anchorText: string | null;
    anchorOffset: number | null;
    activeClassOnPageBreak: boolean;
}> {
    return page.evaluate(() => {
        const sel = window.muya!.editor.selection.getSelection();
        const pageBreakEl = document.querySelector('.mu-page-break');
        return {
            anchorBlockName: sel?.anchor?.block?.blockName ?? null,
            anchorText: sel?.anchor?.block?.text ?? null,
            anchorOffset: sel?.anchor?.offset ?? null,
            activeClassOnPageBreak: pageBreakEl?.classList.contains('mu-active') ?? false,
        };
    });
}

test.describe('explicit page break atomic interaction (BL-001)', () => {
    test('clicking .mu-page-break activates .mu-active and Backspace/Delete removes only the break', async ({ page }) => {
        await setContentAndWait(page, 'First line\n\n<!-- pagebreak -->\n\nSecond line\n');

        const pb = page.locator(editor.pageBreak).first();
        await expect(pb).toBeVisible();

        const cursorStyle = await pb.evaluate(el => getComputedStyle(el).cursor);
        expect(cursorStyle).toBe('pointer');

        await pb.click();

        await expect(pb).toHaveClass(/mu-active/);
        const cursor = await getActiveCursor(page);
        expect(cursor.anchorBlockName).toBe('pagebreak.content');

        // Active badge background must be opaque (layered with surface-editor) to hide the dashed line behind text.
        const afterBg = await pb.evaluate(el => getComputedStyle(el, '::after').backgroundImage);
        expect(afterBg).not.toBe('none');

        await page.keyboard.press('Backspace');

        await expect(page.locator(editor.pageBreak)).toHaveCount(0);
        await expect.poll(async () => getMarkdown(page)).toBe('First line\n\nSecond line\n');
    });

    test('single ArrowUp, ArrowDown, ArrowLeft, and ArrowRight step cleanly across page break and append paragraph at end', async ({ page }) => {
        await setContentAndWait(page, 'Top paragraph\n\n<!-- pagebreak -->\n\nBottom paragraph\n');

        // Place caret at offset 0 of Bottom paragraph, ArrowUp enters pagebreak.content, next ArrowUp crosses to Top paragraph in 1 press.
        await page.evaluate(() => {
            const p2 = window.muya!.editor.scrollPage!.lastContentInDescendant()!;
            p2.setCursor(0, 0, true);
        });
        await page.keyboard.press('ArrowUp');
        await expect.poll(async () => (await getActiveCursor(page)).anchorBlockName).toBe('pagebreak.content');

        await page.keyboard.press('ArrowUp');
        await expect.poll(async () => (await getActiveCursor(page)).anchorText).toBe('Top paragraph');
        expect((await getActiveCursor(page)).anchorOffset).toBe('Top paragraph'.length);

        // From end of Top paragraph: ArrowDown enters page break, next ArrowDown crosses to Bottom paragraph in 1 press.
        await page.keyboard.press('ArrowDown');
        await expect.poll(async () => (await getActiveCursor(page)).anchorBlockName).toBe('pagebreak.content');

        await page.keyboard.press('ArrowDown');
        await expect.poll(async () => (await getActiveCursor(page)).anchorText).toBe('Bottom paragraph');
        expect((await getActiveCursor(page)).anchorOffset).toBe(0);

        // From clicked page break: single ArrowLeft jumps to Top paragraph end; click again and single ArrowRight jumps to Bottom paragraph start.
        await page.locator(editor.pageBreak).first().click();
        await expect(page.locator(editor.pageBreak).first()).toHaveClass(/mu-active/);
        await page.keyboard.press('ArrowLeft');
        await expect.poll(async () => (await getActiveCursor(page)).anchorText).toBe('Top paragraph');

        await page.locator(editor.pageBreak).first().click();
        await expect(page.locator(editor.pageBreak).first()).toHaveClass(/mu-active/);
        await page.keyboard.press('ArrowRight');
        await expect.poll(async () => (await getActiveCursor(page)).anchorText).toBe('Bottom paragraph');
        expect((await getActiveCursor(page)).anchorOffset).toBe(0);

        // Page break at end of document: ArrowDown appends an empty trailing paragraph and focuses it.
        await setContentAndWait(page, 'Only section\n\n<!-- pagebreak -->\n');
        await page.locator(editor.pageBreak).first().click();
        await expect(page.locator(editor.pageBreak).first()).toHaveClass(/mu-active/);
        await page.keyboard.press('ArrowDown');

        await expect.poll(async () => {
            const blocks = await getBlocks(page);
            return blocks.map(b => b.name);
        }).toEqual(['paragraph', 'page-break', 'paragraph']);
        expect((await getActiveCursor(page)).anchorBlockName).toBe('paragraph.content');
        expect((await getActiveCursor(page)).anchorOffset).toBe(0);
    });

    test('Backspace at offset 0 of paragraph after page break atomically removes break without swallowing paragraph text', async ({ page }) => {
        await setContentAndWait(page, 'First line\n\n<!-- pagebreak -->\n\nSecond line\n');

        await page.evaluate(() => {
            const p2 = window.muya!.editor.scrollPage!.lastContentInDescendant()!;
            p2.setCursor(0, 0, true);
        });

        await page.keyboard.press('Backspace');

        await expect(page.locator(editor.pageBreak)).toHaveCount(0);
        await expect.poll(async () => getMarkdown(page)).toBe('First line\n\nSecond line\n');

        const cursor = await getActiveCursor(page);
        expect(cursor.anchorBlockName).toBe('paragraph.content');
        expect(cursor.anchorText).toBe('Second line');
        expect(cursor.anchorOffset).toBe(0);
    });

    test('pasting mid-paragraph, pasting on active page break, and cross-block cut keep page break atomic', async ({ browserName, context, page }) => {
        test.skip(browserName !== 'chromium', 'ClipboardItem plain-text write path uses Chromium permissions.');
        await context.grantPermissions(['clipboard-read', 'clipboard-write']);

        // 1) Paste <!-- pagebreak --> into middle of "Hello world" -> splits into Hello / pagebreak / world without swallowing "world"
        await setContentAndWait(page, 'Hello world\n');
        await page.evaluate(async () => {
            const p = window.muya!.editor.scrollPage!.firstContentInDescendant()!;
            p.setCursor(6, 6, true);
            window.muya!.focus();
            window.muya!.domNode.focus();
            await navigator.clipboard.writeText('<!-- pagebreak -->');
        });
        await page.keyboard.press(`${metaKey()}+v`);

        await expect.poll(async () => getMarkdown(page)).toBe('Hello \n\n<!-- pagebreak -->\n\nworld\n');

        // 2) Cursor on PageBreakContent + paste inserts pasted block below PageBreak without corrupting PageBreakContent.text
        await page.locator(editor.pageBreak).first().click();
        await expect(page.locator(editor.pageBreak).first()).toHaveClass(/mu-active/);
        await page.evaluate(async () => {
            await navigator.clipboard.writeText('Inserted after break');
            window.muya!.focus();
            window.muya!.domNode.focus();
        });
        await page.keyboard.press(`${metaKey()}+v`);

        await expect.poll(async () => getMarkdown(page)).toBe(
            'Hello \n\n<!-- pagebreak -->\n\nInserted after break\n\nworld\n',
        );

        // 3) Cross-block cut from paragraph into PageBreak removes PageBreak atomically without leaking <!-- pagebreak --> fragments
        await page.evaluate(() => {
            window.muya!.setContent('Alpha tail\n\n<!-- pagebreak -->\n\nBeta\n');
            const first = window.muya!.editor.scrollPage!.firstContentInDescendant()!;
            const pbContent = first.nextContentInContext()!;
            window.muya!.editor.selection.setSelection(
                { offset: 6, block: first, path: first.path },
                { offset: 5, block: pbContent, path: pbContent.path },
            );
            window.muya!.domNode.focus();
        });
        await page.keyboard.press(`${metaKey()}+x`);

        await expect.poll(async () => getMarkdown(page)).toBe('Alpha \n\nBeta\n');
    });
});
