export interface IHeadingNumberingEntry {
    level: number;
    nocount?: boolean;
}

/**
 * Compute hierarchical heading numbers matching the export CSS counter rules
 * (`pdf.ts`): H1 is skipped, H2..H6 format as `1. `, `1.1. `, ..., and
 * `.nocount` headings are skipped without advancing counters.
 */
export function computeHeadingNumbers(
    headings: readonly IHeadingNumberingEntry[],
): (string | null)[] {
    const counters = [0, 0, 0, 0, 0]; // H2..H6

    return headings.map(({ level, nocount }) => {
        if (nocount || !Number.isInteger(level) || level < 2 || level > 6) {
            return null;
        }

        const idx = level - 2;
        counters[idx] += 1;
        for (let i = idx + 1; i < counters.length; i += 1) {
            counters[i] = 0;
        }

        return `${counters.slice(0, idx + 1).join('.')}. `;
    });
}
