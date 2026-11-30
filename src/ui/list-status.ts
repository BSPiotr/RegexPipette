// Status filters for the pipeline list.

import type { ScriptResult } from '../core/index.ts';
import type { StatusFilter } from './model.ts';
import type { Entry } from './suite.ts';

export const STATUS_FILTERS: { id: StatusFilter; label: string }[] = [
    { id: 'matched', label: 'Matched' },
    { id: 'no-matches', label: 'No matches' },
    { id: 'skipped', label: 'Skipped' },
    { id: 'errors', label: 'Errors' },
    { id: 'off', label: 'Off' },
];

export function statusOf(entry: Entry, result: ScriptResult | undefined): StatusFilter | null {
    if (entry.script.disabled) return 'off';
    if (!result) return null;
    if (result.status === 'error' || result.status === 'timed out') return 'errors';
    if (result.status === 'skipped') return 'skipped';
    return result.matchCount > 0 ? 'matched' : 'no-matches';
}
