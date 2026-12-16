import { describe, expect, it } from "vitest";

import { collectPhotoFiles, isSupportedImage, listingFromInputFiles } from "@/lib/photo-files";
import { clusterFaces } from "@/lib/face-clustering";
import type { FaceRecord, PhotoDirectoryHandle, PhotoFileHandle } from "@/lib/photo-types";

describe("photo file discovery", () => {
  it("includes the common photo formats requested for Sorted", () => {
    for (const filename of ["frame.jpg", "frame.webp", "frame.png", "frame.tif", "frame.gif", "frame.svg"]) {
      expect(isSupportedImage(filename)).toBe(true);
    }
  });

  it("ignores non-image files while keeping original file names", () => {
    const files = [
      Object.assign(new File(["image"], "IMG_001.JPG"), { webkitRelativePath: "Event/IMG_001.JPG" }),
      Object.assign(new File(["notes"], "notes.txt"), { webkitRelativePath: "Event/notes.txt" }),
    ];
    const listing = listingFromInputFiles("Event", files);

    expect(listing.files).toHaveLength(1);
    expect(listing.files[0]?.name).toBe("IMG_001.JPG");
  });

  it("keeps scanning readable folders when one subfolder cannot be listed", async () => {
    const root = new TestDirectory("Event");
    const inaccessible = new TestDirectory("Private");
    inaccessible.failListing = true;
    root.children.set("Private", inaccessible);
    root.children.set("photo.jpg", new TestFile("photo.jpg"));

    const progress: number[] = [];
    const listing = await collectPhotoFiles(root, (state) => progress.push(state.filesFound));

    expect(listing.files.map((file) => file.name)).toEqual(["photo.jpg"]);
    expect(listing.unreadableFolders).toEqual(["Private"]);
    expect(progress.at(0)).toBe(0);
    expect(progress.at(-1)).toBe(1);
  });
});

describe("cautious face grouping", () => {
  it("groups matching fingerprints and separates a different fingerprint", () => {
    const faces: FaceRecord[] = [
      makeFace("same-a", [1, 0], 0.9),
      makeFace("same-b", [1, 0], 0.9),
      makeFace("different", [0, 1], 0.9),
    ];

    const result = clusterFaces(faces);

    expect(result.groups.filter((group) => !group.unclear)).toHaveLength(2);
    expect(result.groups.find((group) => group.faceIds.includes("same-a"))?.faceIds).toContain("same-b");
  });

  it("keeps low-quality faces in the separate Unclear group", () => {
    const result = clusterFaces([makeFace("tiny-face", [1, 0], 0.1)]);

    expect(result.groups).toHaveLength(1);
    expect(result.groups[0]?.name).toBe("Unclear");
  });
});

function makeFace(id: string, embedding: number[], quality: number): FaceRecord {
  return {
    id,
    photoPath: `${id}.jpg`,
    photoName: `${id}.jpg`,
    thumbnailPath: `faces/${id}.jpg`,
    embedding,
    quality,
    width: 80,
    height: 80,
  };
}

class TestDirectory implements PhotoDirectoryHandle {
  readonly kind = "directory" as const;
  readonly children = new Map<string, TestDirectory | TestFile>();
  failListing = false;

  constructor(readonly name: string) {}

  async *entries(): AsyncIterable<[string, PhotoDirectoryHandle | PhotoFileHandle]> {
    if (this.failListing) throw new DOMException("Folder access denied", "NotAllowedError");
    for (const [name, handle] of this.children) yield [name, handle];
  }

  async getDirectoryHandle(name: string): Promise<PhotoDirectoryHandle> {
    const directory = this.children.get(name);
    if (!directory || directory.kind !== "directory") throw new DOMException("Missing", "NotFoundError");
    return directory;
  }

  async getFileHandle(name: string): Promise<PhotoFileHandle> {
    const file = this.children.get(name);
    if (!file || file.kind !== "file") throw new DOMException("Missing", "NotFoundError");
    return file;
  }
}

class TestFile implements PhotoFileHandle {
  readonly kind = "file" as const;

  constructor(readonly name: string) {}

  async getFile(): Promise<File> {
    return new File(["photo"], this.name);
  }

  async createWritable(): Promise<{ write(data: Blob | ArrayBuffer | string): Promise<void>; close(): Promise<void> }> {
    return { write: async () => {}, close: async () => {} };
  }
}