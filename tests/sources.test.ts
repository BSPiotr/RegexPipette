// Source tracking: which script wrote each part of the output.

import { describe, expect, it } from 'vitest';
import { FROM_MESSAGE, runPipeline, spanAt, st, type PipelineContext, type PipelineOptions, type RegexScript, type SourceSpan } from '../src/core/index.ts';
import { readPrivate } from './helpers.ts';

const context: PipelineContext = { user: 'Ana', char: 'Flux' };
const saved: PipelineOptions = { target: 'saved', placement: 2 };

function script(name: string, findRegex: string, replaceString: string, extra: Partial<RegexScript> = {}): RegexScript {
    return {
        scriptName: name,
        findRegex,
        replaceString,
        trimStrings: [],
        placement: [2],
        disabled: false,
        markdownOnly: false,
        promptOnly: false,
        runOnEdit: true,
        substituteRegex: 0,
        minDepth: null,
        maxDepth: null,
        ...extra,
    };
}

/** Each character's source as `script:tpl`, or `m` for the message, run-length joined. */
function describeMap(text: string, map: SourceSpan[]): string[] {
    return map.map((s) => `${JSON.stringify(text.slice(s.start, s.end))} ${s.script === FROM_MESSAGE ? 'm' : `${s.script}@${s.tpl}`}`);
}

function covers(text: string, map: SourceSpan[]): boolean {
    let pos = 0;
    for (const s of map) {
        if (s.start !== pos || s.end <= s.start) return false;
        pos = s.end;
    }
    return pos === text.length;
}

describe('source map', () => {
    it('names the script for literal text and the message for {{match}}', () => {
        const r = runPipeline([script('A', '/world/', '<b>{{match}}</b>')], 'hello world!', context, { ...saved, trackSources: true });
        expect(r.output).toBe('hello <b>world</b>!');
        expect(describeMap(r.output, r.sourceMap!)).toEqual(['"hello " m', '"<b>" 0@0', '"world" m', '"</b>" 0@12', '"!" m']);
    });

    it('keeps the earlier script for a tag another script moves through a group', () => {
        const scripts = [script('A', '/world/', '<b>{{match}}</b>'), script('B', '/(<b>.*?<\\/b>)/', '<div class="x">$1</div>')];
        const r = runPipeline(scripts, 'hello world', context, { ...saved, trackSources: true });
        expect(r.output).toBe('hello <div class="x"><b>world</b></div>');
        expect(spanAt(r.sourceMap!, r.output.indexOf('<div'))).toMatchObject({ script: 1, tpl: 0 });
        expect(spanAt(r.sourceMap!, r.output.indexOf('<b>'))).toMatchObject({ script: 0, tpl: 0 });
        expect(spanAt(r.sourceMap!, r.output.indexOf('world'))).toMatchObject({ script: FROM_MESSAGE });
        expect(spanAt(r.sourceMap!, r.output.indexOf('</div>'))).toMatchObject({ script: 1, tpl: 17 });
    });

    it('names the later script when it rewrites the tag itself', () => {
        const scripts = [script('A', '/world/', '<b>{{match}}</b>'), script('B', '/<b>/', '<i>')];
        const r = runPipeline(scripts, 'world', context, { ...saved, trackSources: true });
        expect(r.output).toBe('<i>world</b>');
        expect(describeMap(r.output, r.sourceMap!)).toEqual(['"<i>" 1@0', '"world" m', '"</b>" 0@12']);
    });

    it('counts macro output as the script with no place in the replace string', () => {
        const r = runPipeline([script('A', '/x/', '<span>{{user}}</span>')], 'x', context, { ...saved, trackSources: true });
        expect(r.output).toBe('<span>Ana</span>');
        expect(describeMap(r.output, r.sourceMap!)).toEqual(['"<span>" 0@0', '"Ana" 0@-1', '"</span>" 0@14']);
    });

    it('maps named groups and trim strings', () => {
        const s = script('A', '/\\[(?<name>[^\\]]+)\\]/g', '<p>$<name></p>', { trimStrings: ['!'] });
        const r = runPipeline([s], 'a [Bo!b] c', context, { ...saved, trackSources: true });
        expect(r.output).toBe('a <p>Bob</p> c');
        expect(covers(r.output, r.sourceMap!)).toBe(true);
        expect(spanAt(r.sourceMap!, 5)).toMatchObject({ script: FROM_MESSAGE });
        expect(spanAt(r.sourceMap!, r.output.indexOf('</p>'))).toMatchObject({ script: 0, tpl: 10 });
    });

    it('gives each match its own number', () => {
        const r = runPipeline([script('A', '/o/g', '<i>o</i>')], 'foo', context, { ...saved, trackSources: true });
        expect(r.sourceMap!.filter((s) => s.script === 0).map((s) => s.match)).toEqual([0, 1]);
    });

    it('replays edits after resuming, and runs again past results without edits', () => {
        const scripts = [script('A', '/a/', '<b>a</b>'), script('B', '/b/', '<i>b</i>')];
        const plain = runPipeline(scripts, 'ab', context, saved);
        const tracked = runPipeline(scripts, 'ab', context, { ...saved, trackSources: true, resume: { fromIndex: 1, results: plain.results } });
        const fresh = runPipeline(scripts, 'ab', context, { ...saved, trackSources: true });
        expect(tracked.output).toBe(fresh.output);
        expect(tracked.sourceMap).toEqual(fresh.sourceMap);
        const again = runPipeline(scripts, 'ab', context, { ...saved, trackSources: true, resume: { fromIndex: 1, results: fresh.results } });
        expect(again.sourceMap).toEqual(fresh.sourceMap);
    });
});

const presets = { bride: readPrivate('bride'), shiro: readPrivate('shiro'), sola: readPrivate('sola'), vexa: readPrivate('vexa') };
const flux = readPrivate('fluxChat');

describe.skipIf(!flux)('source tracking on the private presets', () => {
    for (const [name, text] of Object.entries(presets)) {
        it.skipIf(!text)(`${name}: tracking leaves every step's text the same and covers the output`, () => {
            const preset = st.parsePreset(text!);
            const chat = st.parseChat(flux!);
            const message = [...chat.messages].reverse().find((m) => !m.isUser && !m.isSystem)!;
            const ctx: PipelineContext = { user: chat.userName, char: chat.charName, characterOverride: message.name, localVariables: chat.variables };
            for (const options of [
                { target: 'display', placement: 2, depth: message.depth, inputIsSaved: true },
                { target: 'saved', placement: 2 },
            ] as PipelineOptions[]) {
                const plain = runPipeline(preset.scripts, message.text, ctx, options);
                const tracked = runPipeline(preset.scripts, message.text, ctx, { ...options, trackSources: true });
                expect(tracked.output).toBe(plain.output);
                expect(tracked.results.map((r) => r.output)).toEqual(plain.results.map((r) => r.output));
                expect(covers(tracked.output, tracked.sourceMap!)).toBe(true);
            }
        });
    }
});
