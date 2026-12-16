import type { TState } from '../types';
import { describe, expect, it } from 'vitest';
import {
    getHeadingSectionRange,
    isHeadingState,
    reorderHeadingSection,
} from '../sectionReorder';

function heading(level: number, text: string, setext = false): TState {
    if (setext) {
        return {
            name: 'setext-heading',
            meta: {
                level,
                underline: level === 1
                    ? '==='
                    : '---',
            },
            text,
        };
    }
    return {
        name: 'atx-heading',
        meta: { level },
        text: `${'#'.repeat(level)} ${text}`,
    };
}

function para(text: string): TState {
    return { name: 'paragraph', text };
}

function code(text: string): TState {
    return {
        name: 'code-block',
        meta: { type: 'fenced', lang: 'ts', fenceClosed: true },
        text,
    };
}

function table(cell: string): TState {
    return {
        name: 'table',
        children: [
            {
                name: 'table.row',
                children: [
                    {
                        name: 'table.cell',
                        meta: { align: 'none' },
                        text: cell,
                    },
                ],
            },
        ],
    };
}

function frontmatter(text = 'title: Doc'): TState {
    return {
        name: 'frontmatter',
        meta: { lang: 'yaml', style: '-' },
        text,
    };
}

describe('sectionReorder', () => {
    it('identifies heading states and computes section ranges', () => {
        const state: TState[] = [
            frontmatter(),
            heading(1, 'Intro'),
            para('intro body'),
            heading(2, 'Sub'),
            para('sub body'),
            heading(1, 'Next', true),
            para('next body'),
        ];

        expect(isHeadingState(state[0])).toBe(false);
        expect(isHeadingState(state[1])).toBe(true);
        expect(isHeadingState(state[5])).toBe(true);

        expect(getHeadingSectionRange(state, 1)).toEqual({ start: 1, end: 5, level: 1 });
        expect(getHeadingSectionRange(state, 3)).toEqual({ start: 3, end: 5, level: 2 });
        expect(getHeadingSectionRange(state, 5)).toEqual({ start: 5, end: 7, level: 1 });
        expect(getHeadingSectionRange(state, 0)).toBeNull();
    });

    it('moves a section backward before target and remaps indices bijectively', () => {
        const state: TState[] = [
            frontmatter(), // 0
            heading(2, 'First'), // 1
            para('p1'), // 2
            heading(2, 'Second'), // 3
            heading(3, 'Second Child'), // 4
            code('const x = 1;'), // 5
            table('cell'), // 6
            heading(2, 'Third'), // 7
        ];

        const result = reorderHeadingSection(state, 3, 1, 'before');
        expect(result.moved).toBe(true);
        expect(result.nextHeadingIndex).toBe(1);
        expect(result.nextState.map(b => (b as { text?: string }).text ?? b.name)).toEqual([
            'title: Doc',
            '## Second',
            '### Second Child',
            'const x = 1;',
            'table',
            '## First',
            'p1',
            '## Third',
        ]);

        // Verify remapBlockIndex maps every old block to its exact new position
        for (let oldIdx = 0; oldIdx < state.length; oldIdx++) {
            const newIdx = result.remapBlockIndex(oldIdx);
            expect(result.nextState[newIdx]).toEqual(state[oldIdx]);
        }
    });

    it('moves a section forward after target entire section without splitting target body', () => {
        const state: TState[] = [
            heading(2, 'Alpha'), // 0
            para('alpha body'), // 1
            heading(2, 'Beta'), // 2
            para('beta body'), // 3
            heading(3, 'Beta Child'), // 4
            para('beta child body'), // 5
            heading(2, 'Gamma'), // 6
        ];

        const result = reorderHeadingSection(state, 0, 2, 'after');
        expect(result.moved).toBe(true);
        expect(result.nextHeadingIndex).toBe(4);
        expect(result.nextState.map(b => (b as { text?: string }).text)).toEqual([
            '## Beta',
            'beta body',
            '### Beta Child',
            'beta child body',
            '## Alpha',
            'alpha body',
            '## Gamma',
        ]);

        for (let oldIdx = 0; oldIdx < state.length; oldIdx++) {
            const newIdx = result.remapBlockIndex(oldIdx);
            expect(result.nextState[newIdx]).toEqual(state[oldIdx]);
        }
    });

    it('preserves heading # levels even when moving under a different level parent', () => {
        const state: TState[] = [
            heading(1, 'Top'), // 0
            heading(2, 'Child'), // 1
            para('child body'), // 2
            heading(3, 'Deep'), // 3
            para('deep body'), // 4
        ];

        const result = reorderHeadingSection(state, 3, 1, 'before');
        expect(result.moved).toBe(true);
        expect(result.nextHeadingIndex).toBe(1);
        expect((result.nextState[1] as { meta: { level: number } }).meta.level).toBe(3);
        expect((result.nextState[1] as { text: string }).text).toBe('### Deep');
    });

    it('supports mixed atx-heading and setext-heading', () => {
        const state: TState[] = [
            heading(1, 'Setext One', true), // 0
            para('one'), // 1
            heading(1, 'Atx Two', false), // 2
            para('two'), // 3
        ];

        const result = reorderHeadingSection(state, 2, 0, 'before');
        expect(result.moved).toBe(true);
        expect(result.nextHeadingIndex).toBe(0);
        expect(result.nextState[0].name).toBe('atx-heading');
        expect(result.nextState[2].name).toBe('setext-heading');
    });

    it('rejects dropping into self or own subtree', () => {
        const state: TState[] = [
            heading(1, 'Parent'), // 0
            para('body'), // 1
            heading(2, 'Child'), // 2
            heading(3, 'Grandchild'), // 3
            heading(1, 'Sibling'), // 4
        ];

        expect(reorderHeadingSection(state, 0, 0, 'before').moved).toBe(false);
        expect(reorderHeadingSection(state, 0, 0, 'after').moved).toBe(false);
        expect(reorderHeadingSection(state, 0, 2, 'before').moved).toBe(false);
        expect(reorderHeadingSection(state, 0, 3, 'after').moved).toBe(false);
    });

    it('rejects no-op moves that leave section in the exact same position', () => {
        const state: TState[] = [
            heading(2, 'A'), // 0
            para('a'), // 1
            heading(2, 'B'), // 2
            para('b'), // 3
        ];

        // Moving A before B is already A's position
        expect(reorderHeadingSection(state, 0, 2, 'before').moved).toBe(false);
        // Moving B after A is already B's position
        expect(reorderHeadingSection(state, 2, 0, 'after').moved).toBe(false);
    });

    it('rejects out-of-bounds or non-heading indices', () => {
        const state: TState[] = [
            frontmatter(), // 0
            heading(1, 'A'), // 1
            para('p'), // 2
            heading(1, 'B'), // 3
        ];

        expect(reorderHeadingSection(state, -1, 1, 'before').moved).toBe(false);
        expect(reorderHeadingSection(state, 1, 99, 'before').moved).toBe(false);
        expect(reorderHeadingSection(state, 0, 1, 'before').moved).toBe(false);
        expect(reorderHeadingSection(state, 1, 2, 'before').moved).toBe(false);
    });
});
