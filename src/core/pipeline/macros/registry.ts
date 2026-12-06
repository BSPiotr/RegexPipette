// Ported in part from SillyTavern public/scripts/macros/engine/MacroRegistry.js,
// public/scripts/macros/engine/MacroFlags.js, and the macro definitions in
// public/scripts/macros/definitions/{core,env,variable}-macros.js
// at commit c96a1d0c6a8fccf458591829146f9df4acea4d9f (1.19.1, staging).
// SillyTavern is AGPL-3.0. Only the macros Regex Pipette supports are registered.
// Every other macro name is treated as unknown: it stays in place and is reported.

import type { CstNode } from 'chevrotain';
import type { MacroEnv } from './env.ts';

export interface MacroFlags {
    immediate: boolean;
    delayed: boolean;
    reevaluate: boolean;
    filter: boolean;
    closingBlock: boolean;
    preserveWhitespace: boolean;
    raw: string[];
}

export function createEmptyFlags(): MacroFlags {
    return {
        immediate: false,
        delayed: false,
        reevaluate: false,
        filter: false,
        closingBlock: false,
        preserveWhitespace: false,
        raw: [],
    };
}

export function parseFlags(symbols: string[]): MacroFlags {
    const flags = createEmptyFlags();
    for (const symbol of symbols) {
        switch (symbol) {
            case '!':
                flags.immediate = true;
                break;
            case '?':
                flags.delayed = true;
                break;
            case '~':
                flags.reevaluate = true;
                break;
            case '>':
                flags.filter = true;
                break;
            case '/':
                flags.closingBlock = true;
                break;
            case '#':
                flags.preserveWhitespace = true;
                break;
        }
        flags.raw.push(symbol);
    }
    return flags;
}

export interface MacroCall {
    name: string;
    args: string[];
    flags: MacroFlags;
    isScoped: boolean;
    rawInner: string;
    rawWithBraces: string;
    rawArgs: string[];
    range: { startOffset: number; endOffset: number };
    globalOffset: number;
    cstNode: CstNode;
    env: MacroEnv;
}

export interface MacroExecutionContext {
    name: string;
    args: string[];
    unnamedArgs: string[];
    list: string[] | null;
    isScoped: boolean;
    env: MacroEnv;
    normalize: (value: unknown) => string;
}

type ArgType = 'string' | 'integer' | 'number' | 'boolean';

interface UnnamedArgDef {
    name: string;
    optional?: boolean;
    type?: ArgType;
}

export interface MacroDefinition {
    name: string;
    aliasOf: string | null;
    minArgs: number;
    maxArgs: number;
    list: { min: number; max: number | null } | null;
    strictArgs: boolean;
    delayArgResolution: boolean;
    unnamedArgDefs: UnnamedArgDef[];
    handler: (ctx: MacroExecutionContext) => unknown;
}

export class MacroRuntimeError extends Error {
    override name = 'MacroRuntimeError';
}

/** MacroEngine.normalizeMacroResult, MacroEngine.js:332 */
export function normalizeMacroResult(value: unknown): string {
    if (value === null || value === undefined) return '';
    if (value instanceof Date) return value.toISOString();
    if (typeof value === 'object') {
        try {
            return JSON.stringify(value);
        } catch {
            return String(value);
        }
    }
    return String(value);
}

const macros = new Map<string, MacroDefinition>();

interface DefineOptions {
    unnamedArgs?: number | UnnamedArgDef[];
    list?: boolean | { min: number; max?: number };
    strictArgs?: boolean;
    aliases?: string[];
    handler: (ctx: MacroExecutionContext) => unknown;
}

function define(name: string, options: DefineOptions): void {
    let minArgs = 0;
    let maxArgs = 0;
    let unnamedArgDefs: UnnamedArgDef[] = [];
    if (Array.isArray(options.unnamedArgs)) {
        unnamedArgDefs = options.unnamedArgs.map((d) => ({ ...d, type: d.type ?? 'string' }));
        maxArgs = unnamedArgDefs.length;
        minArgs = unnamedArgDefs.findIndex((d) => d.optional);
        if (minArgs === -1) minArgs = maxArgs;
    } else if (typeof options.unnamedArgs === 'number') {
        minArgs = maxArgs = options.unnamedArgs;
    }
    let list: MacroDefinition['list'] = null;
    if (options.list === true) list = { min: 0, max: null };
    else if (options.list && typeof options.list === 'object') {
        list = { min: options.list.min, max: options.list.max ?? null };
    }
    const def: MacroDefinition = {
        name,
        aliasOf: null,
        minArgs,
        maxArgs,
        list,
        strictArgs: options.strictArgs ?? true,
        delayArgResolution: false,
        unnamedArgDefs,
        handler: options.handler,
    };
    macros.set(name.toLowerCase(), def);
    for (const alias of options.aliases ?? []) {
        macros.set(alias.toLowerCase(), { ...def, name: alias, aliasOf: name });
    }
}

