import { open, stat } from "node:fs/promises";
import { extname } from "node:path";

export type UploadFileType = "inline-image" | "image" | "voice" | "video" | "thumb";

export const MATERIAL_EXTENSION_RULES: Record<Exclude<UploadFileType, "inline-image">, string[]> = {
  image: ["bmp", "png", "jpeg", "jpg", "gif"],
  voice: ["mp3", "wma", "wav", "amr"],
  video: ["mp4"],
  thumb: ["jpg", "jpeg"]
};

const INLINE_IMAGE_MAX_BYTES = 1024 * 1024;
const DEFAULT_MATERIAL_MAX_BYTES = 100 * 1024 * 1024;

function readPositiveIntegerEnv(name: string, fallback: number): number {
  const raw = process.env[name];
  const parsed = raw ? Number.parseInt(raw, 10) : NaN;
  return Number.isFinite(parsed) && parsed > 0 ? parsed : fallback;
}

function getAllowedExtensions(type: UploadFileType): string[] {
  return type === "inline-image" ? ["jpg", "jpeg", "png"] : MATERIAL_EXTENSION_RULES[type];
}

function mimeTypeForExtension(extension: string): string {
  const map: Record<string, string> = {
    bmp: "image/bmp",
    gif: "image/gif",
    jpg: "image/jpeg",
    jpeg: "image/jpeg",
    mp3: "audio/mpeg",
    mp4: "video/mp4",
    png: "image/png",
    wav: "audio/wav",
    wma: "audio/x-ms-wma",
    amr: "audio/amr"
  };
  return map[extension] ?? "application/octet-stream";
}

function matchesSignature(type: UploadFileType, extension: string, header: Buffer): boolean {
  if (type === "inline-image" || type === "image" || type === "thumb") {
    if (extension === "jpg" || extension === "jpeg") return header[0] === 0xff && header[1] === 0xd8 && header[2] === 0xff;
    if (extension === "png") return header.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]));
    if (extension === "gif") return header.subarray(0, 4).toString("ascii") === "GIF8";
    if (extension === "bmp") return header.subarray(0, 2).toString("ascii") === "BM";
  }

  if (type === "voice") {
    if (extension === "wav") return header.subarray(0, 4).toString("ascii") === "RIFF" && header.subarray(8, 12).toString("ascii") === "WAVE";
    if (extension === "mp3") return header.subarray(0, 3).toString("ascii") === "ID3" || (header[0] === 0xff && (header[1] ?? 0) >= 0xe0);
    if (extension === "amr") return header.subarray(0, 6).toString("ascii") === "#!AMR\n";
  }

  if (type === "video" && extension === "mp4") {
    return header.subarray(4, 8).toString("ascii") === "ftyp";
  }

  // WMA files have no stable short signature that is useful here. Extension and size checks still apply.
  return extension === "wma";
}

export async function validateUploadFile(filePath: string, type: UploadFileType): Promise<{ size: number; mimeType: string }> {
  const extension = extname(filePath).toLowerCase().replace(/^\./u, "");
  const allowedExtensions = getAllowedExtensions(type);
  if (!allowedExtensions.includes(extension)) {
    throw new Error(`Invalid file extension for ${type}. Allowed: ${allowedExtensions.join(", ")}.`);
  }

  const stats = await stat(filePath);
  if (!stats.isFile()) {
    throw new Error(`Upload path is not a regular file: ${filePath}`);
  }

  const maxBytes = type === "inline-image"
    ? readPositiveIntegerEnv("WECHAT_MCP_MAX_INLINE_IMAGE_BYTES", INLINE_IMAGE_MAX_BYTES)
    : readPositiveIntegerEnv("WECHAT_MCP_MAX_MATERIAL_BYTES", DEFAULT_MATERIAL_MAX_BYTES);
  if (stats.size > maxBytes) {
    throw new Error(`File is too large for ${type}: ${stats.size} bytes exceeds ${maxBytes} bytes.`);
  }

  const handle = await open(filePath, "r");
  try {
    const header = Buffer.alloc(16);
    const { bytesRead } = await handle.read(header, 0, header.length, 0);
    if (!matchesSignature(type, extension, header.subarray(0, bytesRead))) {
      throw new Error(`File content does not match its .${extension} extension.`);
    }
  } finally {
    await handle.close();
  }

  return { size: stats.size, mimeType: mimeTypeForExtension(extension) };
}
