import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";

const { openFileInBrowser } = vi.hoisted(() => ({
  openFileInBrowser: vi.fn().mockResolvedValue(undefined)
}));

const apiMocks = vi.hoisted(() => ({
  getAccessToken: vi.fn(),
  draftAdd: vi.fn(),
  draftUpdate: vi.fn(),
  draftDelete: vi.fn(),
  draftBatchGet: vi.fn(),
  uploadImage: vi.fn(),
  addMaterial: vi.fn()
}));

vi.mock("../src/browser.js", () => ({
  openFileInBrowser
}));

vi.mock("../src/wechat-api.js", () => apiMocks);

import { handleToolCall, listThemesPayload } from "../src/tools.js";
import { invalidateManagedAccessToken } from "../src/token-manager.js";

describe("tools", () => {
  beforeEach(() => {
    openFileInBrowser.mockClear();
    apiMocks.getAccessToken.mockReset();
    apiMocks.draftAdd.mockReset();
    apiMocks.draftUpdate.mockReset();
    apiMocks.draftDelete.mockReset();
    apiMocks.draftBatchGet.mockReset();
    apiMocks.uploadImage.mockReset();
    apiMocks.addMaterial.mockReset();
  });

  afterEach(() => {
    delete process.env.WECHAT_APPID;
    delete process.env.WECHAT_APPSECRET;
    invalidateManagedAccessToken();
  });

  it("returns theme list payload", () => {
    const payload = listThemesPayload();
    expect(payload.themes.length).toBe(20);
    expect(payload.themes.some((x) => x.name === "wechat-native")).toBe(true);
    expect(payload.themes.some((x) => x.name === "refined-blue")).toBe(true);
    expect(payload.themes.some((x) => x.name === "ink-wash")).toBe(true);
    expect(payload.themes.find((x) => x.name === "default")?.display_name).toBe("经典蓝调");
    expect(payload.themes.find((x) => x.name === "refined-blue")?.display_name).toBe("精致蓝调");
    expect(payload.themes.find((x) => x.name === "default")?.description).toContain("经典主题");
  });

  it("returns error for invalid theme", async () => {
    const result = await handleToolCall("convert_markdown_to_wechat_html", { markdown: "# Hi", theme: "bad-theme" });
    expect(result.isError).toBe(true);
    expect(result.content[0]?.text).toContain("Invalid theme");
  });

  it("returns error for invalid font_size_preset", async () => {
    const result = await handleToolCall("convert_markdown_to_wechat_html", {
      markdown: "# Hi",
      font_size_preset: "huge"
    });
    expect(result.isError).toBe(true);
    expect(result.content[0]?.text).toContain("Invalid font_size_preset");
  });

  it("returns error for empty markdown", async () => {
    const result = await handleToolCall("convert_markdown_to_wechat_html", { markdown: "" });
    expect(result.isError).toBe(true);
  });

  it("returns error when both markdown sources are missing", async () => {
    const result = await handleToolCall("convert_markdown_to_wechat_html", {});
    expect(result.isError).toBe(true);
    expect(result.content[0]?.text).toContain("Provide one markdown source");
  });

  it("returns html and cache path for html conversion", async () => {
    const result = await handleToolCall("convert_markdown_to_wechat_html", { markdown: "# Hi", theme: "default" });
    expect(result.isError).not.toBe(true);
    expect(result.content[0]?.type).toBe("text");
    expect(result.content[0]?.text).toContain("<article");
    expect(result.content[1]?.text).toContain("cacheHtmlPath=");
    expect((result as { meta?: { cacheHtmlPath?: string } }).meta?.cacheHtmlPath).toBeTruthy();
  });

  it("removes leading markdown h1 in convert output", async () => {
    const result = await handleToolCall("convert_markdown_to_wechat_html", {
      markdown: "# 主标题\n\n正文",
      theme: "default"
    });
    expect(result.isError).not.toBe(true);
    const html = String(result.content[0]?.text);
    const h1Matches = html.match(/<h1\b/g) ?? [];
    expect(h1Matches.length).toBe(0);
    expect(html).toContain("正文");
  });

  it("applies small font_size_preset", async () => {
    const result = await handleToolCall("convert_markdown_to_wechat_html", {
      markdown: "正文",
      theme: "default",
      font_size_preset: "small"
    });
    expect(result.isError).not.toBe(true);
    expect(result.content[0]?.text).toContain("font-size: 14.4px");
  });

  it("reads markdown from markdown_path", async () => {
    const tempDir = mkdtempSync(join(tmpdir(), "wechat-md-tools-"));
    const inputPath = join(tempDir, "input.md");
    writeFileSync(inputPath, "# FromFile\n\nBodyFromFile", "utf8");

    try {
      const result = await handleToolCall("convert_markdown_to_wechat_html", { markdown_path: inputPath, theme: "default" });
      expect(result.isError).not.toBe(true);
      expect(result.content[0]?.text).toContain("BodyFromFile");
      expect(result.content[0]?.text).not.toContain("<h1");
    } finally {
      rmSync(tempDir, { recursive: true, force: true });
    }
  });

  it("prioritizes markdown when markdown and markdown_path are both provided", async () => {
    const tempDir = mkdtempSync(join(tmpdir(), "wechat-md-tools-"));
    const inputPath = join(tempDir, "input.md");
    writeFileSync(inputPath, "# FromFile\n\nBodyFromFile", "utf8");

    try {
      const result = await handleToolCall("convert_markdown_to_wechat_html", {
        markdown: "# FromArg\n\nBodyFromArg",
        markdown_path: inputPath,
        theme: "default"
      });
      expect(result.isError).not.toBe(true);
      expect(result.content[0]?.text).toContain("BodyFromArg");
      expect(result.content[0]?.text).not.toContain("BodyFromFile");
    } finally {
      rmSync(tempDir, { recursive: true, force: true });
    }
  });

  it("rewrites local markdown image sources to file urls for preview html", async () => {
    const tempDir = mkdtempSync(join(tmpdir(), "wechat-md-tools-"));
    const imagePath = join(tempDir, "cover-20260425-换锂电池别先问续航.png");
    const markdownPath = join(tempDir, "input.md");
    writeFileSync(imagePath, "fake-image", "utf8");
    writeFileSync(markdownPath, `![封面](./cover-20260425-换锂电池别先问续航.png)\n\n正文`, "utf8");

    try {
      const result = await handleToolCall("convert_markdown_to_wechat_html", {
        markdown_path: markdownPath,
        theme: "default"
      });
      expect(result.isError).not.toBe(true);
      expect(result.content[0]?.text).toContain(pathToFileURL(imagePath).href);
      expect(apiMocks.uploadImage).not.toHaveBeenCalled();
    } finally {
      rmSync(tempDir, { recursive: true, force: true });
    }
  });

  it("uploads local markdown image sources when access_token is provided", async () => {
    apiMocks.uploadImage.mockResolvedValue({ url: "https://mmbiz.qpic.cn/mock-uploaded.png" });

    const tempDir = mkdtempSync(join(tmpdir(), "wechat-md-tools-"));
    const imagePath = join(tempDir, "cover.png");
    const markdownPath = join(tempDir, "input.md");
    writeFileSync(imagePath, "fake-image", "utf8");
    writeFileSync(markdownPath, `![封面](./cover.png)\n\n正文`, "utf8");

    try {
      const result = await handleToolCall("convert_markdown_to_wechat_html", {
        markdown_path: markdownPath,
        theme: "default",
        access_token: "token"
      });
      expect(result.isError).not.toBe(true);
      expect(apiMocks.uploadImage).toHaveBeenCalledWith("token", imagePath);
      expect(result.content[0]?.text).toContain("https://mmbiz.qpic.cn/mock-uploaded.png");
      expect(result.content[0]?.text).not.toContain(pathToFileURL(imagePath).href);
    } finally {
      rmSync(tempDir, { recursive: true, force: true });
    }
  });

  it("opens provided cache path directly", async () => {
    const inputPath = "/tmp/existing-wechat.html";
    const result = await handleToolCall("open_wechat_html_in_browser", { cacheHtmlPath: inputPath });
    expect(result.isError).not.toBe(true);
    expect(result.content[0]?.text).toContain(inputPath);
    expect((result as { meta?: { cacheHtmlPath?: string } }).meta?.cacheHtmlPath).toBe(inputPath);
    expect(openFileInBrowser).toHaveBeenCalledWith(inputPath);
  });

  it("returns error when cacheHtmlPath is missing", async () => {
    const result = await handleToolCall("open_wechat_html_in_browser", {});
    expect(result.isError).toBe(true);
    expect(result.content[0]?.text).toContain("cacheHtmlPath is required");
  });

  it("returns error when cacheHtmlPath is empty", async () => {
    const result = await handleToolCall("open_wechat_html_in_browser", { cacheHtmlPath: "   " });
    expect(result.isError).toBe(true);
    expect(result.content[0]?.text).toContain("cacheHtmlPath is required");
  });

  it("returns unknown tool error", async () => {
    const result = await handleToolCall("convert_markdown_to_wechat_clipboard", {});
    expect(result.isError).toBe(true);
    expect(result.content[0]?.text).toContain("Unknown tool");
  });

  it("returns unknown tool error for arbitrary name", async () => {
    const result = await handleToolCall("not_exists", {});
    expect(result.isError).toBe(true);
  });

  it("validates required type for wechat_add_material", async () => {
    const result = await handleToolCall("wechat_add_material", {
      access_token: "token",
      file_path: "/tmp/a.jpg"
    });
    expect(result.isError).toBe(true);
    expect(result.content[0]?.text).toContain("type must be one of");
  });

  it("validates extension by material type", async () => {
    const result = await handleToolCall("wechat_add_material", {
      access_token: "token",
      type: "thumb",
      file_path: "/tmp/a.png"
    });
    expect(result.isError).toBe(true);
    expect(result.content[0]?.text).toContain("Invalid file extension");
  });

  it("requires video description fields for video material", async () => {
    const result = await handleToolCall("wechat_add_material", {
      access_token: "token",
      type: "video",
      file_path: "/tmp/a.mp4",
      title: "demo"
    });
    expect(result.isError).toBe(true);
    expect(result.content[0]?.text).toContain("title and introduction are required");
  });

  it("requires environment credentials when access_token is omitted", async () => {
    const result = await handleToolCall("wechat_markdown_to_draft", {
      article_title: "title",
      markdown: "# Hello"
    });
    expect(result.isError).toBe(true);
    expect(result.content[0]?.text).toContain("WECHAT_APPID is not set");
  });

  it("automatically obtains and reuses access_token when omitted", async () => {
    process.env.WECHAT_APPID = "appid";
    process.env.WECHAT_APPSECRET = "secret";
    apiMocks.getAccessToken.mockResolvedValue({ access_token: "managed-token", expires_in: 7200 });
    apiMocks.draftAdd.mockResolvedValue({ media_id: "draft-managed-token" });

    const first = await handleToolCall("wechat_draft_add", {
      articles: [{ title: "标题", content: "<article>正文</article>" }]
    });
    const second = await handleToolCall("wechat_draft_add", {
      articles: [{ title: "标题 2", content: "<article>正文 2</article>" }]
    });

    expect(first.isError).toBeFalsy();
    expect(second.isError).toBeFalsy();
    expect(apiMocks.getAccessToken).toHaveBeenCalledTimes(1);
    expect(apiMocks.draftAdd).toHaveBeenNthCalledWith(1, "managed-token", expect.any(Array));
    expect(apiMocks.draftAdd).toHaveBeenNthCalledWith(2, "managed-token", expect.any(Array));
  });

  it("does not expose the cached token unless explicitly requested", async () => {
    process.env.WECHAT_APPID = "appid";
    process.env.WECHAT_APPSECRET = "secret";
    apiMocks.getAccessToken.mockResolvedValue({ access_token: "managed-token", expires_in: 7200 });

    const status = await handleToolCall("wechat_get_access_token", {});
    const exposed = await handleToolCall("wechat_get_access_token", { include_token: true });

    expect(status.isError).toBeFalsy();
    expect(status.content[0]?.text).not.toContain("managed-token");
    expect(exposed.content[0]?.text).toContain("managed-token");
    expect(apiMocks.getAccessToken).toHaveBeenCalledTimes(1);
  });

  it("requires article_title only when no h1 and no markdown_path fallback are available", async () => {
    const result = await handleToolCall("wechat_markdown_to_draft", {
      access_token: "token",
      markdown: "Hello"
    });
    expect(result.isError).toBe(true);
    expect(result.content[0]?.text).toContain("article_title is required when markdown has no leading H1");
  });

  it("passes image_info through for newspic drafts", async () => {
    apiMocks.draftAdd.mockResolvedValue({ media_id: "draft_newspic" });
    const result = await handleToolCall("wechat_draft_add", {
      access_token: "token",
      articles: [
        {
          article_type: "newspic",
          title: "图片消息",
          content: "",
          image_info: {
            image_list: [{ image_media_id: "img_1" }, { image_media_id: "img_2" }]
          }
        }
      ]
    });
    expect(result.isError).toBeFalsy();
    expect(apiMocks.draftAdd).toHaveBeenCalledTimes(1);
    const [, articlesArg] = apiMocks.draftAdd.mock.calls[0] as [string, Array<Record<string, unknown>>];
    expect(articlesArg[0]).toMatchObject({
      article_type: "newspic",
      image_info: { image_list: [{ image_media_id: "img_1" }, { image_media_id: "img_2" }] }
    });
  });

  it("rejects newspic drafts without image_info.image_list", async () => {
    const result = await handleToolCall("wechat_draft_add", {
      access_token: "token",
      articles: [{ article_type: "newspic", title: "缺图", content: "" }]
    });
    expect(result.isError).toBe(true);
    expect(result.content[0]?.text).toContain("image_info.image_list");
  });

  it("rejects article fields that exceed WeChat limits", async () => {
    const result = await handleToolCall("wechat_draft_add", {
      access_token: "token",
      articles: [{ title: "x".repeat(33), content: "<article>正文</article>" }]
    });

    expect(result.isError).toBe(true);
    expect(result.content[0]?.text).toContain("title must be at most 32");
    expect(apiMocks.draftAdd).not.toHaveBeenCalled();
  });
});
