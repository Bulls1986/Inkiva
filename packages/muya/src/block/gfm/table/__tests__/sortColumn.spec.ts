// @vitest-environment happy-dom

import type Table from '../index';
import fs from 'node:fs/promises';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { Muya } from '../../../../muya';
import { compareTableCellValues } from '../index';

const bootedHosts: HTMLElement[] = [];
let originalVersion: string | undefined;
let hadVersion = false;

beforeEach(() => {
    hadVersion = 'MUYA_VERSION' in window;
    originalVersion = window.MUYA_VERSION;
    window.MUYA_VERSION = 'test';
});

afterEach(() => {
    while (bootedHosts.length) {
        const host = bootedHosts.pop()!;
        host.remove();
    }
    document.getSelection()?.removeAllRanges();
    if (hadVersion)
        window.MUYA_VERSION = originalVersion as string;
    else
        delete (window as Partial<Window>).MUYA_VERSION;
});

function bootMuya(markdown: string, readOnly = false): Muya {
    const host = document.createElement('div');
    document.body.appendChild(host);
    const muya = new Muya(host, { markdown, readOnly } as ConstructorParameters<typeof Muya>[1]);
    muya.init();
    bootedHosts.push(muya.domNode);
    return muya;
}

function findTable(muya: Muya): Table {
    let table: Table | null = null;
    // eslint-disable-next-line ts/no-explicit-any
    const visit = (block: any) => {
        if (table)
            return;
        if (block?.blockName === 'table') {
            table = block as Table;
            return;
        }
        if (block?.children)
            block.children.forEach(visit);
    };
    muya.editor.scrollPage?.children.forEach(visit);
    if (!table)
        throw new Error('Expected a table block');
    return table;
}

describe('bL-033: wide table horizontal reading & quick column sort', () => {
    it('compares numeric, natural text, and empty cells deterministically', () => {
        expect(compareTableCellValues('2', '10', 'asc')).toBeLessThan(0);
        expect(compareTableCellValues('1,200', '900', 'asc')).toBeGreaterThan(0);
        expect(compareTableCellValues('2', '10', 'desc')).toBeGreaterThan(0);
        expect(compareTableCellValues('item-2', 'item-10', 'asc')).toBeLessThan(0);
        expect(compareTableCellValues('', 'alpha', 'asc')).toBeGreaterThan(0);
        expect(compareTableCellValues('', 'alpha', 'desc')).toBeGreaterThan(0);
    });

    it('sorts body rows asc/desc while preserving header, column alignments, standard GFM output, and Undo', () => {
        const initialMd = [
            '| Name | Score | Notes |',
            '| :--- | :---: | ---: |',
            '| Charlie | 100 | c |',
            '| Alice | 20 | a |',
            '| Bob |  | b |',
        ].join('\n');

        const muya = bootMuya(initialMd);
        const table = findTable(muya);

        // Sort Score (column 1) ascending -> 20, 100, '' (empty last)
        const cursor = table.sortByColumn(1, 'asc', 1);
        expect(cursor).not.toBeNull();

        const sortedAsc = muya.getMarkdown();
        expect(sortedAsc).toMatch(/\|\s*Name\s*\|\s*Score\s*\|\s*Notes\s*\|/);
        expect(sortedAsc).toMatch(/\|:-{3,}\s*\|:-{3,}:\|\s*-{3,}:\|/);
        expect(sortedAsc).not.toMatch(/<!--|data-sort/);

        const ascLines = sortedAsc.trim().split('\n');
        expect(ascLines[2]).toContain('Alice');
        expect(ascLines[3]).toContain('Charlie');
        expect(ascLines[4]).toContain('Bob');

        // Sort Score descending -> 100, 20, '' (empty still last)
        findTable(muya).sortByColumn(1, 'desc', 1);
        const descLines = muya.getMarkdown().trim().split('\n');
        expect(descLines[2]).toContain('Charlie');
        expect(descLines[3]).toContain('Alice');
        expect(descLines[4]).toContain('Bob');

        // Native Undo restores previous order
        muya.undo();
        const afterFirstUndo = muya.getMarkdown().trim().split('\n');
        expect(afterFirstUndo[2]).toContain('Alice');

        muya.undo();
        const afterSecondUndo = muya.getMarkdown().trim().split('\n');
        expect(afterSecondUndo[2]).toContain('Charlie');
    });

    it('treats single-body-row or readOnly tables as safe no-ops', () => {
        const singleRowMd = [
            '| ColA | ColB |',
            '| --- | --- |',
            '| Only | 1 |',
        ].join('\n');
        const muyaSingle = bootMuya(singleRowMd);
        const beforeSingle = muyaSingle.getMarkdown().trim();
        const singleTable = findTable(muyaSingle);
        singleTable.sortByColumn(0, 'desc');
        expect(muyaSingle.getMarkdown().trim()).toBe(beforeSingle);

        const multiRowMd = [
            '| ColA | ColB |',
            '| --- | --- |',
            '| B | 2 |',
            '| A | 1 |',
        ].join('\n');
        const muyaReadOnly = bootMuya(multiRowMd, true);
        const beforeReadOnly = muyaReadOnly.getMarkdown().trim();
        const roTable = findTable(muyaReadOnly);
        expect(roTable.sortByColumn(0, 'asc')).toBeNull();
        expect(muyaReadOnly.getMarkdown().trim()).toBe(beforeReadOnly);
    });

    it('configures wide-table horizontal scroll and cell min-width in blockSyntax.css', async () => {
        const cssPath = path.resolve(
            import.meta.dirname,
            '../../../../assets/styles/blockSyntax.css',
        );
        const css = await fs.readFile(cssPath, 'utf8');
        expect(css).toContain('overflow-x: auto;');
        expect(css).toContain('min-width: 96px;');
        expect(css).toContain('min-width: 100%;');
        expect(css).toContain('width: max-content;');
        expect(css).toContain('--table-scroll-shadow');
    });

    it('preserves toggleColumnSort direction across _replaceState and flips immediately on already-sorted columns', () => {
        const alreadyAscMd = [
            '| Name | Score |',
            '| --- | --- |',
            '| Alice | 10 |',
            '| Bob | 20 |',
            '| Charlie | 30 |',
        ].join('\n');

        const muya = bootMuya(alreadyAscMd);

        // 1st click on already-ascending column 1 flips directly to descending (30, 20, 10)
        findTable(muya).toggleColumnSort(1, 0);
        const step1 = muya.getMarkdown().trim().split('\n');
        expect(step1[2]).toContain('30');
        expect(step1[4]).toContain('10');

        // 2nd click toggles back to ascending (10, 20, 30)
        findTable(muya).toggleColumnSort(1, 0);
        const step2 = muya.getMarkdown().trim().split('\n');
        expect(step2[2]).toContain('10');
        expect(step2[4]).toContain('30');

        // 3rd click toggles again to descending (30, 20, 10)
        findTable(muya).toggleColumnSort(1, 0);
        const step3 = muya.getMarkdown().trim().split('\n');
        expect(step3[2]).toContain('30');
        expect(step3[4]).toContain('10');
    });
});
