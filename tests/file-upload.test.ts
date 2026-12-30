import { afterEach, describe, expect, it } from "vitest";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { validateUploadFile } from "../src/file-upload.js";

const temporaryDirectories: string[] = [];

afterEach(() => {
  for (const directory of temporaryDirectories.splice(0)) {
    rmSync(directory, { recursive: true, force: true });
  }
  delete process.env.WECHAT_MCP_MAX_INLINE_IMAGE_BYTES;
  delete process.env.WECHAT_MCP_MAX_MATERIAL_BYTES;
});

function createTemporaryDirectory(): string {
  const directory = mkdtempSync(join(tmpdir(), "wechat-file-upload-"));
  temporaryDirectories.push(directory);
  return directory;
}

describe("upload file validation", () => {
  it("accepts a valid PNG and returns its MIME type", async () => {
    const directory = createTemporaryDirectory();
    const filePath = join(directory, "image.png");
    writeFileSync(filePath, Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]));

    await expect(validateUploadFile(filePath, "inline-image")).resolves.toMatchObject({ mimeType: "image/png", size: 8 });
  });

  it("rejects content that does not match the extension", async () => {
    const directory = createTemporaryDirectory();
    const filePath = join(directory, "image.jpg");
    writeFileSync(filePath, "plain text");

    await expect(validateUploadFile(filePath, "inline-image")).rejects.toThrow(/does not match/iu);
  });

  it("rejects inline images over the configured size limit", async () => {
    const directory = createTemporaryDirectory();
    const filePath = join(directory, "image.jpg");
    writeFileSync(filePath, Buffer.alloc(11));
    process.env.WECHAT_MCP_MAX_INLINE_IMAGE_BYTES = "10";

    await expect(validateUploadFile(filePath, "inline-image")).rejects.toThrow(/too large/iu);
  });
});
