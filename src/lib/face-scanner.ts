import type { FaceResult, Human } from "@vladmandic/human";

import type { FaceRecord, PhotoEntry, PhotoRecord, PhotoDirectoryHandle } from "@/lib/photo-types";
import { saveFaceThumbnail } from "@/lib/sorted-storage";

const MAX_IMAGE_EDGE = 1800;
const MAX_FACES_PER_PHOTO = 100;

type TiffDecoder = {
  decode(data: ArrayBuffer): Array<Record<string, unknown>>;
  decodeImage(data: ArrayBuffer, ifd: Record<string, unknown>): void;
  toRGBA8(ifd: Record<string, unknown>): Uint8Array;
};

export interface PhotoScanResult {
  record: PhotoRecord;
  faces: FaceRecord[];
}

export class OfflineFaceScanner {
  private human: Human | undefined;
  private activeBackend = "webgl";

  get backend(): string {
    return this.activeBackend;
  }

  async initialize(): Promise<void> {
    const humanPackage = await import("@vladmandic/human");
    const modelBasePath = new URL("models/", window.location.href).toString();
    const config = {
      modelBasePath,
      cacheModels: true,
      warmup: "none" as const,
      face: {
        enabled: true,
        detector: {
          modelPath: "blazeface.json",
          maxDetected: MAX_FACES_PER_PHOTO,
          minConfidence: 0.22,
          minSize: 0,
          iouThreshold: 0.08,
          scale: 1.4,
          rotation: false,
        },
        mesh: { enabled: true, modelPath: "facemesh.json" },
        description: { enabled: true, modelPath: "faceres.json" },
        attention: { enabled: false },
        iris: { enabled: false },
        emotion: { enabled: false },
        antispoof: { enabled: false },
        liveness: { enabled: false },
        gear: { enabled: false },
      },
      body: { enabled: false },
      hand: { enabled: false },
      object: { enabled: false },
      segmentation: { enabled: false },
      gesture: { enabled: false },
    };

    const preferred = new humanPackage.default({ ...config, backend: "webgl" });
    try {
      await preferred.load();
      this.human = preferred;
      this.activeBackend = "Graphics chip";
    } catch {
      const fallback = new humanPackage.default({ ...config, backend: "cpu" });
      await fallback.load();
      this.human = fallback;
      this.activeBackend = "Processor";
    }
  }

  async scan(entry: PhotoEntry, root?: PhotoDirectoryHandle): Promise<PhotoScanResult> {
    const human = this.human;
    if (!human) throw new Error("The offline face scanner is not ready.");

    const file = await entry.getFile();
    const canvas = await decodeForScan(file);
    const detected = await human.detect(canvas);
    const metadata = await readPhotoMetadata(file);
    const faces: FaceRecord[] = [];

    for (const detectedFace of detected.face as FaceResult[]) {
      const [x, y, width, height] = detectedFace.box;
      const boundedX = Math.max(0, x);
      const boundedY = Math.max(0, y);
      const boundedWidth = Math.max(0, Math.min(width, canvas.width - boundedX));
      const boundedHeight = Math.max(0, Math.min(height, canvas.height - boundedY));
      if (boundedWidth <= 0 || boundedHeight <= 0) continue;

      const { blob: thumbnail, sharpness } = await makeFaceThumbnail(
        canvas,
        boundedX,
        boundedY,
        boundedWidth,
        boundedHeight,
      );
      const id = crypto.randomUUID();
      const yaw = Math.abs(detectedFace.rotation?.angle.yaw ?? 0);
      const sizeScore = Math.min(1, Math.min(boundedWidth, boundedHeight) / 72);
      const sharpnessScore = Math.min(1, sharpness / 80);
      let quality =
        detectedFace.boxScore * 0.5 + sizeScore * 0.2 + sharpnessScore * 0.2 + Math.max(0, 1 - yaw) * 0.1;
      if (
        Math.min(boundedWidth, boundedHeight) < 38 ||
        detectedFace.boxScore < 0.36 ||
        sharpness < 14 ||
        yaw > 0.9
      ) {
        quality = Math.min(quality, 0.12);
      }

      const face: FaceRecord = {
        id,
        photoPath: entry.path,
        photoName: entry.name,
        thumbnailPath: `faces/${id}.jpg`,
        embedding: detectedFace.embedding ?? [],
        quality,
        width: boundedWidth,
        height: boundedHeight,
      };
      faces.push(face);
      await saveFaceThumbnail(face, thumbnail, root);
    }

    const record: PhotoRecord = {
      path: entry.path,
      name: entry.name,
      size: file.size,
      lastModified: file.lastModified,
      dateTaken: metadata.dateTaken ?? new Date(file.lastModified).toISOString(),
      ...(metadata.camera && { camera: metadata.camera }),
      faces,
      status: "done",
    };
    return { record, faces };
  }
}

