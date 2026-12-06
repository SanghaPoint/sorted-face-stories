import type { PersonGroup, PhotoRecord } from "@/lib/photo-types";

export interface PlannedPhotoMove {
  sourcePath: string;
  destinationPath: string;
  originalName: string;
  familyName: string;
}

export function isValidFamilyFolderName(value: string): boolean {
  const name = value.trim();
  if (!name || name === "." || name === ".." || /[<>:"/\\|?*\u0000-\u001f]/.test(name)) return false;
  if (/[. ]$/.test(name)) return false;
  return !/^(con|prn|aux|nul|com[1-9]|lpt[1-9])(?:\..*)?$/i.test(name);
}

export function planFamilyMoves(photos: PhotoRecord[], groups: PersonGroup[]): PlannedPhotoMove[] {
  const groupsById = new Map(groups.map((group) => [group.id, group]));
  const moves: PlannedPhotoMove[] = [];

  for (const photo of photos) {
    if (photo.status !== "done" || photo.faces.length === 0) continue;

    const families = new Map<string, string>();
    let unresolvedFace = false;
    for (const face of photo.faces) {
      const group = face.groupId ? groupsById.get(face.groupId) : undefined;
      const familyName = group?.familyName?.trim();
      if (!group || group.unclear || !familyName || !isValidFamilyFolderName(familyName)) {
        unresolvedFace = true;
        break;
      }
      families.set(familyName.toLocaleLowerCase(), families.get(familyName.toLocaleLowerCase()) ?? familyName);
    }

    if (unresolvedFace || families.size !== 1) continue;
    const familyName = Array.from(families.values())[0];
    if (!familyName) continue;
    const destinationPath = `${familyName}/${photo.name}`;
    if (photo.path === destinationPath) continue;
    moves.push({
      sourcePath: photo.path,
      destinationPath,
      originalName: photo.name,
      familyName,
    });
  }

  return moves;
}