import type {
  DirectoryListing,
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

export async function collectPhotoFiles(root: PhotoDirectoryHandle): Promise<DirectoryListing> {
  const files: PhotoEntry[] = [];
  let folderCount = 1;

  async function visit(directory: PhotoDirectoryHandle, parentPath: string): Promise<void> {
    for await (const [name, handle] of directory.entries()) {
      if (parentPath === "" && name === ".Sorted") continue;
      const path = parentPath ? `${parentPath}/${name}` : name;
      if (handle.kind === "directory") {
        folderCount += 1;
        await visit(handle, path);
        continue;
      }
      if (!isSupportedImage(name)) continue;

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
    }
  }

  await visit(root, "");
  files.sort((left, right) => left.path.localeCompare(right.path));
  return { rootName: root.name, folderCount, files };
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
  return { rootName, folderCount: folders.size, files };
}
