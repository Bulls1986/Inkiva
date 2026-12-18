// @vitest-environment happy-dom
import { readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { MUYA_DEFAULT_OPTIONS } from '../../config';
import { Muya } from '../../muya';
import { ParagraphFrontButton } from '../paragraphFrontButton';
import { TableRowColumMenu } from '../tableRowColumMenu';

const here = dirname(fileURLToPath(import.meta.url));
const muyaSrc = resolve(here, '../..');

function readMuyaSrc(rel: string): string {
    return readFileSync(resolve(muyaSrc, rel), 'utf8').replace(/\r\n/g, '\n');
}

describe('pR 1B Muya UI micro-polish', () => {
    it('removes hardcoded fenced watermark from blockSyntax.css and hardcoded #ffffff from imageEditTool', () => {
        const blockSyntax = readMuyaSrc('assets/styles/blockSyntax.css');
        expect(blockSyntax).not.toContain('content: \'fenced\'');
        expect(blockSyntax).not.toContain('.mu-fenced-code.mu-active .mu-code::after');

        const imageEditCss = readMuyaSrc('ui/imageEditTool/index.css');
        expect(imageEditCss).not.toContain('color: #ffffff;');
        expect(imageEditCss).toContain('var(--interaction-on-accent');
    });

    it('uses dark-safe high-contrast tokens and >=6px right inset for table column sort button', () => {
        const blockSyntax = readMuyaSrc('assets/styles/blockSyntax.css');
        const sortRuleMatch = /\.mu-table-sort-btn\s*\{([\s\S]*?)\}/.exec(blockSyntax);
        expect(sortRuleMatch).toBeTruthy();
        expect(sortRuleMatch![1]).toContain('var(--surface-elevated');
        expect(sortRuleMatch![1]).toContain('var(--text-primary');
        expect(sortRuleMatch![1]).not.toContain('#ffffff');

        const tableTs = readMuyaSrc('block/gfm/table/index.ts');
        expect(tableTs).toContain('cellRect.width - 24');
    });

    it('suppresses ParagraphFrontButton gutter icon on task-list blocks to eliminate double checkboxes', () => {
        Muya.use(ParagraphFrontButton);
        const container = document.createElement('div');
        document.body.appendChild(container);
        const muya = new Muya(container, {
            ...MUYA_DEFAULT_OPTIONS,
            markdown: '- [x] First task\n- [ ] Second task',
        });
        muya.init();

        try {
            const frontButton = Array.from(muya.ui.shownFloat).find(
                p => (p as { name?: string }).name === 'mu-front-button',
            ) as ParagraphFrontButton | undefined;
            // Also verify direct instantiation + show() guard on task-list
            const btn = frontButton ?? new ParagraphFrontButton(muya);
            const taskListBlock = muya.editor.scrollPage!.firstChild!;
            expect(taskListBlock.blockName).toBe('task-list');

            btn.show(taskListBlock as never);
            const floatBox = document.querySelector('.mu-front-button-wrapper') as HTMLElement | null;
            expect((btn as unknown as { _status: boolean })._status).toBe(false);
            expect(floatBox?.style.opacity).not.toBe('1');
            if (!frontButton)
                btn.destroy();
        }
        finally {
            muya.destroy();
            muya.domNode.remove();
            container.remove();
        }
    });

    it('marks TableRowColumMenu with is-pointer-open on right-click and removes it on ArrowDown keyboard navigation', () => {
        Muya.use(TableRowColumMenu);
        const container = document.createElement('div');
        document.body.appendChild(container);
        const muya = new Muya(container, {
            ...MUYA_DEFAULT_OPTIONS,
            markdown: '| A | B |\n| --- | --- |\n| 1 | 2 |',
        });
        muya.init();

        try {
            const menu = new TableRowColumMenu(muya);
            const td = muya.domNode.querySelector('td')!;
            td.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, button: 2 }));
            muya.eventCenter.emit('muya-table-bar', {
                reference: td,
                tableInfo: { barType: 'cell' },
                block: null,
                trigger: 'pointer',
            });

            expect(menu.floatBox!.classList.contains('is-pointer-open')).toBe(true);

            menu.floatBox!.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowDown', bubbles: true }));
            expect(menu.floatBox!.classList.contains('is-pointer-open')).toBe(false);

            const menuCss = readMuyaSrc('ui/tableRowColumMenu/index.css');
            expect(menuCss).toContain('.is-pointer-open');
            menu.destroy();
        }
        finally {
            muya.destroy();
            muya.domNode.remove();
            container.remove();
        }
    });
});
