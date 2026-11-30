// Compares two lists of scripts for `Review changes`: scripts added, removed, and moved, and
// each changed field, with a line diff for the find regex and replace string.

import type { RegexScript } from './model.ts';

export interface ReviewScript {
    /** Identifies the same script in both lists, such as its place in the loaded file. */
    key: string;
    script: RegexScript;
}

export type DiffLine = { kind: 'same' | 'removed' | 'added'; text: string };

export type ReviewChange =
    | { kind: 'added'; key: string; name: string; newIndex: number }
    | { kind: 'removed'; key: string; name: string; oldIndex: number }
    | { kind: 'moved'; key: string; name: string; oldIndex: number; newIndex: number }
    | { kind: 'field'; key: string; name: string; field: string; label: string; before: string; after: string; diff: DiffLine[] | null };

export interface Review {
    changes: ReviewChange[];
    /** Changes counted one per field, and one per added, removed, or moved script. */
    changeCount: number;
    /** Scripts with at least one change. */
    scriptCount: number;
}

/** The labels SillyTavern's regex editor shows (editor.html:40-160). */
export const FIELD_LABELS: Record<string, string> = {
    scriptName: 'Script Name',
    findRegex: 'Find Regex',
    replaceString: 'Replace With',
    trimStrings: 'Trim Out',
    placement: 'Affects',
    minDepth: 'Min Depth',
    maxDepth: 'Max Depth',
    // The list's switch. SillyTavern's field is inverted, so the review never shows it as is.
    disabled: 'On',
    runOnEdit: 'Run On Edit',
    substituteRegex: 'Macros in Find Regex',
    markdownOnly: 'Alter Chat Display',
    promptOnly: 'Alter Outgoing Prompt',
    description: 'Description',
    id: 'ID',
};

const PLACEMENT_NAMES: Record<number, string> = { 0: 'Markdown (deprecated)', 1: 'User Input', 2: 'AI Output', 3: 'Slash Commands', 5: 'World Info', 6: 'Reasoning' };
const SUBSTITUTE_NAMES: Record<number, string> = { 0: "Don't substitute", 1: 'Substitute (raw)', 2: 'Substitute (escaped)' };

/** Fields that hold a switch. A missing value means off, as in SillyTavern. */
const SWITCHES = new Set(['disabled', 'runOnEdit', 'markdownOnly', 'promptOnly']);

/** A field's value as the review shows it. `disabled` shows as the `On` switch. */
export function fieldText(field: string, value: unknown): string {
    if (field === 'disabled' && (value === undefined || typeof value === 'boolean')) return value ? 'Off' : 'On';
    if (SWITCHES.has(field) && (value === undefined || typeof value === 'boolean')) return value ? 'On' : 'Off';
    if (value === undefined) return '(none)';
    if (field === 'placement' && Array.isArray(value)) return value.length ? value.map((p) => PLACEMENT_NAMES[p as number] ?? String(p)).join(', ') : '(none)';
    if (field === 'substituteRegex') return SUBSTITUTE_NAMES[Number(value)] ?? String(value);
    if (field === 'trimStrings' && Array.isArray(value)) return value.join('\n');
    if (typeof value === 'boolean') return value ? 'On' : 'Off';
    if (value === null) return field.endsWith('Depth') ? '(no limit)' : 'null';
    if (typeof value === 'string') return value;
    return JSON.stringify(value);
}

/** Fields that get a line diff. */
const DIFFED = new Set(['findRegex', 'replaceString', 'trimStrings', 'description']);

/** Line limit product past which the diff shows every line as removed and added. */
const DIFF_CELLS = 4_000_000;

