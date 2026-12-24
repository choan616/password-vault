// 암호화된 보관함 파일(KDBX 바이트)을 IndexedDB에 저장하고 읽는 모듈
const DB_NAME = 'password-vault';
const STORE = 'files';
const KEY = 'main';

export interface StoredVault {
  bytes: ArrayBuffer;
  savedAt: number;
  exportedAt: number | null;
}

function openDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, 1);
    req.onupgradeneeded = () => req.result.createObjectStore(STORE);
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

async function tx<T>(mode: IDBTransactionMode, run: (store: IDBObjectStore) => IDBRequest<T>): Promise<T> {
  const db = await openDb();
  try {
    return await new Promise<T>((resolve, reject) => {
      const req = run(db.transaction(STORE, mode).objectStore(STORE));
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(req.error);
    });
  } finally {
    db.close();
  }
}

export async function loadStored(): Promise<StoredVault | undefined> {
  return tx('readonly', (s) => s.get(KEY) as IDBRequest<StoredVault | undefined>);
}

export async function saveStored(bytes: ArrayBuffer, exportedAt: number | null): Promise<void> {
  const value: StoredVault = { bytes, savedAt: Date.now(), exportedAt };
  await tx('readwrite', (s) => s.put(value, KEY));
}

export async function markExported(): Promise<void> {
  const current = await loadStored();
  if (!current) return;
  const value: StoredVault = { ...current, exportedAt: Date.now() };
  await tx('readwrite', (s) => s.put(value, KEY));
}

export async function clearStored(): Promise<void> {
  await tx('readwrite', (s) => s.delete(KEY));
}

// 저장소가 지워지지 않게 브라우저에 요청한다. 거절돼도 앱은 동작한다.
export async function requestPersist(): Promise<boolean> {
  try {
    return (await navigator.storage?.persist?.()) ?? false;
  } catch {
    return false;
  }
}
