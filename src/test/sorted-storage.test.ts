import "fake-indexeddb/auto";

import { beforeEach, describe, expect, it } from "vitest";

import { isSameEventRoot, loadCatalog, saveCatalog } from "@/lib/sorted-storage";
import type { EventCatalog, PhotoDirectoryHandle, PhotoFileHandle } from "@/lib/photo-types";

describe("event-folder cache isolation", () => {
  beforeEach(async () => {
    await new Promise<void>((resolve, reject) => {
      const request = indexedDB.deleteDatabase("sorted-event-cache");
      request.onsuccess = () => resolve();
      request.onerror = () => reject(request.error);
      request.onblocked = () => reject(new Error("The local cache could not be reset."));
    });
  });

  it("does not reuse a browser-only catalog for a newly selected folder", async () => {
    const oldCatalog: EventCatalog = {
      version: 1,
      eventName: "Old event",
      rootName: "Old event",
      folderCount: 1,
      totalPhotos: 0,
      photosDone: 0,
      facesFound: 0,
      createdAt: new Date(0).toISOString(),
      updatedAt: new Date(0).toISOString(),
      scanComplete: true,
      photos: [],
      groups: [],
    };
    await saveCatalog(oldCatalog);

    const newRoot = inaccessibleRoot("New event");
    await expect(loadCatalog(newRoot)).resolves.toBeUndefined();
  });

  it("compares directory identity instead of relying on the folder name", async () => {
    const first = identifiedRoot("same-name", "one");
    const second = identifiedRoot("same-name", "two");
    const sameFolder = identifiedRoot("same-name", "one");

    await expect(isSameEventRoot(first, second)).resolves.toBe(false);
    await expect(isSameEventRoot(first, sameFolder)).resolves.toBe(true);
  });
});

function identifiedRoot(name: string, identity: string): PhotoDirectoryHandle {
  return {
    ...inaccessibleRoot(name),
    isSameEntry: async (other) => (other as PhotoDirectoryHandle & { identity?: string }).identity === identity,
    identity,
  } as PhotoDirectoryHandle;
}

function inaccessibleRoot(name: string): PhotoDirectoryHandle {
  return {
    kind: "directory",
    name,
    async *entries(): AsyncIterable<[string, PhotoDirectoryHandle | PhotoFileHandle]> {},
    async getDirectoryHandle(): Promise<PhotoDirectoryHandle> {
      throw new DOMException("Missing", "NotFoundError");
    },
    async getFileHandle(): Promise<PhotoFileHandle> {
      throw new DOMException("Missing", "NotFoundError");
    },
  };
}