export function hasMacro(name: string): boolean {
    if (typeof name !== 'string' || !name.trim()) return false;
    return macros.has(name.trim().toLowerCase());
}

export function getMacro(name: string): MacroDefinition | undefined {
    if (typeof name !== 'string' || !name.trim()) return undefined;
    return macros.get(name.trim().toLowerCase());
}

export function getPrimaryMacro(name: string): MacroDefinition | undefined {
    const def = getMacro(name);
    if (!def) return undefined;
    return def.aliasOf ? getMacro(def.aliasOf) : def;
}

/** isArgsValid, MacroRegistry.js:705 */
function isArgsValid(def: MacroDefinition, args: string[]): boolean {
    if (def.list === null) {
        return args.length >= def.minArgs && args.length <= def.maxArgs;
    }
    const minRequired = def.minArgs + def.list.min;
    if (args.length < minRequired) return false;
    const listCount = Math.max(0, args.length - def.maxArgs);
    if (def.list.max !== null && listCount > def.list.max) return false;
    return true;
}

function isTrueBoolean(arg: string): boolean {
    return ['on', 'true', '1'].includes(arg.trim().toLowerCase());
}

export function isFalseBoolean(arg: string | undefined | null): boolean {
    return ['off', 'false', '0'].includes(
        String(arg ?? '')
            .trim()
            .toLowerCase(),
    );
}

function isValueOfType(value: string, type: ArgType): boolean {
    const trimmed = value.trim();
    if (type === 'string') return true;
    if (type === 'integer') return /^-?\d+$/.test(trimmed);
    if (type === 'number') return Number.isFinite(Number(trimmed));
    if (type === 'boolean') return isTrueBoolean(trimmed) || isFalseBoolean(trimmed);
    return false;
}

/** executeMacro, MacroRegistry.js:396 */
export function executeMacro(call: MacroCall): string {
    const def = getMacro(call.name);
    if (!def) throw new Error(`Macro "${call.name}" is not registered`);
    const args = Array.isArray(call.args) ? call.args : [];
    if (!isArgsValid(def, args) && def.strictArgs) {
        throw new MacroRuntimeError(`Macro "${def.name}" called with ${args.length} unnamed arguments.`);
    }
    const unnamedArgs = args.slice(0, Math.min(args.length, def.maxArgs));
    const list = !def.list ? null : args.length > def.maxArgs ? args.slice(def.maxArgs) : [];
    const count = Math.min(def.unnamedArgDefs.length, unnamedArgs.length);
    for (let i = 0; i < count; i++) {
        const argDef = def.unnamedArgDefs[i]!;
        if (!isValueOfType(unnamedArgs[i]!, argDef.type ?? 'string') && def.strictArgs) {
            throw new MacroRuntimeError(`Macro "${call.name}" argument ${i + 1} has the wrong type.`);
        }
    }
    const result = def.handler({
        name: def.name,
        args,
        unnamedArgs,
        list,
        isScoped: call.isScoped,
        env: call.env,
        normalize: normalizeMacroResult,
    });
    return normalizeMacroResult(result);
}

/** Placeholder for escaped commas. SillyTavern uses '##' + U+FFFD + 'COMMA' + U+FFFD + '##'. */
const COMMA_PLACEHOLDER = `##${String.fromCharCode(0xfffd)}COMMA${String.fromCharCode(0xfffd)}##`;

/** readSingleArgsRandomList, core-macros.js:410 */
function readSingleArgsRandomList(listString: string): string[] {
    if (listString.includes('::')) {
        return listString.split('::').map((item) => item.trim());
    }
    return listString
        .replace(/\\,/g, COMMA_PLACEHOLDER)
        .split(',')
        .map((item) => item.trim().replaceAll(COMMA_PLACEHOLDER, ','));
}

