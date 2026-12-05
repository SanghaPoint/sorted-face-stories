export interface PhotoFileHandle {
  readonly kind: "file";
  readonly name: string;
  getFile(): Promise<File>;
  createWritable(): Promise<{
    write(data: Blob | ArrayBuffer | string): Promise<void>;
    close(): Promise<void>;
  }>;
}

export interface PhotoDirectoryHandle {
  readonly kind: "directory";
  readonly name: string;
  entries(): AsyncIterable<[string, PhotoDirectoryHandle | PhotoFileHandle]>;
  getDirectoryHandle(name: string, options?: { create?: boolean }): Promise<PhotoDirectoryHandle>;
  getFileHandle(name: string, options?: { create?: boolean }): Promise<PhotoFileHandle>;
  queryPermission?(descriptor: { mode: "read" | "readwrite" }): Promise<PermissionState>;
  requestPermission?(descriptor: { mode: "read" | "readwrite" }): Promise<PermissionState>;
}

export interface PhotoEntry {
  path: string;
  name: string;
  size: number;
  lastModified: number;
  getFile(): Promise<File>;
}

export interface FaceRecord {
  id: string;
  photoPath: string;
  photoName: string;
  thumbnailPath: string;
  embedding: number[];
  quality: number;
  width: number;
  height: number;
  groupId?: string;
}

export interface PhotoRecord {
  path: string;
  name: string;
  size: number;
  lastModified: number;
  dateTaken?: string;
  camera?: string;
  faces: FaceRecord[];
  status: "done" | "unreadable";
  error?: string;
}

export interface PersonGroup {
  id: string;
  name: string;
  faceIds: string[];
  thumbnailPath?: string;
  named: boolean;
  unclear?: boolean;
}

export interface EventCatalog {
  version: 1;
  eventName: string;
  rootName: string;
  folderCount: number;
  totalPhotos: number;
  photosDone: number;
  facesFound: number;
  createdAt: string;
  updatedAt: string;
  scanComplete: boolean;
  photos: PhotoRecord[];
  groups: PersonGroup[];
}

export interface DirectoryListing {
  rootName: string;
  folderCount: number;
  files: PhotoEntry[];
}