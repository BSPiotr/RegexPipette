// The step view's diff: line by line first, then by character within changed lines. It runs in
// a worker under a time budget, and returns a note in place of a diff that would take longer.

export type Segment = { kind: 'same' | 'added' | 'removed'; text: string } | { kind: 'elided'; count: number };

export type DiffRow =
    | { kind: 'same'; text: string }
    | { kind: 'fold'; count: number }
    | { kind: 'removed' | 'added'; segments: Segment[] };

export interface StepDiff {
    /** null when the diff would take longer than the budget. */
    rows: DiffRow[] | null;
    added: number;
    removed: number;
    /** Time the diff took, in ms. */
    ms: number;
}

/** Unchanged lines kept around each change. */
const CONTEXT = 3;
/** Unchanged runs inside a line longer than this are cut down to their ends. */
const LONG_RUN = 240;
const RUN_END = 80;
/** Changed runs longer than this show their start and end. */
const LONG_CHANGE = 6000;
const CHANGE_HEAD = 4000;
const CHANGE_TAIL = 1000;
/** Lines in the middle part above which the line diff gives up on the shortest edit. */
const MAX_LINE_COST = 2_000_000;
/** Characters in a changed line's middle part above which it's shown whole as removed and added. */
const MAX_CHAR_MIDDLE = 4000;

class OverBudget extends Error {}

/**
 * Myers' shortest edit script between two lists, as pairs of matched indices. Checks the clock
 * every so often and throws OverBudget past the deadline.
 */
function myers<T>(a: T[], b: T[], deadline: () => boolean): [number, number][] {
    const n = a.length;
    const m = b.length;
    const max = n + m;
    const v = new Int32Array(2 * max + 2);
    const trace: Int32Array[] = [];
    let found = -1;
    for (let d = 0; d <= max; d++) {
        trace.push(v.slice());
        for (let k = -d; k <= d; k += 2) {
            let x = k === -d || (k !== d && v[max + k - 1]! < v[max + k + 1]!) ? v[max + k + 1]! : v[max + k - 1]! + 1;
            let y = x - k;
            while (x < n && y < m && a[x] === b[y]) {
                x++;
                y++;
            }
            v[max + k] = x;
            if (x >= n && y >= m) {
                found = d;
                break;
            }
        }
        if (found !== -1) break;
        if ((d & 15) === 0 && deadline()) throw new OverBudget();
    }
    // Walk back through the trace for the matched pairs.
    const pairs: [number, number][] = [];
    let x = n;
    let y = m;
    for (let d = found; d > 0; d--) {
        const vd = trace[d]!;
        const k = x - y;
        const prevK = k === -d || (k !== d && vd[max + k - 1]! < vd[max + k + 1]!) ? k + 1 : k - 1;
        const prevX = vd[max + prevK]!;
        const prevY = prevX - prevK;
        while (x > prevX && y > prevY) pairs.push([--x, --y]);
        x = prevX;
        y = prevY;
    }
    while (x > 0 && y > 0) pairs.push([--x, --y]);
    return pairs.reverse();
}

/** Segments for one side of a changed line pair, with long unchanged runs cut down. */
function sideSegments(parts: { same: boolean; text: string }[], kind: 'added' | 'removed'): Segment[] {
    const out: Segment[] = [];
    for (const p of parts) {
        if (!p.text) continue;
        if (!p.same) {
            // A script can add tens of kilobytes at once. The start and end show what it is.
            const chars = p.text.length > LONG_CHANGE ? Array.from(p.text) : null;
            if (chars && chars.length > LONG_CHANGE) out.push({ kind, text: chars.slice(0, CHANGE_HEAD).join('') }, { kind: 'elided', count: chars.length - CHANGE_HEAD - CHANGE_TAIL }, { kind, text: chars.slice(-CHANGE_TAIL).join('') });
            else out.push({ kind, text: p.text });
        }
        else if (p.text.length > LONG_RUN) {
            const chars = Array.from(p.text);
            if (chars.length <= LONG_RUN) out.push({ kind: 'same', text: p.text });
            else out.push({ kind: 'same', text: chars.slice(0, RUN_END).join('') }, { kind: 'elided', count: chars.length - 2 * RUN_END }, { kind: 'same', text: chars.slice(-RUN_END).join('') });
        } else out.push({ kind: 'same', text: p.text });
    }
    return out;
}

