// Temporary screen for phase 2, step 2: the preview frame on the public demo chat.
// Step 4 replaces it with the full app screen.

import { useMemo, useState } from 'react';
import { runPipeline, st } from '../core/index.ts';
import {
    applyTheme,
    createFormatter,
    createSanitizer,
    DARK_LITE,
    DEFAULT_BASE_URL,
    parseThemeFile,
    type FrameMessage,
    type StTheme,
    type WidthPreset,
} from '../render/index.ts';
import demoChat from '../../examples/public/demo-chat.jsonl?raw';
import demoPreset from '../../examples/public/demo-preset.json?raw';
import { PreviewFrame } from './PreviewFrame.tsx';

export function App() {
    const [width, setWidth] = useState<WidthPreset>('desktop');
    const [theme, setTheme] = useState<StTheme>(DARK_LITE);
    const [error, setError] = useState('');
    const applied = useMemo(() => applyTheme(theme), [theme]);

    const message = useMemo<FrameMessage>(() => {
        const preset = st.parsePreset(demoPreset);
        const chat = st.parseChat(demoChat);
        const m = chat.messages.at(-1)!;
        const result = runPipeline(
            preset.scripts,
            m.displayText || m.text,
            { user: chat.userName, char: chat.charName, characterOverride: m.name, localVariables: chat.variables },
            { target: 'display', placement: st.displayPlacement(m), depth: m.depth, inputIsSaved: true },
        );
        const formatter = createFormatter(createSanitizer(window, { mediaAllowed: false, baseUrl: DEFAULT_BASE_URL }));
        return {
            index: m.index,
            name: m.name,
            isUser: m.isUser,
            isSystem: m.isSystem,
            swipeId: m.swipeId,
            swipeCount: m.swipes.length,
            isLast: true,
            html: formatter.afterRegex(result.output, m),
        };
    }, []);

    async function importTheme(file: File | undefined) {
        if (!file) return;
        try {
            setTheme(parseThemeFile(await file.text()));
            setError('');
        } catch (e) {
            setError(e instanceof Error ? e.message : String(e));
        }
    }

    return (
        <main style={{ padding: 16, fontFamily: 'system-ui', background: '#111', color: '#ddd', minHeight: '100vh' }}>
            <h1>Regex Pipette</h1>
            <p>
                <button onClick={() => setWidth('desktop')}>Desktop</button>{' '}
                <button onClick={() => setWidth('narrow')}>Narrow</button>{' '}
                <label>
                    Import theme <input type="file" accept=".json" onChange={(e) => void importTheme(e.target.files?.[0])} />
                </label>{' '}
                {theme.name ?? 'Theme'} {error && <span role="alert">{error}</span>}
            </p>
            <PreviewFrame message={message} theme={applied} width={width} />
        </main>
    );
}
