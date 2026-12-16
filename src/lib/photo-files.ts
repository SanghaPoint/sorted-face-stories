import type {
  DirectoryListing,
  DirectoryListingProgress,
  PhotoDirectoryHandle,
  PhotoEntry,
  PhotoFileHandle,
} from "@/lib/photo-types";

const SUPPORTED_IMAGE_EXTENSIONS = new Set([
  "jpg",
  "jpeg",
  "png",
  "webp",
  "tif",
  "tiff",
  "gif",
  "svg",
  "bmp",
  "avif",
  "heic",
  "heif",
]);

export function isSupportedImage(filename: string): boolean {
  const extension = filename.split(".").pop()?.toLowerCase();
  return extension !== undefined && SUPPORTED_IMAGE_EXTENSIONS.has(extension);
}

export async function collectPhotoFiles(
  root: PhotoDirectoryHandle,
  onProgress?: (progress: DirectoryListingProgress) => void,
): Promise<DirectoryListing> {
  const files: PhotoEntry[] = [];
  const unreadableFolders: string[] = [];
  let folderCount = 1;
  let visitedEntries = 0;
  let reportedEntries = 0;
  let reportedFiles = 0;

  function report(currentPath: string, force = false): void {
    if (!onProgress) return;
    if (!force && visitedEntries - reportedEntries < 48 && files.length - reportedFiles < 24) return;
    onProgress({
      filesFound: files.length,
      folderCount,
      visitedEntries,
      currentPath: currentPath || root.name,
    });
    reportedEntries = visitedEntries;
    reportedFiles = files.length;
  }

  async function visit(directory: PhotoDirectoryHandle, parentPath: string): Promise<void> {
    try {
      for await (const [name, handle] of directory.entries()) {
        visitedEntries += 1;
        if (parentPath === "" && name === ".Sorted") continue;
        const path = parentPath ? `${parentPath}/${name}` : name;
        if (handle.kind === "directory") {
          folderCount += 1;
          report(path, true);
          await visit(handle, path);
          continue;
        }
        if (!isSupportedImage(name)) {
          report(path);
          continue;
        }

        try {
          const file = await handle.getFile();
          files.push({
            path,
            name,
            size: file.size,
            lastModified: file.lastModified,
            getFile: () => handle.getFile(),
          });
        } catch {
          files.push({
            path,
            name,
            size: 0,
            lastModified: 0,
            getFile: () => handle.getFile(),
          });
        }
        report(path);
      }
    } catch (error) {
      if (parentPath === "") throw error;
      unreadableFolders.push(parentPath);
      report(parentPath, true);
    }
  }

  report(root.name, true);
  await visit(root, "");
  files.sort((left, right) => left.path.localeCompare(right.path));
  report(root.name, true);
  return { rootName: root.name, folderCount, files, unreadableFolders };
}

export function listingFromInputFiles(rootName: string, inputFiles: FileList | File[]): DirectoryListing {
  const files: PhotoEntry[] = [];
  const folders = new Set<string>([rootName]);

  const selectedFiles: File[] = Array.isArray(inputFiles) ? inputFiles : Array.from(inputFiles);
  for (const file of selectedFiles) {
    const relativePath = file.webkitRelativePath || file.name;
    const path = relativePath.replaceAll("\\", "/");
    if (!isSupportedImage(file.name)) continue;
    const segments = path.split("/");
    for (let index = 1; index < segments.length; index += 1) {
      folders.add(segments.slice(0, index).join("/"));
    }
    files.push({
      path,
      name: file.name,
      size: file.size,
      lastModified: file.lastModified,
      getFile: async () => file,
    });
  }

  files.sort((left, right) => left.path.localeCompare(right.path));
  return { rootName, folderCount: folders.size, files, unreadableFolders: [] };
}
