import type { EventCatalog, FaceRecord, PhotoDirectoryHandle, PhotoRecord } from "@/lib/photo-types";

const DATABASE_NAME = "sorted-event-cache";
const DATABASE_VERSION = 1;
const CACHE_STORE = "cache";
const ROOT_KEY = "last-event-root";
const CATALOG_KEY = "catalog";
const PHOTO_KEY_PREFIX = "photo-record:";

function openDatabase(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open(DATABASE_NAME, DATABASE_VERSION);
    request.onupgradeneeded = () => {
      const database = request.result;
      if (!database.objectStoreNames.contains(CACHE_STORE)) {
        database.createObjectStore(CACHE_STORE);
      }
    };
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error ?? new Error("Could not open the local cache."));
  });
}

async function cacheValue<T>(key: string, value?: T): Promise<T | undefined> {
  const database = await openDatabase();
  try {
    return await new Promise<T | undefined>((resolve, reject) => {
      const transaction = database.transaction(CACHE_STORE, value === undefined ? "readonly" : "readwrite");
      const store = transaction.objectStore(CACHE_STORE);
      const request = value === undefined ? store.get(key) : store.put(value, key);
      request.onsuccess = () => resolve(value === undefined ? (request.result as T | undefined) : value);
      request.onerror = () => reject(request.error ?? new Error("Could not update the local cache."));
    });
  } finally {
    database.close();
  }
}

async function removeCachedValue(key: string): Promise<void> {
  const database = await openDatabase();
  try {
    await new Promise<void>((resolve, reject) => {
      const transaction = database.transaction(CACHE_STORE, "readwrite");
      const request = transaction.objectStore(CACHE_STORE).delete(key);
      request.onsuccess = () => resolve();
      request.onerror = () => reject(request.error ?? new Error("Could not update the local cache."));
    });
  } finally {
    database.close();
  }
}

export async function rememberEventRoot(root: PhotoDirectoryHandle): Promise<void> {
  const previous = await getRememberedEventRoot();
  if (!(await isSameEventRoot(root, previous))) await clearEventCache();
  await cacheValue(ROOT_KEY, root);
}

export async function getRememberedEventRoot(): Promise<PhotoDirectoryHandle | undefined> {
  return cacheValue<PhotoDirectoryHandle>(ROOT_KEY);
}

export async function isSameEventRoot(
  root: PhotoDirectoryHandle | undefined,
  remembered: PhotoDirectoryHandle | undefined,
): Promise<boolean> {
  if (!root || !remembered) return false;
  if (root === remembered) return true;
  try {
    return (await root.isSameEntry?.(remembered)) ?? false;
  } catch {
    return false;
  }
}

async function clearEventCache(): Promise<void> {
  const database = await openDatabase();
  try {
    await new Promise<void>((resolve, reject) => {
      const transaction = database.transaction(CACHE_STORE, "readwrite");
      transaction.objectStore(CACHE_STORE).clear();
      transaction.oncomplete = () => resolve();
      transaction.onerror = () => reject(transaction.error ?? new Error("Could not reset the local cache."));
      transaction.onabort = () => reject(transaction.error ?? new Error("Could not reset the local cache."));
    });
  } finally {
    database.close();
  }
}

async function sortedDirectory(root: PhotoDirectoryHandle): Promise<PhotoDirectoryHandle> {
  return root.getDirectoryHandle(".Sorted", { create: true });
}

export async function loadCatalog(root?: PhotoDirectoryHandle): Promise<EventCatalog | undefined> {
  const remembered = root ? await getRememberedEventRoot() : undefined;
  const cacheMatchesRoot = root ? await isSameEventRoot(root, remembered) : true;
  const cached = cacheMatchesRoot ? await cacheValue<EventCatalog>(CATALOG_KEY) : undefined;
  const cachedPhotos = cacheMatchesRoot
    ? await loadCachedPhotoRecords(root?.name ?? cached?.rootName)
    : [];
  if (!root) return mergePhotoRecords(cached, cachedPhotos);
  try {
    const folder = await sortedDirectory(root);
    const file = await folder.getFileHandle("catalog.json");
    const data = await file.getFile();
    const diskCatalog = JSON.parse(await data.text()) as EventCatalog;
    const diskPhotos = await loadDiskPhotoRecords(folder);
    return mergePhotoRecords(diskCatalog, [...cachedPhotos, ...diskPhotos]);
  } catch {
    return cacheMatchesRoot ? mergePhotoRecords(cached, cachedPhotos) : undefined;
  }
}

export async function saveCatalog(catalog: EventCatalog, root?: PhotoDirectoryHandle): Promise<void> {
  const updatedCatalog = { ...catalog, updatedAt: new Date().toISOString() };
  await cacheValue(CATALOG_KEY, updatedCatalog);
  if (!root) return;
  const folder = await sortedDirectory(root);
  const file = await folder.getFileHandle("catalog.json", { create: true });
  const writable = await file.createWritable();
  await writable.write(JSON.stringify(updatedCatalog));
  await writable.close();
}