/** Equal runs shorter than this between two changes become part of the change. */
const MIN_EQUAL = 6;
/** When the equal part of a middle is under this share, the middle shows whole as removed and added. */
const MIN_SHARED = 0.3;

type Op = { kind: 'equal' | 'delete' | 'insert'; text: string };

/** The character edit script of `a` to `b`, with short equal runs folded into the changes around them. */
function charOps(a: string, b: string, deadline: () => boolean): Op[] {
    const ac = Array.from(a);
    const bc = Array.from(b);
    const ops: Op[] = [];
    const push = (kind: Op['kind'], text: string) => {
        if (!text) return;
        const last = ops.at(-1);
        if (last?.kind === kind) last.text += text;
        else ops.push({ kind, text });
    };
    let i = 0;
    let j = 0;
    for (const [x, y] of [...myers(ac, bc, deadline), [ac.length, bc.length] as [number, number]]) {
        push('delete', ac.slice(i, x).join(''));
        push('insert', bc.slice(j, y).join(''));
        if (x < ac.length) push('equal', ac[x]!);
        i = x + 1;
        j = y + 1;
    }
    // A few shared characters, such as a `<` in two different tags, read as noise.
    const out: Op[] = [];
    const add = (kind: Op['kind'], text: string) => {
        const last = out.at(-1);
        if (last?.kind === kind) last.text += text;
        else out.push({ kind, text });
    };
    let pendingDelete = '';
    let pendingInsert = '';
    const flush = () => {
        if (pendingDelete) add('delete', pendingDelete);
        if (pendingInsert) add('insert', pendingInsert);
        pendingDelete = pendingInsert = '';
    };
    ops.forEach((op, k) => {
        if (op.kind === 'delete') pendingDelete += op.text;
        else if (op.kind === 'insert') pendingInsert += op.text;
        else if (k > 0 && k < ops.length - 1 && Array.from(op.text).length < MIN_EQUAL) {
            pendingDelete += op.text;
            pendingInsert += op.text;
        } else {
            flush();
            add('equal', op.text);
        }
    });
    flush();
    return out;
}

/** Splits a line pair into segments: common ends, and a character diff of the middle when it's short. */
function charDiff(before: string, after: string, deadline: () => boolean): { removed: Segment[]; added: Segment[] } {
    let head = 0;
    while (head < before.length && head < after.length && before[head] === after[head]) head++;
    let tail = 0;
    while (tail < before.length - head && tail < after.length - head && before[before.length - 1 - tail] === after[after.length - 1 - tail]) tail++;
    // Keep surrogate pairs whole.
    if (head > 0 && /[\uD800-\uDBFF]/.test(before[head - 1]!)) head--;
    if (tail > 0 && /[\uDC00-\uDFFF]/.test(before[before.length - tail]!)) tail--;
    const a = before.slice(head, before.length - tail);
    const b = after.slice(head, after.length - tail);
    const left: { same: boolean; text: string }[] = [{ same: true, text: before.slice(0, head) }];
    const right: { same: boolean; text: string }[] = [{ same: true, text: after.slice(0, head) }];
    let ops: Op[] = [];
    if (a.length && b.length && a.length + b.length <= MAX_CHAR_MIDDLE) {
        ops = charOps(a, b, deadline);
        const shared = ops.filter((o) => o.kind === 'equal').reduce((n, o) => n + o.text.length, 0);
        if (shared < MIN_SHARED * Math.min(a.length, b.length)) ops = [];
    }
    if (!ops.length) ops = [{ kind: 'delete', text: a }, { kind: 'insert', text: b }];
    for (const op of ops) {
        if (op.kind !== 'insert') left.push({ same: op.kind === 'equal', text: op.text });
        if (op.kind !== 'delete') right.push({ same: op.kind === 'equal', text: op.text });
    }
    left.push({ same: true, text: before.slice(before.length - tail) });
    right.push({ same: true, text: after.slice(after.length - tail) });
    return { removed: sideSegments(left, 'removed'), added: sideSegments(right, 'added') };
}

