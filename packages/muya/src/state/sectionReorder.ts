import type { IAtxHeadingState, ISetextHeadingState, TState } from './types';

export type HeadingSectionDropPosition = 'before' | 'after';

export type THeadingState = IAtxHeadingState | ISetextHeadingState;

export interface IHeadingSectionRange {
    start: number;
    end: number;
    level: number;
}

export interface ISectionReorderResult {
    moved: boolean;
    nextHeadingIndex: number;
    nextState: TState[];
    remapBlockIndex: (oldIndex: number) => number;
}

function identityIndex(oldIndex: number): number {
    return oldIndex;
}

/** Whether a top-level state node is a markdown heading (`atx-heading` or `setext-heading`). */
export function isHeadingState(state: TState | undefined): state is THeadingState {
    return state?.name === 'atx-heading' || state?.name === 'setext-heading';
}

/**
 * Compute the contiguous top-level block range `[start, end)` owned by the
 * heading at `headingIndex` (up to, but excluding, the next heading whose
 * level is `<= level`). Returns `null` if `headingIndex` is not a heading.
 */
export function getHeadingSectionRange(
    state: readonly TState[],
    headingIndex: number,
): IHeadingSectionRange | null {
    if (!Number.isInteger(headingIndex) || headingIndex < 0 || headingIndex >= state.length)
        return null;

    const heading = state[headingIndex];
    if (!isHeadingState(heading))
        return null;

    const level = heading.meta.level;
    let end = state.length;
    for (let i = headingIndex + 1; i < state.length; i++) {
        const candidate = state[i];
        if (isHeadingState(candidate) && candidate.meta.level <= level) {
            end = i;
            break;
        }
    }

    return {
        start: headingIndex,
        end,
        level,
    };
}

/**
 * Purely reorder a heading section `[srcStart, srcEnd)` before or after a
 * target heading's section without rewriting heading `#` levels or crossing
 * document-leading frontmatter.
 */
export function reorderHeadingSection(
    state: TState[],
    sourceBlockIndex: number,
    targetBlockIndex: number,
    position: HeadingSectionDropPosition,
): ISectionReorderResult {
    const noop = (): ISectionReorderResult => ({
        moved: false,
        nextHeadingIndex: sourceBlockIndex,
        nextState: state,
        remapBlockIndex: identityIndex,
    });

    const sourceRange = getHeadingSectionRange(state, sourceBlockIndex);
    const targetRange = getHeadingSectionRange(state, targetBlockIndex);
    if (!sourceRange || !targetRange)
        return noop();

    const { start: srcStart, end: srcEnd } = sourceRange;

    // Prevent dropping a section onto itself or anywhere inside its own subtree.
    if (targetBlockIndex >= srcStart && targetBlockIndex < srcEnd)
        return noop();

    let rawInsertIndex = position === 'before'
        ? targetRange.start
        : targetRange.end;

    // Never place a heading section ahead of a leading frontmatter block.
    if (rawInsertIndex === 0 && state[0]?.name === 'frontmatter')
        rawInsertIndex = 1;

    // Inserting immediately before or immediately after the source slice is a no-op.
    if (rawInsertIndex >= srcStart && rawInsertIndex <= srcEnd)
        return noop();

    const sectionLen = srcEnd - srcStart;
    const section = state.slice(srcStart, srcEnd);

    if (rawInsertIndex < srcStart) {
        const nextState = [
            ...state.slice(0, rawInsertIndex),
            ...section,
            ...state.slice(rawInsertIndex, srcStart),
            ...state.slice(srcEnd),
        ];
        const nextHeadingIndex = rawInsertIndex;
        const remapBlockIndex = (oldIndex: number): number => {
            if (oldIndex < rawInsertIndex || oldIndex >= srcEnd)
                return oldIndex;
            if (oldIndex >= srcStart && oldIndex < srcEnd)
                return nextHeadingIndex + (oldIndex - srcStart);
            return oldIndex + sectionLen;
        };

        return {
            moved: true,
            nextHeadingIndex,
            nextState,
            remapBlockIndex,
        };
    }

    const nextState = [
        ...state.slice(0, srcStart),
        ...state.slice(srcEnd, rawInsertIndex),
        ...section,
        ...state.slice(rawInsertIndex),
    ];
    const nextHeadingIndex = rawInsertIndex - sectionLen;
    const remapBlockIndex = (oldIndex: number): number => {
        if (oldIndex < srcStart || oldIndex >= rawInsertIndex)
            return oldIndex;
        if (oldIndex >= srcStart && oldIndex < srcEnd)
            return nextHeadingIndex + (oldIndex - srcStart);
        return oldIndex - sectionLen;
    };

    return {
        moved: true,
        nextHeadingIndex,
        nextState,
        remapBlockIndex,
    };
}
