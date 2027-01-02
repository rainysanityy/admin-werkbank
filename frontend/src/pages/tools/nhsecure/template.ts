/** Excel-Vorlage im Browser merken (IndexedDB). Sie verlässt den Rechner nicht. */
export interface StoredTemplate { name: string; bytes: Uint8Array }
const DB = 'wb-nhsecure', STORE = 'vorlage', KEY = 'aktuell';

function run<T>(mode: IDBTransactionMode, op: (s: IDBObjectStore) => IDBRequest<T>): Promise<T> {
  return new Promise((resolve, reject) => {
    const open = indexedDB.open(DB, 1);
    open.onupgradeneeded = () => { open.result.createObjectStore(STORE); };
    open.onerror = () => reject(open.error ?? new Error('Speicher nicht verfügbar'));
    open.onsuccess = () => {
      const db = open.result, tx = db.transaction(STORE, mode), req = op(tx.objectStore(STORE));
      tx.oncomplete = () => { db.close(); resolve(req.result); };
      tx.onabort = tx.onerror = () => { db.close(); reject(tx.error ?? new Error('Speicher voll')); };
    };
  });
}

export const loadTemplate = (): Promise<StoredTemplate | null> =>
  run<StoredTemplate | undefined>('readonly', (s) => s.get(KEY) as IDBRequest<StoredTemplate | undefined>).then((t) => t ?? null, () => null);
/** false = der Browser kann sie nicht behalten (privates Fenster) */
export const saveTemplate = (t: StoredTemplate): Promise<boolean> => run('readwrite', (s) => s.put(t, KEY)).then(() => true, () => false);
export const forgetTemplate = (): Promise<void> => run('readwrite', (s) => s.delete(KEY)).then(() => undefined, () => undefined);