/** An unchanged line, cut down when it's long. */
function sameRow(text: string): DiffRow {
    const chars = Array.from(text);
    return { kind: 'same', text: chars.length > 2 * LONG_RUN ? chars.slice(0, LONG_RUN).join('') + '…' : text };
}

/** The diff between a step's input and output. */
export function diffText(before: string, after: string, now: () => number, budgetMs = 200): StepDiff {
    const start = now();
    const deadline = () => now() - start > budgetMs;
    try {
        const a = before.split('\n');
        const b = after.split('\n');
        let head = 0;
        while (head < a.length && head < b.length && a[head] === b[head]) head++;
        let tail = 0;
        while (tail < a.length - head && tail < b.length - head && a[a.length - 1 - tail] === b[b.length - 1 - tail]) tail++;
        const am = a.slice(head, a.length - tail);
        const bm = b.slice(head, b.length - tail);
        // Line ops over the whole text: same, removed, added, by line index.
        type Op = { kind: 'same'; a: number; b: number } | { kind: 'removed'; a: number } | { kind: 'added'; b: number };
        const ops: Op[] = [];
        for (let i = 0; i < head; i++) ops.push({ kind: 'same', a: i, b: i });
        const pairs = am.length * bm.length > MAX_LINE_COST || !am.length || !bm.length ? [] : myers(am, bm, deadline);
        let i = 0;
        let j = 0;
        for (const [x, y] of [...pairs, [am.length, bm.length] as [number, number]]) {
            for (; i < x; i++) ops.push({ kind: 'removed', a: head + i });
            for (; j < y; j++) ops.push({ kind: 'added', b: head + j });
            if (x < am.length) ops.push({ kind: 'same', a: head + x, b: head + y });
            i = x + 1;
            j = y + 1;
        }
        for (let t = 0; t < tail; t++) ops.push({ kind: 'same', a: a.length - tail + t, b: b.length - tail + t });

        // Rows: changes with context, and folds for long unchanged stretches. Each run of removed
        // lines pairs with the run of added lines after it for the character diff.
        const near = new Uint8Array(ops.length);
        ops.forEach((op, k) => {
            if (op.kind === 'same') return;
            for (let c = Math.max(0, k - CONTEXT); c <= Math.min(ops.length - 1, k + CONTEXT); c++) near[c] = 1;
        });
        const rows: DiffRow[] = [];
        let added = 0;
        let removed = 0;
        let folded = 0;
        for (let k = 0; k < ops.length; ) {
            const op = ops[k]!;
            if (op.kind === 'same') {
                if (!near[k]) folded++;
                else {
                    if (folded) rows.push({ kind: 'fold', count: folded });
                    folded = 0;
                    rows.push(sameRow(a[op.a]!));
                }
                k++;
                continue;
            }
            if (folded) rows.push({ kind: 'fold', count: folded });
            folded = 0;
            const gone: string[] = [];
            const come: string[] = [];
            while (k < ops.length && ops[k]!.kind === 'removed') gone.push(a[(ops[k++] as { a: number }).a]!);
            while (k < ops.length && ops[k]!.kind === 'added') come.push(b[(ops[k++] as { b: number }).b]!);
            removed += gone.length;
            added += come.length;
            const paired = Math.min(gone.length, come.length);
            const removedRows: DiffRow[] = [];
            const addedRows: DiffRow[] = [];
            for (let p = 0; p < Math.max(gone.length, come.length); p++) {
                if (p < paired) {
                    const d = charDiff(gone[p]!, come[p]!, deadline);
                    removedRows.push({ kind: 'removed', segments: d.removed });
                    addedRows.push({ kind: 'added', segments: d.added });
                } else if (p < gone.length) removedRows.push({ kind: 'removed', segments: sideSegments([{ same: false, text: gone[p]! }], 'removed') });
                else addedRows.push({ kind: 'added', segments: sideSegments([{ same: false, text: come[p]! }], 'added') });
            }
            rows.push(...removedRows, ...addedRows);
            if (deadline()) throw new OverBudget();
        }
        if (folded) rows.push({ kind: 'fold', count: folded });
        return { rows, added, removed, ms: now() - start };
    } catch (e) {
        if (e instanceof OverBudget) return { rows: null, added: 0, removed: 0, ms: now() - start };
        throw e;
    }
}
