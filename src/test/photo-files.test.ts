import { describe, expect, it } from "vitest";

import { isSupportedImage, listingFromInputFiles } from "@/lib/photo-files";
import { clusterFaces } from "@/lib/face-clustering";
import type { FaceRecord } from "@/lib/photo-types";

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