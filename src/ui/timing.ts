// Timings and state the end-to-end tests read from window.__pipette.

export interface PipetteTimings {
    /** Runs finished so far. */
    runs: number;
    /** Wall time of the last run in the worker, in ms. */
    lastWallMs: number;
    /** The last run whose preview finished rendering. */
    renderedRun: number;
    /** Display formatting of the last run, in ms. */
    formatMs?: number;
    /** performance.now() when the last preview finished rendering. */
    renderedAt?: number;
    /** Putting the last run into the frame, including style and layout, in ms. */
    frameMs?: number;
    /** performance.now() when a preset or regex file was opened. */
    listStartAt?: number;
    /** From opening the file to the pipeline list's first render with its scripts, in ms. */
    listRenderMs?: number;
    /** From `Add all` or `Add` in Choose to the library showing the new entries, in ms. */
    libraryAddMs?: number;
    /** From each knob change to the preview showing it, in ms. */
    knobMs?: number[];
    /** Each step the step view showed: the diff's time in the worker, the time until it arrived, and whether it gave the note. */
    stepMs?: { step: number; diffMs: number; roundTripMs: number; note: boolean }[];
    /** The loaded chat file's text, which message edits never change. */
    chatFileText?: string;
}

declare global {
    interface Window {
        __pipette?: PipetteTimings;
    }
}

/** Runs fn and records its time on window.__pipette. */
export function timed<T>(key: 'formatMs' | 'frameMs', fn: () => T): T {
    const t0 = performance.now();
    const value = fn();
    if (window.__pipette) window.__pipette[key] = performance.now() - t0;
    return value;
}
