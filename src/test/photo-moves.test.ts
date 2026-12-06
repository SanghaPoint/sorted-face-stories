import { describe, expect, it } from "vitest";

import { planFamilyMoves } from "@/lib/photo-move-planner";
import { applyMoveBatch, undoLastApply } from "@/lib/photo-moves";
import type { PhotoDirectoryHandle, PhotoFileHandle, PhotoRecord, PersonGroup } from "@/lib/photo-types";

describe("family move review", () => {
  const groups: PersonGroup[] = [
    { id: "person-a", name: "Alex", familyName: "Rivera", faceIds: ["face-a"], named: true },
    { id: "person-b", name: "Sam", familyName: "Rivera", faceIds: ["face-b"], named: true },
    { id: "person-c", name: "Jordan", familyName: "Chen", faceIds: ["face-c"], named: true },
    { id: "unclear", name: "Unclear", faceIds: ["face-u"], named: false, unclear: true },
  ];

  it("keeps multi-family photos out of the move plan", () => {
    const photo = makePhoto("IMG_4500.JPG", ["person-a", "person-c"]);

    expect(planFamilyMoves([photo], groups)).toEqual([]);
  });

  it("plans a same-family photo under its exact original filename", () => {
    const photo = makePhoto("Event/IMG_0007.JPG", ["person-a", "person-b"]);

    expect(planFamilyMoves([photo], groups)).toEqual([
      {
        sourcePath: "Event/IMG_0007.JPG",
        destinationPath: "Rivera/IMG_0007.JPG",
        originalName: "IMG_0007.JPG",
        familyName: "Rivera",
      },
    ]);
  });

  it("leaves photos with an unclear face out of the move plan", () => {
    expect(planFamilyMoves([makePhoto("IMG_0008.JPG", ["person-a", "unclear"])], groups)).toEqual([]);
  });
});

describe("move log and Undo last Apply", () => {
  it("moves a file into its family folder and restores it on undo", async () => {
    const root = new MemoryDirectory("Event");
    root.addFile("IMG_0099.JPG", "original photo data");
    const planned = planFamilyMoves([makePhoto("IMG_0099.JPG", ["person-a"])], [
      { id: "person-a", name: "Alex", familyName: "Rivera", faceIds: ["face-a"], named: true },
    ]);

    const applied = await applyMoveBatch(root, planned, []);
    const family = await root.getDirectoryHandle("Rivera");
    expect(await family.getFileHandle("IMG_0099.JPG")).toBeDefined();
    expect(applied.history[0]?.moves[0]?.originalName).toBe("IMG_0099.JPG");

    const undone = await undoLastApply(root, applied.history);
    expect(await root.getFileHandle("IMG_0099.JPG")).toBeDefined();
    expect(undone.history[0]?.undoneAt).toBeTruthy();
  });
});

function makePhoto(path: string, groupIds: string[]): PhotoRecord {
  const name = path.split("/").at(-1) ?? path;
  return {
    path,
    name,
    size: 12,
    lastModified: 1,
    faces: groupIds.map((groupId, index) => ({
      id: `${path}-face-${index}`,
      photoPath: path,
      photoName: name,
      thumbnailPath: `faces/${path}-${index}.jpg`,
      embedding: [1, 0],
      quality: 0.9,
      width: 80,
      height: 80,
      groupId,
    })),
    status: "done",
  };
}

class MemoryDirectory implements PhotoDirectoryHandle {
  readonly kind = "directory" as const;
  readonly children = new Map<string, MemoryDirectory | MemoryFile>();

  constructor(readonly name: string) {}

  addFile(name: string, contents: string): void {
    this.children.set(name, new MemoryFile(name, this, contents));
  }

  async *entries(): AsyncIterable<[string, PhotoDirectoryHandle | PhotoFileHandle]> {
    for (const [name, handle] of this.children) yield [name, handle];
  }

  async getDirectoryHandle(name: string, options?: { create?: boolean }): Promise<PhotoDirectoryHandle> {
    const existing = this.children.get(name);
    if (existing instanceof MemoryDirectory) return existing;
    if (existing) throw missingEntry();
    if (!options?.create) throw missingEntry();
    const directory = new MemoryDirectory(name);
    this.children.set(name, directory);
    return directory;
  }

  async getFileHandle(name: string, options?: { create?: boolean }): Promise<PhotoFileHandle> {
    const existing = this.children.get(name);
    if (existing instanceof MemoryFile) return existing;
    if (existing) throw missingEntry();
    if (!options?.create) throw missingEntry();
    const file = new MemoryFile(name, this, "");
    this.children.set(name, file);
    return file;
  }

  async removeEntry(name: string): Promise<void> {
    if (!this.children.delete(name)) throw missingEntry();
  }
}

class MemoryFile implements PhotoFileHandle {
  readonly kind = "file" as const;
  contents: string;

  constructor(private currentName: string, private parent: MemoryDirectory, contents: string) {
    this.contents = contents;
  }

  get name(): string {
    return this.currentName;
  }

  async getFile(): Promise<File> {
    return new File([this.contents], this.currentName);
  }

  async createWritable(): Promise<{ write(data: Blob | ArrayBuffer | string): Promise<void>; close(): Promise<void> }> {
    return {
      write: async (data) => {
        this.contents = typeof data === "string" ? data : await new Response(data).text();
      },
      close: async () => {},
    };
  }

  async move(destination: PhotoDirectoryHandle, name = this.currentName): Promise<void> {
    const target = destination as unknown as MemoryDirectory;
    if (target.children.has(name)) throw new Error("Destination already exists");
    this.parent.children.delete(this.currentName);
    this.currentName = name;
    this.parent = target;
    target.children.set(name, this);
  }
}

function missingEntry(): DOMException {
  return new DOMException("Entry not found", "NotFoundError");
}