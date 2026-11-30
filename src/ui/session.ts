// Keeps the session in IndexedDB, so a page reload restores loaded files and settings.

const DB_NAME = 'regex-pipette';
const STORE = 'session';
const KEY = 'current';

function open(): Promise<IDBDatabase> {
    return new Promise((resolve, reject) => {
        const request = indexedDB.open(DB_NAME, 1);
        request.onupgradeneeded = () => request.result.createObjectStore(STORE);
        request.onsuccess = () => resolve(request.result);
        request.onerror = () => reject(request.error);
    });
}

function transact<T>(mode: IDBTransactionMode, action: (store: IDBObjectStore) => IDBRequest): Promise<T> {
    return open().then(
        (db) =>
            new Promise<T>((resolve, reject) => {
                const tx = db.transaction(STORE, mode);
                const request = action(tx.objectStore(STORE));
                tx.oncomplete = () => {
                    db.close();
                    resolve(request.result as T);
                };
                tx.onerror = () => {
                    db.close();
                    reject(tx.error);
                };
            }),
    );
}

export function loadSession<T>(): Promise<T | undefined> {
    return transact<T | undefined>('readonly', (store) => store.get(KEY)).catch(() => undefined);
}

export function saveSession<T>(value: T): Promise<void> {
    return transact<IDBValidKey>('readwrite', (store) => store.put(value, KEY)).then(() => undefined);
}

export function clearSession(): Promise<void> {
    return transact<undefined>('readwrite', (store) => store.delete(KEY)).then(() => undefined);
}
