// The library as app state: loaded from IndexedDB, with the starter library on first run.
// Every change goes to the database first, then the state reloads from it.

import { useCallback, useEffect, useState } from 'react';
import { parseLibraryPack, planAdd, type AddPlan, type LibraryEntry } from '../core/index.ts';
import starterPack from '../../library/starter.json';
import { addMessage, entriesFromFile, freshIds } from './library.ts';
import { addEntries, deleteEntry, loadStarterOnce, readLibrary, restoreStarter, updateEntry } from './library-store.ts';

export const STARTER: LibraryEntry[] = parseLibraryPack(starterPack);

export interface LibraryState {
    library: LibraryEntry[];
    ready: boolean;
    /** Adds entries, skipping scripts already in the library. Resolves with what happened. */
    add: (entries: LibraryEntry[]) => Promise<AddPlan & { message: string }>;
    save: (entry: LibraryEntry) => Promise<void>;
    remove: (id: string) => Promise<void>;
    restore: () => Promise<string>;
    importFile: (file: File) => Promise<string>;
}

export function useLibrary(onError: (message: string) => void): LibraryState {
    const [library, setLibrary] = useState<LibraryEntry[]>([]);
    const [ready, setReady] = useState(false);

    const reload = useCallback(async () => setLibrary(await readLibrary()), []);

    useEffect(() => {
        void (async () => {
            try {
                await loadStarterOnce(STARTER);
                await reload();
            } catch (e) {
                onError(`The library couldn't be read: ${e instanceof Error ? e.message : String(e)}`);
            }
            setReady(true);
        })();
        // Once, on start.
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, []);

    const add = useCallback(
        async (entries: LibraryEntry[]) => {
            const current = await readLibrary();
            const plan = planAdd(current, freshIds(entries, current));
            await addEntries(plan.added);
            await reload();
            return { ...plan, message: addMessage(plan.addedScripts, plan.added.length, plan.skippedScripts) };
        },
        [reload],
    );

    const save = useCallback(
        async (entry: LibraryEntry) => {
            await updateEntry(entry);
            await reload();
        },
        [reload],
    );

    const remove = useCallback(
        async (id: string) => {
            await deleteEntry(id);
            await reload();
        },
        [reload],
    );

    const restore = useCallback(async () => {
        const count = await restoreStarter(STARTER);
        await reload();
        if (count === 0) return 'Every starter entry is already in your library.';
        return `Restored ${count} starter ${count === 1 ? 'entry' : 'entries'}.`;
    }, [reload]);

    const importFile = useCallback(
        async (file: File) => {
            const entries = entriesFromFile(file.name, await file.text());
            return (await add(entries)).message;
        },
        [add],
    );

    return { library, ready, add, save, remove, restore, importFile };
}
