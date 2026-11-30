// Macro environment for the ported SillyTavern macro engine.
// The variable getters port getLocalVariable and getGlobalVariable from
// SillyTavern public/scripts/variables.js:22 and :83
// at commit c96a1d0c6a8fccf458591829146f9df4acea4d9f (1.19.1, staging). AGPL-3.0.

export type VariableValue = string | number | boolean | null | object;

export interface VariableReader {
    get(name: string): string | number;
    has(name: string): boolean;
}

/** What one or more macro evaluations touched that the engine could not resolve. */
export interface MacroReport {
    /** Macro names that are not supported, kept in the text as written. */
    unknownMacros: Set<string>;
    /** Local variables read with `{{getvar}}` or `{{.name}}` that have no value. */
    unsetLocalVariables: Set<string>;
    /** Global variables read with `{{getglobalvar}}` or `{{$name}}` that have no value. */
    unsetGlobalVariables: Set<string>;
}

export function createMacroReport(): MacroReport {
    return { unknownMacros: new Set(), unsetLocalVariables: new Set(), unsetGlobalVariables: new Set() };
}

export interface MacroEnv {
    names: { user: string; char: string };
    variables: { local: VariableReader; global: VariableReader };
    /** Applied to the result of every resolved macro, e.g. regex escaping. */
    postProcess: (value: string) => string;
    /** Returns a number in [0, 1). Seeded by the pipeline. */
    random: () => number;
    report: MacroReport;
}

/**
 * Same value coercion as SillyTavern's getLocalVariable/getGlobalVariable:
 * numeric strings become numbers, missing values become ''.
 */
function coerceVariable(value: unknown): string | number {
    const v = value as { trim?: () => string } | null | undefined;
    if (v?.trim?.() === '' || isNaN(Number(value))) {
        return (value || '') as string;
    }
    return Number(value);
}

export function createVariableReader(
    values: Record<string, VariableValue | undefined>,
    onUnset: (name: string) => void,
): VariableReader {
    return {
        get(name) {
            if (!Object.hasOwn(values, name) || values[name] === undefined) onUnset(name);
            return coerceVariable(Object.hasOwn(values, name) ? values[name] : undefined);
        },
        has(name) {
            return Object.hasOwn(values, name) && values[name] !== undefined;
        },
    };
}
