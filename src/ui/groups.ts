// Groups scripts by name prefix, so a long suite reads as a few sections.
//
// The rule, tuned on the Bride, Shiro, Vexa, and Sola presets:
// 1. A name that starts with a number such as `03.07`, `10a9b`, or `22` has that number's
//    leading digits as its number key: `03`, `10`, `22`.
// 2. The label is the text before the first `:` or ` - `, after the number if there is one:
//    `FF6a5 Ledger: Rows` gives `FF6a5 Ledger`, `35 - Voice: Peach` gives `Voice`. A numbered
//    name with neither separator uses the rest of the name, so Shiro's `23 Scene Bar` and
//    `24 Scene Bar: Fallback` group. An unnumbered name with neither separator has no label.
// 3. Neighbors that share a number key form a group. Sola's `03.01 Chip: …` to
//    `03.27 Faculty: …` are one group.
// 4. Neighbors left over that share a label form a group. Shiro numbers every script once
//    (`05 Subtext: …`, `06 Subtext: …`), so its groups come from the labels.
// A group needs at least two scripts in a row, in the same source.

import type { Entry, Source } from './suite.ts';

const NUMBER = /^(\d+)[.\da-z]*(?=[\s:._-]|$)/i;

export interface NameParts {
    /** Leading digits of the number at the start of the name, or null. */
    number: string | null;
    /** Text before the first `:` or ` - `, after any number. See rule 2. */
    label: string | null;
}

export function nameParts(name: string): NameParts {
    const trimmed = name.trim();
    const numberMatch = NUMBER.exec(trimmed);
    const rest = numberMatch ? trimmed.slice(numberMatch[0].length).replace(/^[\s:._-]+/, '') : trimmed;
    const cut = [rest.indexOf(':'), rest.indexOf(' - ')].filter((i) => i > 0);
    const label = cut.length ? rest.slice(0, Math.min(...cut)).trim() : numberMatch ? rest.trim() : null;
    return { number: numberMatch ? numberMatch[1]! : null, label: label || null };
}

export interface Group {
    /** Key for the collapsed state: source and prefix. */
    key: string;
    source: Source;
    /** The prefix the group shares. */
    prefix: string;
    /** The header text: the prefix, and for a number the labels it covers. */
    title: string;
    /** Entry indices, in a row. */
    start: number;
    end: number;
}

/** `03 Card, Cast, Chip …`: the number and its most used labels. */
function numberTitle(number: string, parts: NameParts[]): string {
    const counts = new Map<string, number>();
    for (const p of parts) if (p.label) counts.set(p.label, (counts.get(p.label) ?? 0) + 1);
    const labels = [...counts].sort((a, b) => b[1] - a[1]).map(([label]) => label);
    if (labels.length === 0) return number;
    return `${number} ${labels.slice(0, 3).join(', ')}${labels.length > 3 ? ' …' : ''}`;
}

/**
 * Finds the groups in `entries`. Each entry belongs to at most one group, and entries outside
 * every group stand alone.
 */
export function findGroups(entries: Entry[]): Group[] {
    const parts = entries.map((e) => nameParts(e.script.scriptName));
    const taken = new Array<boolean>(entries.length).fill(false);
    const groups: Group[] = [];

    const collect = (keyOf: (i: number) => string | null, show: (i: number) => string) => {
        let i = 0;
        while (i < entries.length) {
            const key = taken[i] ? null : keyOf(i);
            if (!key) {
                i++;
                continue;
            }
            let j = i + 1;
            while (j < entries.length && !taken[j] && keyOf(j) === key && entries[j]!.source === entries[i]!.source) j++;
            if (j - i >= 2) {
                for (let k = i; k < j; k++) taken[k] = true;
                const prefix = show(i);
                groups.push({
                    key: `${entries[i]!.source}:${prefix}`,
                    source: entries[i]!.source,
                    prefix,
                    title: parts[i]!.number === prefix ? numberTitle(prefix, parts.slice(i, j)) : prefix,
                    start: i,
                    end: j - 1,
                });
            }
            i = j;
        }
    };

    collect(
        (i) => parts[i]!.number,
        (i) => parts[i]!.number!,
    );
    collect(
        (i) => parts[i]!.label?.toLowerCase() ?? null,
        (i) => parts[i]!.label!,
    );
    return groups.sort((a, b) => a.start - b.start);
}
