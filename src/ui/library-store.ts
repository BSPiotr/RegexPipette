// Keeps the script library in IndexedDB, in a database of its own, so clearing the session
// leaves the library alone.

import type { LibraryEntry } from '../core/index.ts';

const DB_NAME = 'regex-pipette-library';
const ENTRIES = 'entries';
const META = 'meta';
const STARTER_LOADED = 'starterLoaded';

/** How an entry is stored: with its place in the library's order. */
interface StoredEntry {
    id: string;
    order: number;
    entry: LibraryEntry;
}

function open(): Promise<IDBDatabase> {
    return new Promise((resolve, reject) => {
        const request = indexedDB.open(DB_NAME, 1);
        request.onupgradeneeded = () => {
            request.result.createObjectStore(ENTRIES, { keyPath: 'id' });
            request.result.createObjectStore(META);
        };
        request.onsuccess = () => resolve(request.result);
        request.onerror = () => reject(request.error);
    });
}

/** Runs `work` in one transaction and resolves with its value once the transaction commits. */
async function transact<T>(mode: IDBTransactionMode, work: (entries: IDBObjectStore, meta: IDBObjectStore) => Promise<T> | T): Promise<T> {
    const db = await open();
    try {
        const tx = db.transaction([ENTRIES, META], mode);
        const done = new Promise<void>((resolve, reject) => {
            tx.oncomplete = () => resolve();
            tx.onerror = () => reject(tx.error);
            tx.onabort = () => reject(tx.error);
        });
        const value = await work(tx.objectStore(ENTRIES), tx.objectStore(META));
        await done;
        return value;
    } finally {
        db.close();
    }
}

function request<T>(req: IDBRequest<T>): Promise<T> {
    return new Promise((resolve, reject) => {
        req.onsuccess = () => resolve(req.result);
        req.onerror = () => reject(req.error);
    });
}

async function allStored(store: IDBObjectStore): Promise<StoredEntry[]> {
    const all = (await request(store.getAll())) as StoredEntry[];
    return all.sort((a, b) => a.order - b.order);
}

/** Every entry, in library order. */
export function readLibrary(): Promise<LibraryEntry[]> {
    return transact('readonly', async (entries) => (await allStored(entries)).map((s) => s.entry));
}

async function append(store: IDBObjectStore, add: readonly LibraryEntry[]): Promise<void> {
    const stored = await allStored(store);
    let order = (stored.at(-1)?.order ?? -1) + 1;
    for (const entry of add) store.put({ id: entry.id, order: order++, entry } satisfies StoredEntry);
}

/** Adds entries at the end of the library. */
export function addEntries(add: readonly LibraryEntry[]): Promise<void> {
    return transact('readwrite', (entries) => append(entries, add));
}

/** Replaces an entry, keeping its place. */
export function updateEntry(entry: LibraryEntry): Promise<void> {
    return transact('readwrite', async (entries) => {
        const stored = (await request(entries.get(entry.id))) as StoredEntry | undefined;
        if (stored) entries.put({ ...stored, entry } satisfies StoredEntry);
    });
}

export function deleteEntry(id: string): Promise<void> {
    return transact('readwrite', (entries) => {
        entries.delete(id);
    });
}

/**
 * On first run, adds the starter library. Reading the flag and adding happen in one
 * transaction, so two calls at once add it once. Resolves with whether it added anything.
 */
export function loadStarterOnce(starter: readonly LibraryEntry[]): Promise<boolean> {
    return transact('readwrite', async (entries, meta) => {
        if (await request(meta.get(STARTER_LOADED))) return false;
        meta.put(true, STARTER_LOADED);
        await append(entries, starter);
        return true;
    });
}

/** Adds back the starter entries that aren't in the library. Resolves with how many. */
export function restoreStarter(starter: readonly LibraryEntry[]): Promise<number> {
    return transact('readwrite', async (entries) => {
        const present = new Set((await allStored(entries)).map((s) => s.entry.starterId).filter(Boolean));
        const missing = starter.filter((e) => !present.has(e.starterId));
        await append(entries, missing);
        return missing.length;
    });
}

/** Removes every entry and the first-run flag. For tests. */
export function clearLibrary(): Promise<void> {
    return transact('readwrite', (entries, meta) => {
        entries.clear();
        meta.clear();
    });
}
