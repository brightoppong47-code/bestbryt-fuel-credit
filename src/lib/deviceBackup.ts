// A single device copy per admin lets Android restore without opening a file picker.
export interface DeviceBackupInfo { name: string; date: string; records: number }
const databaseName = "bbv-device-backups";
async function openDatabase(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open(databaseName, 1);
    request.onupgradeneeded = () => {
      request.result.createObjectStore("metadata");
      request.result.createObjectStore("backups");
    };
    request.onerror = () => reject(request.error);
    request.onblocked = () => reject(new Error("Device backup storage is busy. Close other fuel app tabs and try again."));
    request.onsuccess = () => {
      request.result.onversionchange = () => request.result.close();
      resolve(request.result);
    };
  });
}
export async function saveDeviceBackup(ownerId: string, info: DeviceBackupInfo, json: string): Promise<void> {
  const db = await openDatabase();
  try {
    await new Promise<void>((resolve, reject) => {
      const transaction = db.transaction(["metadata", "backups"], "readwrite");
      transaction.objectStore("metadata").put(info, ownerId);
      transaction.objectStore("backups").put(json, ownerId);
      transaction.oncomplete = () => resolve();
      transaction.onerror = () => reject(transaction.error);
      transaction.onabort = () => reject(transaction.error ?? new Error("Device backup could not be saved."));
    });
  } finally { db.close(); }
}
async function readValue<T>(store: string, ownerId: string): Promise<T | undefined> {
  const db = await openDatabase();
  try {
    return await new Promise<T | undefined>((resolve, reject) => {
      const transaction = db.transaction(store, "readonly");
      const request = transaction.objectStore(store).get(ownerId);
      transaction.oncomplete = () => resolve(request.result as T | undefined);
      transaction.onerror = () => reject(transaction.error);
      transaction.onabort = () => reject(transaction.error ?? new Error("Device backup could not be read."));
    });
  } finally { db.close(); }
}
export const getDeviceBackupInfo = (ownerId: string) => readValue<DeviceBackupInfo>("metadata", ownerId);
export const getDeviceBackupJson = (ownerId: string) => readValue<string>("backups", ownerId);
