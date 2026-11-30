// Match counts for the Variants panel.

import type { Entry } from './suite.ts';

/** Match counts per script index, for the message and then each variant, from one set of runs. */
export interface VariantRuns {
    entries: Entry[];
    /** One map per column: the original first, then each variant in order. */
    counts: Map<number, number>[];
}

export interface VariantRow {
    index: number;
    counts: number[];
}

/** Rows for every script that matches in any column, in suite order. */
export function variantRows(runs: VariantRuns): VariantRow[] {
    const indices = new Set<number>();
    for (const column of runs.counts) for (const [index, n] of column) if (n > 0) indices.add(index);
    return [...indices].sort((a, b) => a - b).map((index) => ({ index, counts: runs.counts.map((c) => c.get(index) ?? 0) }));
}
