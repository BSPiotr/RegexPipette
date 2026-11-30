// Macro environment for the ported SillyTavern macro engine.
// The variable store ports getLocalVariable, setLocalVariable, addLocalVariable,
// incrementLocalVariable, decrementLocalVariable, existsLocalVariable, deleteLocalVariable,
// and their global versions, from SillyTavern public/scripts/variables.js:22-260, :422-433,
// and :592-617 at commit c96a1d0c6a8fccf458591829146f9df4acea4d9f (1.19.1, staging). AGPL-3.0.
// SillyTavern writes to chat_metadata and extension_settings and saves them. Here each run
// gets its own copy, so writes last for that run only.

export type VariableValue = string | number | boolean | null | object;

export interface VariableArgs {
    /** Index or key into a JSON array or object stored in the variable. */
    index?: string | number;
}

/** The interface SillyTavern exposes as `getContext().variables.local` (st-context.js:283). */
/** One change to a variable: its value before and after. `undefined` is not set. */
export interface VariableWrite {
    scope: 'local' | 'global';
    name: string;
    old: VariableValue | undefined;
    value: VariableValue | undefined;
}

export interface VariableStore {
    get(name: string, args?: VariableArgs): string | number;
    has(name: string): boolean;
    set(name: string, value: unknown, args?: VariableArgs): unknown;
    add(name: string, value: unknown): unknown;
    inc(name: string): unknown;
    dec(name: string): unknown;
    del(name: string): string;
    /** The current values. Read only; use the methods to change them. */
    readonly values: Readonly<Record<string, VariableValue | undefined>>;
    /** Goes up by one on every write. */
    readonly version: number;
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
    variables: { local: VariableStore; global: VariableStore };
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

/** utils.js:225 convertValueType, for the `as` argument SillyTavern never passes from macros. */
function convertValueType(value: unknown): unknown {
    return value;
}

/**
 * Creates a store over a copy of `initial`. `onUnset` is called when a read finds no value.
 * Reads done inside add, inc, and dec don't count as reads.
 */
export function createVariableStore(
    initial: Record<string, VariableValue | undefined>,
    onUnset: (name: string) => void,
    onWrite?: (name: string, old: VariableValue | undefined, value: VariableValue | undefined) => void,
): VariableStore {
    const values: Record<string, VariableValue | undefined> = { ...initial };
    let version = 0;
    const exists = (name: string) => Object.hasOwn(values, name) && values[name] !== undefined;

    // getLocalVariable, variables.js:22
    function read(name: string, args: VariableArgs = {}): string | number {
        let variable: unknown = Object.hasOwn(values, name) ? values[name] : undefined;
        if (args.index !== undefined) {
            try {
                variable = JSON.parse(variable as string);
                const numIndex = Number(args.index);
                const container = variable as Record<string, unknown> & unknown[];
                variable = Number.isNaN(numIndex) ? container[args.index as string] : container[numIndex];
                if (typeof variable == 'object') variable = JSON.stringify(variable);
            } catch {
                // SillyTavern ignores a value that isn't JSON.
            }
        }
        return coerceVariable(variable);
    }

    // setLocalVariable, variables.js:57
    function set(name: string, value: unknown, args: VariableArgs = {}): unknown {
        if (!name) throw new Error('Variable name cannot be empty or undefined.');
        const old = Object.hasOwn(values, name) ? values[name] : undefined;
        if (args.index !== undefined) {
            try {
                let variable = JSON.parse((values[name] as string | undefined) ?? 'null') as
                    | Record<string, unknown>
                    | unknown[]
                    | null;
                const numIndex = Number(args.index);
                if (Number.isNaN(numIndex)) {
                    if (variable === null) variable = {};
                    (variable as Record<string, unknown>)[args.index as string] = convertValueType(value);
                } else {
                    if (variable === null) variable = [];
                    (variable as unknown[])[numIndex] = convertValueType(value);
                }
                values[name] = JSON.stringify(variable);
            } catch {
                // SillyTavern ignores a value that isn't JSON.
            }
        } else {
            values[name] = value as VariableValue;
        }
        version++;
        onWrite?.(name, old, values[name]);
        return value;
    }

    // addLocalVariable, variables.js:149
    function add(name: string, value: unknown): unknown {
        const currentValue = read(name) || 0;
        try {
            const parsedValue = JSON.parse(currentValue as string) as unknown;
            if (Array.isArray(parsedValue)) {
                parsedValue.push(value);
                set(name, JSON.stringify(parsedValue));
                return parsedValue;
            }
        } catch {
            // Not an array.
        }
        const increment = Number(value);
        if (isNaN(increment) || isNaN(Number(currentValue))) {
            const stringValue = String(currentValue || '') + String(value);
            set(name, stringValue);
            return stringValue;
        }
        const newValue = Number(currentValue) + increment;
        if (isNaN(newValue)) return '';
        set(name, newValue);
        return newValue;
    }

    return {
        get(name, args) {
            if (!exists(name)) onUnset(name);
            return read(name, args);
        },
        has: exists,
        set,
        add,
        inc: (name) => add(name, 1),
        dec: (name) => add(name, -1),
        // deleteLocalVariable, variables.js:592
        del(name) {
            if (!exists(name)) return '';
            const old = values[name];
            delete values[name];
            version++;
            onWrite?.(name, old, undefined);
            return '';
        },
        get values() {
            return values;
        },
        get version() {
            return version;
        },
    };
}

