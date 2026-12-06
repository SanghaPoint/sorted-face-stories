import type { PhotoDirectoryHandle } from "@/lib/photo-types";
import type { PlannedPhotoMove } from "@/lib/photo-move-planner";

export interface FileMoveRecord {
  sourcePath: string;
  destinationPath: string;
  originalName: string;
  familyName: string;
}

export interface MoveBatch {
  id: string;
  appliedAt: string;
  moves: FileMoveRecord[];
  undoneAt?: string;
  undonePaths?: string[];
}

export async function readMoveHistory(root: PhotoDirectoryHandle): Promise<MoveBatch[]> {
  let sorted: PhotoDirectoryHandle;
  try {
    sorted = await root.getDirectoryHandle(".Sorted");
  } catch (error) {
    if (isMissingEntry(error)) return [];
    throw error;
  }

  try {
    const handle = await sorted.getFileHandle("move-log.json");
    const value = JSON.parse(await (await handle.getFile()).text()) as unknown;
    if (!Array.isArray(value)) throw new Error("The move log could not be read.");
    return value.filter(isMoveBatch);
  } catch (error) {
    if (isMissingEntry(error)) return [];
    throw error;
  }
}

export async function applyMoveBatch(
  root: PhotoDirectoryHandle,
  plannedMoves: PlannedPhotoMove[],
  history: MoveBatch[],
): Promise<{ history: MoveBatch[]; batch: MoveBatch }> {
  const batch: MoveBatch = {
    id: crypto.randomUUID(),
    appliedAt: new Date().toISOString(),
    moves: [],
  };
  const targets = new Set<string>();

  for (const move of plannedMoves) {
    const targetKey = move.destinationPath.toLocaleLowerCase();
    if (targets.has(targetKey)) throw new Error(`More than one photo would be saved as ${move.originalName}.`);
    targets.add(targetKey);
    if (await fileExists(root, move.destinationPath)) {
      throw new Error(`A file named ${move.originalName} already exists in ${move.familyName}.`);
    }
  }

  try {
    for (const move of plannedMoves) {
      await moveFile(root, move.sourcePath, move.destinationPath);
      batch.moves.push(move);
    }
    const nextHistory = [...history, batch];
    await writeMoveHistory(root, nextHistory);
    return { history: nextHistory, batch };
  } catch (error) {
    const restoredPaths = await restoreMoves(root, batch.moves);
    if (batch.moves.length > 0) {
      const recoverableBatch: MoveBatch = {
        ...batch,
        ...(restoredPaths.length === batch.moves.length && { undoneAt: new Date().toISOString() }),
        ...(restoredPaths.length > 0 && { undonePaths: restoredPaths }),
      };
      try {
        await writeMoveHistory(root, [...history, recoverableBatch]);
      } catch {
        // The photos remain in their current locations if the event folder becomes unwritable.
      }
    }
    throw error;
  }
}

export async function undoLastApply(
  root: PhotoDirectoryHandle,
  history: MoveBatch[],
): Promise<{ history: MoveBatch[]; batch: MoveBatch }> {
  const batch = history[history.length - 1];
  if (!batch || batch.undoneAt) throw new Error("There is no recent Apply to undo.");

  const undonePaths = new Set(batch.undonePaths ?? []);
  const restored: FileMoveRecord[] = [];
  try {
    for (const move of [...batch.moves].reverse()) {
      if (undonePaths.has(move.sourcePath)) continue;
      await moveFile(root, move.destinationPath, move.sourcePath);
      restored.push(move);
    }
    const updatedBatch: MoveBatch = {
      ...batch,
      undoneAt: new Date().toISOString(),
      undonePaths: batch.moves.map((move) => move.sourcePath),
    };
    const nextHistory = history.map((entry) => (entry.id === batch.id ? updatedBatch : entry));
    await writeMoveHistory(root, nextHistory);
    return { history: nextHistory, batch: updatedBatch };
  } catch (error) {
    const stillRestored = new Set(batch.undonePaths ?? []);
    for (const move of restored) {
      try {
        await moveFile(root, move.sourcePath, move.destinationPath);
      } catch {
        stillRestored.add(move.sourcePath);
      }
    }
    const partialBatch: MoveBatch = {
      ...batch,
      ...(stillRestored.size > 0 && { undonePaths: Array.from(stillRestored) }),
    };
    const nextHistory = history.map((entry) => (entry.id === batch.id ? partialBatch : entry));
    try {
      await writeMoveHistory(root, nextHistory);
    } catch {
      // Keep the original error visible; a later retry can still inspect the event folder.
    }
    throw error;
  }
}

