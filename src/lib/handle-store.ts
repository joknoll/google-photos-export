/** Persists the chosen backup folder's FileSystemDirectoryHandle in IndexedDB. */

const DB = "gphotos-backup";
const STORE = "handles";
const KEY = "root";

function open(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(DB, 1);
    req.onupgradeneeded = () => req.result.createObjectStore(STORE);
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

async function tx<T>(
  mode: IDBTransactionMode,
  fn: (s: IDBObjectStore) => IDBRequest<T>,
): Promise<T> {
  const db = await open();
  try {
    return await new Promise<T>((resolve, reject) => {
      const req = fn(db.transaction(STORE, mode).objectStore(STORE));
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(req.error);
    });
  } finally {
    db.close();
  }
}

export function loadRootHandle(): Promise<FileSystemDirectoryHandle | undefined> {
  return tx("readonly", (s) => s.get(KEY) as IDBRequest<FileSystemDirectoryHandle | undefined>);
}

export async function saveRootHandle(handle: FileSystemDirectoryHandle): Promise<void> {
  await tx("readwrite", (s) => s.put(handle, KEY));
}

export async function hasPermission(handle: FileSystemDirectoryHandle, request = false) {
  const opts = { mode: "readwrite" } as const;
  if ((await handle.queryPermission(opts)) === "granted") return true;
  return request && (await handle.requestPermission(opts)) === "granted";
}