async function decodeForScan(file: File): Promise<HTMLCanvasElement> {
  let source: ImageBitmap | undefined;
  try {
    source = await createImageBitmap(file);
  } catch {
    source = await decodeTiff(file);
  }
  const scale = Math.min(1, MAX_IMAGE_EDGE / Math.max(source.width, source.height));
  const canvas = document.createElement("canvas");
  canvas.width = Math.max(1, Math.round(source.width * scale));
  canvas.height = Math.max(1, Math.round(source.height * scale));
  const context = canvas.getContext("2d", { willReadFrequently: true });
  if (!context) throw new Error("This photo could not be opened.");
  context.drawImage(source, 0, 0, canvas.width, canvas.height);
  source.close();
  return canvas;
}

async function decodeTiff(file: File): Promise<ImageBitmap> {
  const data = await file.arrayBuffer();
  const module = (await import("utif")) as unknown as TiffDecoder & { default?: TiffDecoder };
  const decoder = module.default ?? module;
  const pages = decoder.decode(data);
  const page = pages[0];
  if (!page) throw new Error("This TIFF photo could not be opened.");
  decoder.decodeImage(data, page);
  const width = Number(page["width"]);
  const height = Number(page["height"]);
  if (!width || !height) throw new Error("This TIFF photo has no readable image data.");
  const pixels = decoder.toRGBA8(page);
  const canvas = document.createElement("canvas");
  canvas.width = width;
  canvas.height = height;
  const context = canvas.getContext("2d");
  if (!context) throw new Error("This TIFF photo could not be opened.");
  context.putImageData(new ImageData(new Uint8ClampedArray(pixels), width, height), 0, 0);
  return createImageBitmap(canvas);
}

async function readPhotoMetadata(file: File): Promise<{ dateTaken?: string; camera?: string }> {
  try {
    const exifr = await import("exifr");
    const tags = await exifr.parse(file, ["DateTimeOriginal", "Make", "Model"]);
    if (!tags) return {};
    const captureDate = tags.DateTimeOriginal instanceof Date ? tags.DateTimeOriginal : undefined;
    const cameraParts = [tags.Make, tags.Model].filter(
      (part): part is string => typeof part === "string" && part.trim().length > 0,
    );
    return {
      ...(captureDate && { dateTaken: captureDate.toISOString() }),
      ...(cameraParts.length > 0 && { camera: cameraParts.join(" ").trim() }),
    };
  } catch {
    return {};
  }
}

async function makeFaceThumbnail(
  source: HTMLCanvasElement,
  x: number,
  y: number,
  width: number,
  height: number,
): Promise<{ blob: Blob; sharpness: number }> {
  const size = Math.max(width, height);
  const centerX = x + width / 2;
  const centerY = y + height / 2;
  const cropX = Math.max(0, centerX - size * 0.68);
  const cropY = Math.max(0, centerY - size * 0.68);
  const cropSize = Math.min(size * 1.36, source.width - cropX, source.height - cropY);
  const canvas = document.createElement("canvas");
  canvas.width = 128;
  canvas.height = 128;
  const context = canvas.getContext("2d", { willReadFrequently: true });
  if (!context || cropSize <= 0) throw new Error("A face preview could not be created.");
  context.drawImage(source, cropX, cropY, cropSize, cropSize, 0, 0, 128, 128);
  const sharpness = faceSharpness(context, 128, 128);
  const blob = await new Promise<Blob>((resolve, reject) => {
    canvas.toBlob((blob) => {
      if (blob) resolve(blob);
      else reject(new Error("A face preview could not be saved."));
    }, "image/jpeg", 0.82);
  });
  return { blob, sharpness };
}

function faceSharpness(context: CanvasRenderingContext2D, width: number, height: number): number {
  const pixels = context.getImageData(0, 0, width, height).data;
  const gray = new Float32Array(width * height);
  for (let index = 0; index < gray.length; index += 1) {
    const pixel = index * 4;
    gray[index] =
      (pixels[pixel] ?? 0) * 0.299 +
      (pixels[pixel + 1] ?? 0) * 0.587 +
      (pixels[pixel + 2] ?? 0) * 0.114;
  }
  let total = 0;
  let totalSquared = 0;
  let samples = 0;
  for (let row = 1; row < height - 1; row += 1) {
    for (let column = 1; column < width - 1; column += 1) {
      const index = row * width + column;
      const value =
        (gray[index - width] ?? 0) +
        (gray[index + width] ?? 0) +
        (gray[index - 1] ?? 0) +
        (gray[index + 1] ?? 0) -
        4 * (gray[index] ?? 0);
      total += value;
      totalSquared += value * value;
      samples += 1;
    }
  }
  const mean = total / samples;
  return Math.max(0, totalSquared / samples - mean * mean);
}