/** A line diff: common lines at both ends, then the longest common run of lines between. */
export function diffLines(before: string, after: string): DiffLine[] {
    const a = before.split('\n');
    const b = after.split('\n');
    let head = 0;
    while (head < a.length && head < b.length && a[head] === b[head]) head++;
    let tail = 0;
    while (tail < a.length - head && tail < b.length - head && a[a.length - 1 - tail] === b[b.length - 1 - tail]) tail++;
    const midA = a.slice(head, a.length - tail);
    const midB = b.slice(head, b.length - tail);
    const out: DiffLine[] = a.slice(0, head).map((text) => ({ kind: 'same', text }));
    if (midA.length * midB.length > DIFF_CELLS) {
        out.push(...midA.map((text) => ({ kind: 'removed' as const, text })), ...midB.map((text) => ({ kind: 'added' as const, text })));
    } else {
        const n = midA.length;
        const m = midB.length;
        // lengths[i][j]: longest common run of midA[i..] and midB[j..].
        const lengths = Array.from({ length: n + 1 }, () => new Uint32Array(m + 1));
        for (let i = n - 1; i >= 0; i--) {
            for (let j = m - 1; j >= 0; j--) {
                lengths[i]![j] = midA[i] === midB[j] ? lengths[i + 1]![j + 1]! + 1 : Math.max(lengths[i + 1]![j]!, lengths[i]![j + 1]!);
            }
        }
        let i = 0;
        let j = 0;
        while (i < n || j < m) {
            if (i < n && j < m && midA[i] === midB[j]) {
                out.push({ kind: 'same', text: midA[i++]! });
                j++;
            } else if (i < n && (j === m || lengths[i + 1]![j]! >= lengths[i]![j + 1]!)) {
                out.push({ kind: 'removed', text: midA[i++]! });
            } else {
                out.push({ kind: 'added', text: midB[j++]! });
            }
        }
    }
    out.push(...a.slice(a.length - tail).map((text) => ({ kind: 'same' as const, text })));
    return out;
}

/**
 * The longest run of keys in `order` that keeps its order in `other`. The rest count as moved.
 * When two runs are as long, the one with keys earlier in `order` wins, so a script moved down
 * past its neighbor is the one reported as moved.
 */
function keptInOrder(order: string[], other: Map<string, number>): Set<string> {
    // Longest increasing subsequence, O(n log n), run from the end with positions negated so
    // ties go to earlier keys.
    order = [...order].reverse();
    const positions = order.map((k) => -other.get(k)!);
    const tails: number[] = [];
    const tailIndex: number[] = [];
    const previous = new Array<number>(positions.length).fill(-1);
    positions.forEach((p, i) => {
        let lo = 0;
        let hi = tails.length;
        while (lo < hi) {
            const mid = (lo + hi) >> 1;
            if (tails[mid]! < p) lo = mid + 1;
            else hi = mid;
        }
        tails[lo] = p;
        tailIndex[lo] = i;
        previous[i] = lo > 0 ? tailIndex[lo - 1]! : -1;
    });
    const kept = new Set<string>();
    for (let i = tailIndex[tails.length - 1] ?? -1; i !== -1; i = previous[i]!) kept.add(order[i]!);
    return kept;
}

const sameValue = (a: unknown, b: unknown) => a === b || JSON.stringify(a) === JSON.stringify(b);

/** Field order: the editor's, then any other keys in the order the scripts have them. */
function fieldsOf(before: RegexScript, after: RegexScript): string[] {
    const known = Object.keys(FIELD_LABELS);
    const rest = [...new Set([...Object.keys(before), ...Object.keys(after)])].filter((k) => !known.includes(k));
    return [...known, ...rest];
}

/** Compares the loaded scripts with the ones about to be written. */
export function reviewChanges(before: readonly ReviewScript[], after: readonly ReviewScript[]): Review {
    const oldIndex = new Map(before.map((s, i) => [s.key, i]));
    const newIndex = new Map(after.map((s, i) => [s.key, i]));
    const changes: ReviewChange[] = [];

    const common = after.filter((s) => oldIndex.has(s.key)).map((s) => s.key);
    const commonOld = new Map(before.filter((s) => newIndex.has(s.key)).map((s, i) => [s.key, i]));
    const kept = keptInOrder(common, commonOld);

    for (const [i, s] of before.entries()) {
        if (!newIndex.has(s.key)) changes.push({ kind: 'removed', key: s.key, name: s.script.scriptName, oldIndex: i });
    }
    for (const [i, s] of after.entries()) {
        const old = oldIndex.get(s.key);
        if (old === undefined) {
            changes.push({ kind: 'added', key: s.key, name: s.script.scriptName, newIndex: i });
            continue;
        }
        if (!kept.has(s.key)) changes.push({ kind: 'moved', key: s.key, name: s.script.scriptName, oldIndex: old, newIndex: i });
        const was = before[old]!.script;
        for (const field of fieldsOf(was, s.script)) {
            if (!(field in was) && !(field in s.script)) continue;
            if (sameValue(was[field], s.script[field])) continue;
            const b = fieldText(field, was[field]);
            const a = fieldText(field, s.script[field]);
            changes.push({
                kind: 'field',
                key: s.key,
                name: s.script.scriptName,
                field,
                label: FIELD_LABELS[field] ?? field,
                before: b,
                after: a,
                diff: DIFFED.has(field) ? diffLines(b, a) : null,
            });
        }
    }
    return { changes, changeCount: changes.length, scriptCount: new Set(changes.map((c) => c.key)).size };
}