// core-macros.js:32
define('space', {
    unnamedArgs: [{ name: 'count', optional: true, type: 'integer' }],
    handler: ({ unnamedArgs: [count] }) => ' '.repeat(Number(count ?? 1)),
});
// core-macros.js:50
define('newline', {
    unnamedArgs: [{ name: 'count', optional: true, type: 'integer' }],
    handler: ({ unnamedArgs: [count] }) => '\n'.repeat(Number(count ?? 1)),
});
// core-macros.js:68
define('noop', { handler: () => '' });
// core-macros.js:77. The non-scoped form returns itself; a post-processor removes it.
define('trim', {
    unnamedArgs: [{ name: 'content', optional: true }],
    handler: ({ unnamedArgs: [content], isScoped }) => (isScoped ? (content ?? '') : '{{trim}}'),
});
// core-macros.js:282
define('//', {
    aliases: ['comment'],
    unnamedArgs: [{ name: 'comment', type: 'string' }],
    handler: () => '',
});
// core-macros.js:340. SillyTavern rolls with fresh entropy; Regex Pipette uses a seeded generator.
define('random', {
    list: true,
    handler: ({ list, env }) => {
        let items = list ?? [];
        if (items.length === 1) items = readSingleArgsRandomList(items[0]!);
        if (items.length === 0) return '';
        const index = Math.floor(env.random() * items.length);
        return items[index];
    },
});
// env-macros.js:16 and :23
define('user', { handler: ({ env }) => env.names.user });
define('char', { handler: ({ env }) => env.names.char });
// env-macros.js:30-50, with the values MacroEnvBuilder.js:135-137 and getGroupValue (:188-195)
// give in a solo chat: the group is the character, and everyone but the character is the user.
// Regex Pipette has no group chats.
define('group', { aliases: ['charIfNotGroup'], handler: ({ env }) => env.names.char });
define('groupNotMuted', { handler: ({ env }) => env.names.char });
define('notChar', { handler: ({ env }) => env.names.user });
// variable-macros.js:11-417. The local and global sets are the same apart from the store
// and the names, so they are defined in one loop. Writes go to the run's own copy.
for (const [scope, infix] of [
    ['local', 'var'],
    ['global', 'globalvar'],
] as const) {
    const store = (env: MacroEnv) => env.variables[scope];
    const name = { name: 'name', type: 'string' } as const;
    const value = { name: 'value', type: 'string' } as const;
    const key = { name: 'key', type: 'string' } as const;
    define(`set${infix}`, {
        unnamedArgs: [name, value],
        handler: ({ unnamedArgs: [n, v], env }) => {
            store(env).set(n!, v);
            return '';
        },
    });
    define(`add${infix}`, {
        unnamedArgs: [name, value],
        handler: ({ unnamedArgs: [n, v], env }) => {
            store(env).add(n!, v);
            return '';
        },
    });
    define(`inc${infix}`, {
        unnamedArgs: [name],
        handler: ({ unnamedArgs: [n], env, normalize }) => normalize(store(env).inc(n!)),
    });
    define(`dec${infix}`, {
        unnamedArgs: [name],
        handler: ({ unnamedArgs: [n], env, normalize }) => normalize(store(env).dec(n!)),
    });
    define(`get${infix}`, {
        unnamedArgs: [name],
        handler: ({ unnamedArgs: [n], env, normalize }) => normalize(store(env).get(n ?? '')),
    });
    define(`has${infix}`, {
        aliases: [`${infix}exists`],
        unnamedArgs: [name],
        handler: ({ unnamedArgs: [n], env }) => (store(env).has(n!) ? 'true' : 'false'),
    });
    define(`delete${infix}`, {
        aliases: [`flush${infix}`],
        unnamedArgs: [name],
        handler: ({ unnamedArgs: [n], env }) => store(env).del(n!),
    });
    define(`set${infix}key`, {
        aliases: [`set${infix}index`],
        unnamedArgs: [name, key, value],
        handler: ({ unnamedArgs: [n, k, v], env }) => {
            store(env).set(n!, v, { index: k });
            return '';
        },
    });
    define(`get${infix}key`, {
        aliases: [`get${infix}index`],
        unnamedArgs: [name, key],
        handler: ({ unnamedArgs: [n, k], env, normalize }) => normalize(store(env).get(n!, { index: k })),
    });
}

export const SUPPORTED_MACROS = [...macros.keys()];
