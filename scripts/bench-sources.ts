// Times a Display run on each private preset with and without source tracking.
// Run: node scripts/bench-sources.ts

import { runPipeline, st, type PipelineContext, type PipelineOptions } from '../src/core/index.ts';
import { readPrivate } from '../tests/helpers.ts';

const flux = readPrivate('fluxChat');
if (!flux) {
    console.log('examples/private has no Flux chat.');
    process.exit(0);
}
const chat = st.parseChat(flux);
const message = [...chat.messages].reverse().find((m) => !m.isUser && !m.isSystem)!;
const context: PipelineContext = { user: chat.userName, char: chat.charName, characterOverride: message.name, localVariables: chat.variables };
const options: PipelineOptions = { target: 'display', placement: 2, depth: message.depth, inputIsSaved: true };

const median = (xs: number[]) => [...xs].sort((a, b) => a - b)[Math.floor(xs.length / 2)]!;

for (const key of ['bride', 'shiro', 'sola', 'vexa'] as const) {
    const text = readPrivate(key);
    if (!text) continue;
    const scripts = st.parsePreset(text).scripts;
    const time = (trackSources: boolean) => {
        const runs: number[] = [];
        for (let i = 0; i < 7; i++) {
            const t0 = performance.now();
            runPipeline(scripts, message.text, context, { ...options, trackSources });
            runs.push(performance.now() - t0);
        }
        return median(runs);
    };
    const plain = time(false);
    const tracked = time(true);
    console.log(`${key}: ${plain.toFixed(1)} ms plain, ${tracked.toFixed(1)} ms tracked`);
}
