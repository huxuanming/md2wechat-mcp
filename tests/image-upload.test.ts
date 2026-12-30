import { describe, expect, it, vi } from "vitest";
import { uploadLocalImages } from "../src/image-upload.js";

describe("local image upload scheduler", () => {
  it("deduplicates paths and respects concurrency", async () => {
    let active = 0;
    let maxActive = 0;
    const upload = vi.fn(async (filePath: string) => {
      active += 1;
      maxActive = Math.max(maxActive, active);
      await new Promise((resolve) => setTimeout(resolve, 5));
      active -= 1;
      return `https://cdn.example/${filePath}.jpg`;
    });

    const result = await uploadLocalImages(
      [
        { key: "a-1", filePath: "/tmp/a" },
        { key: "a-2", filePath: "/tmp/a" },
        { key: "b", filePath: "/tmp/b" },
        { key: "c", filePath: "/tmp/c" }
      ],
      upload,
      2
    );

    expect(upload).toHaveBeenCalledTimes(3);
    expect(maxActive).toBeLessThanOrEqual(2);
    expect(result.errors).toEqual([]);
    expect(result.urls.get("a-1")).toContain("/tmp/a");
    expect(result.urls.get("a-2")).toContain("/tmp/a");
  });

  it("returns per-file errors without cancelling other uploads", async () => {
    const result = await uploadLocalImages(
      [
        { key: "bad", filePath: "/tmp/bad" },
        { key: "good", filePath: "/tmp/good" }
      ],
      async (filePath) => {
        if (filePath.endsWith("bad")) throw new Error("upload failed");
        return "https://cdn.example/good.jpg";
      }
    );

    expect(result.errors).toEqual([{ key: "bad", message: "upload failed" }]);
    expect(result.urls.get("good")).toBe("https://cdn.example/good.jpg");
  });
});
