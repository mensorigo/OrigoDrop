import { transferConfig } from "@/config/transfer.config";

const DB_NAME = "origodrop_ephemeral_send_v1";
const STORE_NAME = "pending_files";
const DB_VERSION = 1;

interface PendingSendRecord {
  fileId: string;
  roomId: string;
  file: File;
  size: number;
  savedAt: number;
}

function openDb(): Promise<IDBDatabase | null> {
  if (typeof indexedDB === "undefined") {
    return Promise.resolve(null);
  }
  return new Promise((resolve) => {
    try {
      const req = indexedDB.open(DB_NAME, DB_VERSION);
      req.onupgradeneeded = () => {
        const db = req.result;
        if (!db.objectStoreNames.contains(STORE_NAME)) {
          db.createObjectStore(STORE_NAME, { keyPath: "fileId" });
        }
      };
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => resolve(null);
    } catch {
      resolve(null);
    }
  });
}

function readAllRecords(db: IDBDatabase): Promise<PendingSendRecord[]> {
  return new Promise((resolve) => {
    try {
      const tx = db.transaction(STORE_NAME, "readonly");
      const req = tx.objectStore(STORE_NAME).getAll();
      req.onsuccess = () => resolve((req.result as PendingSendRecord[]) ?? []);
      req.onerror = () => resolve([]);
    } catch {
      resolve([]);
    }
  });
}

export async function savePendingSendFile(
  roomId: string,
  fileId: string,
  file: File,
): Promise<boolean> {
  if (file.size <= 0 || file.size > transferConfig.reloadSendCacheMaxBytes) {
    return false;
  }
  const db = await openDb();
  if (!db) return false;
  try {
    const existing = await readAllRecords(db);
    let currentBytes = 0;
    for (const rec of existing) {
      if (rec.roomId === roomId && rec.fileId !== fileId) {
        currentBytes += rec.size;
      }
    }
    if (currentBytes + file.size > transferConfig.reloadSendCacheMaxBytes) {
      return false;
    }
    return await new Promise<boolean>((resolve) => {
      try {
        const tx = db.transaction(STORE_NAME, "readwrite");
        const store = tx.objectStore(STORE_NAME);
        store.put({
          fileId,
          roomId,
          file,
          size: file.size,
          savedAt: Date.now(),
        } satisfies PendingSendRecord);
        tx.oncomplete = () => resolve(true);
        tx.onerror = () => resolve(false);
        tx.onabort = () => resolve(false);
      } catch {
        resolve(false);
      }
    });
  } finally {
    db.close();
  }
}

export async function loadPendingSendFiles(roomId: string): Promise<Map<string, File>> {
  const result = new Map<string, File>();
  const db = await openDb();
  if (!db) return result;
  try {
    const records = await readAllRecords(db);
    const now = Date.now();
    const staleIds: string[] = [];
    for (const rec of records) {
      const expired = now - rec.savedAt > transferConfig.reloadSendCacheMaxAgeMs;
      if (rec.roomId !== roomId || expired || !(rec.file instanceof Blob)) {
        staleIds.push(rec.fileId);
        continue;
      }
      result.set(rec.fileId, rec.file);
    }
    if (staleIds.length > 0) {
      await new Promise<void>((resolve) => {
        try {
          const tx = db.transaction(STORE_NAME, "readwrite");
          const store = tx.objectStore(STORE_NAME);
          for (const id of staleIds) {
            store.delete(id);
          }
          tx.oncomplete = () => resolve();
          tx.onerror = () => resolve();
          tx.onabort = () => resolve();
        } catch {
          resolve();
        }
      });
    }
    return result;
  } finally {
    db.close();
  }
}

export async function deletePendingSendFile(fileId: string): Promise<void> {
  const db = await openDb();
  if (!db) return;
  try {
    await new Promise<void>((resolve) => {
      try {
        const tx = db.transaction(STORE_NAME, "readwrite");
        tx.objectStore(STORE_NAME).delete(fileId);
        tx.oncomplete = () => resolve();
        tx.onerror = () => resolve();
        tx.onabort = () => resolve();
      } catch {
        resolve();
      }
    });
  } finally {
    db.close();
  }
}

export async function clearAllPendingSendFiles(): Promise<void> {
  const db = await openDb();
  if (!db) return;
  try {
    await new Promise<void>((resolve) => {
      try {
        const tx = db.transaction(STORE_NAME, "readwrite");
        tx.objectStore(STORE_NAME).clear();
        tx.oncomplete = () => resolve();
        tx.onerror = () => resolve();
        tx.onabort = () => resolve();
      } catch {
        resolve();
      }
    });
  } finally {
    db.close();
  }
}