async function writeMoveHistory(root: PhotoDirectoryHandle, history: MoveBatch[]): Promise<void> {
  const sorted = await root.getDirectoryHandle(".Sorted", { create: true });
  const handle = await sorted.getFileHandle("move-log.json", { create: true });
  const writable = await handle.createWritable();
  await writable.write(JSON.stringify(history));
  await writable.close();
}

async function moveFile(root: PhotoDirectoryHandle, sourcePath: string, destinationPath: string): Promise<void> {
  const source = splitPath(sourcePath);
  const destination = splitPath(destinationPath);
  const sourceDirectory = await resolveDirectory(root, source.folders);
  const destinationDirectory = await resolveDirectory(root, destination.folders, true);
  const sourceFile = await sourceDirectory.getFileHandle(source.name);
  if (await fileExistsInDirectory(destinationDirectory, destination.name)) {
    throw new Error(`A file named ${destination.name} already exists at the destination.`);
  }

  if (typeof sourceFile.move === "function") {
    await sourceFile.move(destinationDirectory, destination.name);
    return;
  }

  if (!sourceDirectory.removeEntry || !destinationDirectory.removeEntry) {
    throw new Error("This folder does not support safe file moves in this browser.");
  }

  let destinationCreated = false;
  try {
    const destinationFile = await destinationDirectory.getFileHandle(destination.name, { create: true });
    destinationCreated = true;
    const writable = await destinationFile.createWritable();
    await writable.write(await sourceFile.getFile());
    await writable.close();
    await sourceDirectory.removeEntry(source.name);
  } catch (error) {
    if (destinationCreated) {
      try {
        await destinationDirectory.removeEntry(destination.name);
      } catch {
        // Preserve the original move error.
      }
    }
    throw error;
  }
}

async function restoreMoves(root: PhotoDirectoryHandle, moves: FileMoveRecord[]): Promise<string[]> {
  const restoredPaths: string[] = [];
  for (const move of [...moves].reverse()) {
    try {
      await moveFile(root, move.destinationPath, move.sourcePath);
      restoredPaths.push(move.sourcePath);
    } catch {
      // Preserve the paths that remain moved so the move log can support a retry.
    }
  }
  return restoredPaths;
}

async function fileExists(root: PhotoDirectoryHandle, path: string): Promise<boolean> {
  const parsed = splitPath(path);
  let directory: PhotoDirectoryHandle;
  try {
    directory = await resolveDirectory(root, parsed.folders);
  } catch (error) {
    if (isMissingEntry(error)) return false;
    throw error;
  }
  return fileExistsInDirectory(directory, parsed.name);
}

async function fileExistsInDirectory(directory: PhotoDirectoryHandle, name: string): Promise<boolean> {
  try {
    await directory.getFileHandle(name);
    return true;
  } catch (error) {
    if (isMissingEntry(error)) return false;
    throw error;
  }
}

async function resolveDirectory(
  root: PhotoDirectoryHandle,
  folders: string[],
  create = false,
): Promise<PhotoDirectoryHandle> {
  let current = root;
  for (const folder of folders) {
    current = create
      ? await current.getDirectoryHandle(folder, { create: true })
      : await current.getDirectoryHandle(folder);
  }
  return current;
}

function splitPath(path: string): { folders: string[]; name: string } {
  const segments = path.replaceAll("\\", "/").split("/").filter(Boolean);
  const name = segments.pop();
  if (!name || segments.some((segment) => segment === "." || segment === "..") || name === "." || name === "..") {
    throw new Error("A photo path is not valid.");
  }
  return { folders: segments, name };
}

function isMissingEntry(error: unknown): boolean {
  return typeof error === "object" && error !== null && "name" in error && error.name === "NotFoundError";
}

function isMoveBatch(value: unknown): value is MoveBatch {
  if (typeof value !== "object" || value === null) return false;
  const batch = value as Partial<MoveBatch>;
  return typeof batch.id === "string" && typeof batch.appliedAt === "string" && Array.isArray(batch.moves);
}