export async function savePhotoRecord(
  record: PhotoRecord,
  root?: PhotoDirectoryHandle,
  eventName?: string,
): Promise<void> {
  const eventKey = eventName ?? root?.name ?? "browser-cache";
  await cacheValue(`${PHOTO_KEY_PREFIX}${eventKey}:${record.path}`, record);
  if (!root) return;
  const folder = await sortedDirectory(root);
  const records = await folder.getDirectoryHandle("photos", { create: true });
  const file = await records.getFileHandle(`${pathKey(record.path)}.json`, { create: true });
  const writable = await file.createWritable();
  await writable.write(JSON.stringify(record));
  await writable.close();
}

export async function removePhotoRecord(
  path: string,
  root?: PhotoDirectoryHandle,
  eventName?: string,
): Promise<void> {
  const eventKey = eventName ?? root?.name ?? "browser-cache";
  await removeCachedValue(`${PHOTO_KEY_PREFIX}${eventKey}:${path}`);
  if (!root) return;
  try {
    const folder = await sortedDirectory(root);
    const records = await folder.getDirectoryHandle("photos");
    const filename = `${pathKey(path)}.json`;
    if (records.removeEntry) await records.removeEntry(filename);
  } catch (error) {
    if (!isMissingEntry(error)) throw error;
  }
}

export async function saveFaceThumbnail(
  face: FaceRecord,
  blob: Blob,
  root?: PhotoDirectoryHandle,
): Promise<void> {
  await cacheValue(`thumbnail:${face.id}`, blob);
  if (!root) return;
  const folder = await sortedDirectory(root);
  const thumbnails = await folder.getDirectoryHandle("faces", { create: true });
  const file = await thumbnails.getFileHandle(`${face.id}.jpg`, { create: true });
  const writable = await file.createWritable();
  await writable.write(blob);
  await writable.close();
}

export async function getFaceThumbnail(
  face: FaceRecord,
  root?: PhotoDirectoryHandle,
): Promise<Blob | undefined> {
  try {
    if (root) {
      const folder = await sortedDirectory(root);
      const thumbnails = await folder.getDirectoryHandle("faces");
      const file = await thumbnails.getFileHandle(`${face.id}.jpg`);
      return await file.getFile();
    }
  } catch {
    // Continue to the browser cache when the event-folder thumbnail is unavailable.
  }
  return cacheValue<Blob>(`thumbnail:${face.id}`);
}

function pathKey(path: string): string {
  let hash = 2166136261;
  for (let index = 0; index < path.length; index += 1) {
    hash = Math.imul(hash ^ path.charCodeAt(index), 16777619);
  }
  return (hash >>> 0).toString(16).padStart(8, "0");
}

function isMissingEntry(error: unknown): boolean {
  return typeof error === "object" && error !== null && "name" in error && error.name === "NotFoundError";
}

async function loadCachedPhotoRecords(eventName?: string): Promise<PhotoRecord[]> {
  const database = await openDatabase();
  try {
    return await new Promise<PhotoRecord[]>((resolve, reject) => {
      const transaction = database.transaction(CACHE_STORE, "readonly");
      const store = transaction.objectStore(CACHE_STORE);
      const keyRequest = store.getAllKeys();
      const valueRequest = store.getAll();
      transaction.oncomplete = () => {
        const keys = keyRequest.result;
        const values = valueRequest.result as unknown[];
        const records: PhotoRecord[] = [];
        for (let index = 0; index < keys.length; index += 1) {
          const key = keys[index];
          const value = values[index];
          if (
            typeof key === "string" &&
            key.startsWith(`${PHOTO_KEY_PREFIX}${eventName ?? "browser-cache"}:`) &&
            isPhotoRecord(value)
          ) {
            records.push(value);
          }
        }
        resolve(records);
      };
      transaction.onerror = () => reject(transaction.error ?? new Error("Could not read the local photo cache."));
    });
  } finally {
    database.close();
  }
}

async function loadDiskPhotoRecords(folder: PhotoDirectoryHandle): Promise<PhotoRecord[]> {
  const records: PhotoRecord[] = [];
  try {
    const directory = await folder.getDirectoryHandle("photos");
    for await (const [, handle] of directory.entries()) {
      if (handle.kind !== "file" || !handle.name.endsWith(".json")) continue;
      try {
        const file = await handle.getFile();
        const record = JSON.parse(await file.text()) as unknown;
        if (isPhotoRecord(record)) records.push(record);
      } catch {
        // One damaged checkpoint should not prevent the rest of the event reopening.
      }
    }
  } catch {
    return records;
  }
  return records;
}

function mergePhotoRecords(
  catalog: EventCatalog | undefined,
  records: PhotoRecord[],
): EventCatalog | undefined {
  if (!catalog) return undefined;
  const byPath = new Map(catalog.photos.map((record) => [record.path, record]));
  for (const record of records) byPath.set(record.path, record);
  const photos = Array.from(byPath.values());
  return {
    ...catalog,
    photos,
    photosDone: photos.length,
    facesFound: photos.reduce((total, photo) => total + photo.faces.length, 0),
    scanComplete: photos.length >= catalog.totalPhotos,
  };
}

function isPhotoRecord(value: unknown): value is PhotoRecord {
  if (!value || typeof value !== "object") return false;
  const record = value as Partial<PhotoRecord>;
  return typeof record.path === "string" && typeof record.name === "string" && Array.isArray(record.faces);
}