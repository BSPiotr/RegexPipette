// Lists the knobs, colors, and selector warnings of each script in a preset, for checking.
// Run: node scripts/knob-report.ts <preset.json> [script name filter]

import { readFileSync } from 'node:fs';
import { findColors, findKnobs, st, unreachableSelectors } from '../src/core/index.ts';

const [file, filter] = process.argv.slice(2);
if (!file) {
    console.log('Usage: node scripts/knob-report.ts <preset.json> [script name filter]');
    process.exit(1);
}
const scripts = st.parsePreset(readFileSync(file, 'utf8')).scripts;
for (const [i, s] of scripts.entries()) {
    if (filter && !s.scriptName.includes(filter)) continue;
    const t0 = performance.now();
    const knobs = findKnobs(s.replaceString);
    const ms = performance.now() - t0;
    const colors = findColors(s.replaceString);
    const warnings = unreachableSelectors(s.replaceString);
    console.log(`#${i} ${s.scriptName}: ${knobs.length} knobs, ${colors.length} colors, ${warnings.length} selector warnings, ${ms.toFixed(1)} ms`);
    if (filter) {
        for (const k of knobs) {
            const where = k.owner.type === 'inline' ? `<${k.owner.tag}${k.owner.classes.length ? '.' + k.owner.classes.join('.') : ''}>` : k.owner.selector;
            console.log(`   ${where} ${k.property}: ${k.kind} ${k.text}${k.note ? ' (no picker)' : ''}`);
        }
        for (const w of warnings) console.log(`   warning: ${w.selector} -> ${w.name}`);
    }
}
