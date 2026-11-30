import { describe, expect, it } from 'vitest';
import { findDependency, inspectScript, probeScript, runPipeline, scanUnknownMacros, type RegexScript } from '../src/core/index.ts';
import { createNodeWorker } from '../src/worker/node.ts';
import { PipelineWorkerPool, TaskTimeoutError } from '../src/worker/pool.ts';

function script(scriptName: string, findRegex: string, replaceString: string, extra: Partial<RegexScript> = {}): RegexScript {
    return {
        scriptName,
        findRegex,
        replaceString,
        trimStrings: [],
        placement: [2],
        disabled: false,
        markdownOnly: true,
        promptOnly: false,
        runOnEdit: true,
        substituteRegex: 0,
        minDepth: null,
        maxDepth: null,
        ...extra,
    };
}

const context = { user: 'Rin', char: 'Vale' };
const options = { target: 'display' as const, placement: 2, depth: 0 };

describe('inspectScript', () => {
    it('lists each match with numbered and named groups and its replacement', () => {
        const s = script('Tag', '/<(?<tag>\\w+)>(\\d)?/g', '[$<tag>$2]');
        const { result, matches, truncated } = inspectScript(s, 'a <b>1 <i>', context, options);
        expect(result.matchCount).toBe(2);
        expect(truncated).toBe(false);
        expect(matches[0]).toEqual({
            offset: 2,
            text: '<b>1',
            groups: [
                { name: '$1', value: 'b' },
                { name: '$2', value: '1' },
                { name: '$<tag>', value: 'b' },
            ],
            replacement: '[b1]',
        });
        expect(matches[1]!.groups[1]).toEqual({ name: '$2', value: undefined });
    });

    it('shows what a script that is off would match', () => {
        const s = script('Off', '/x/g', 'y', { disabled: true, placement: [1] });
        expect(inspectScript(s, 'xx', context, options).matches).toHaveLength(2);
    });

    it('stops listing at the limit', () => {
        const { matches, truncated } = inspectScript(script('All', '/./g', ''), 'abcdef', context, options, 3);
        expect(matches).toHaveLength(3);
        expect(truncated).toBe(true);
    });
});

describe('probeScript', () => {
    it('counts matches the way the script would run at that position', () => {
        expect(probeScript(script('A', '/a/g', 'b'), 'aaa', context, options).matchCount).toBe(3);
        const promptOnly = script('P', '/a/g', 'b', { markdownOnly: false, promptOnly: true });
        expect(probeScript(promptOnly, 'aaa', context, options).skipReason).toBe('wrong target');
    });

    it('skips a script with neither flag when the input is already saved', () => {
        const permanent = script('S', '/a/g', 'b', { markdownOnly: false, promptOnly: false });
        const display = { ...options, target: 'display' as const };
        expect(probeScript(permanent, 'aaa', context, display).matchCount).toBe(3);
        expect(probeScript(permanent, 'aaa', context, { ...display, inputIsSaved: true }).skipReason).toBe('input is saved');
    });
});

describe('findDependency', () => {
    it('finds the script whose output the matches need', () => {
        const scripts = [
            script('Frame', '/LEDGER/', '<ledger>ROWS</ledger>'),
            script('Unrelated', '/zzz/g', ''),
            script('Rows', '/(?<=<ledger>)ROWS/', 'row'),
        ];
        const run = runPipeline(scripts, 'LEDGER', context, { ...options, inputIsSaved: true });
        const inputs = run.results.slice(0, 2).map((r) => r.input);
        const dep = findDependency(scripts[2]!, inputs, run.results[2]!.input, context, options);
        expect(dep.step).toBe(0);
        // The unrelated script doesn't change the text, so its input is not run again.
        expect(dep.runs).toBe(2);
    });

    it('returns null when no earlier script matters', () => {
        const s = script('Alone', '/a/g', 'b');
        expect(findDependency(s, ['xa', 'xa'], 'xa', context, options).step).toBeNull();
    });
});

describe('scanUnknownMacros', () => {
    it('lists macros the engine leaves in place, once each', () => {
        expect(scanUnknownMacros('{{user}} {{weather::rain}} {{getvar::x}} {{weather}} {{.x}} {{// note}}')).toEqual(['weather']);
        expect(scanUnknownMacros('no macros')).toEqual([]);
    });
});

describe('pool tasks', () => {
    it('runs a task and times out a slow one', async () => {
        const pool = new PipelineWorkerPool(createNodeWorker, 300);
        try {
            const probe = await pool.task({ kind: 'probe', scripts: [script('A', '/a/g', 'b')], input: 'aa', context, options });
            expect(probe[0]!.matchCount).toBe(2);
            const slow = script('Slow', '/(a+)+$/', 'x');
            await expect(pool.task({ kind: 'inspect', script: slow, input: 'a'.repeat(40) + '!', context, options })).rejects.toBeInstanceOf(
                TaskTimeoutError,
            );
            const again = await pool.task({ kind: 'inspect', script: script('B', '/b/', 'c'), input: 'b', context, options });
            expect(again.matches).toHaveLength(1);
        } finally {
            pool.dispose();
        }
    });
});
