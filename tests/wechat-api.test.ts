import { beforeEach, describe, expect, it, vi } from "vitest";
import { draftAdd, getAccessToken } from "../src/wechat-api.js";
import { uploadImage } from "../src/wechat-api.js";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";

describe("wechat-api timeout", () => {
  beforeEach(() => {
    delete process.env.WECHAT_API_TIMEOUT_MS;
  });

  it("throws timeout error on AbortError", async () => {
    const fetchMock = vi.fn().mockRejectedValue(Object.assign(new Error("aborted"), { name: "AbortError" }));
    vi.stubGlobal("fetch", fetchMock);

    await expect(getAccessToken("appid", "secret")).rejects.toThrow(/timeout/i);

    vi.unstubAllGlobals();
  });

  it("uses WECHAT_API_TIMEOUT_MS when provided", async () => {
    process.env.WECHAT_API_TIMEOUT_MS = "1234";
    const fetchMock = vi.fn().mockRejectedValue(Object.assign(new Error("aborted"), { name: "AbortError" }));
    vi.stubGlobal("fetch", fetchMock);

    await expect(getAccessToken("appid", "secret")).rejects.toThrow("1234ms");

    vi.unstubAllGlobals();
  });
});

describe("wechat-api response handling", () => {
  it("parses access token and encodes credentials", async () => {
    const fetchMock = vi.fn().mockResolvedValue(new Response(JSON.stringify({ access_token: "token", expires_in: 7200 }), { status: 200 }));
    vi.stubGlobal("fetch", fetchMock);

    await expect(getAccessToken("app id", "secret/value")).resolves.toEqual({ access_token: "token", expires_in: 7200 });
    const [url] = fetchMock.mock.calls[0] as [string];
    expect(url).toContain("appid=app%20id");
    expect(url).toContain("secret=secret%2Fvalue");

    vi.unstubAllGlobals();
  });

  it("surfaces WeChat errcode without retrying writes", async () => {
    const fetchMock = vi.fn().mockResolvedValue(new Response(JSON.stringify({ errcode: 40001, errmsg: "invalid credential" }), { status: 200 }));
    vi.stubGlobal("fetch", fetchMock);

    await expect(draftAdd("token", [{ title: "标题", content: "<article />" }])).rejects.toMatchObject({
      kind: "wechat",
      errcode: 40001,
      retryable: false
    });
    expect(fetchMock).toHaveBeenCalledTimes(1);

    vi.unstubAllGlobals();
  });

  it("retries safe access-token requests after a server error", async () => {
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(new Response("temporary failure", { status: 503, statusText: "Service Unavailable" }))
      .mockResolvedValueOnce(new Response(JSON.stringify({ access_token: "token", expires_in: 7200 }), { status: 200 }));
    vi.stubGlobal("fetch", fetchMock);

    await expect(getAccessToken("appid", "secret")).resolves.toEqual({ access_token: "token", expires_in: 7200 });
    expect(fetchMock).toHaveBeenCalledTimes(2);

    vi.unstubAllGlobals();
  });

  it("reports invalid JSON as a parse error", async () => {
    const fetchMock = vi.fn().mockResolvedValue(new Response("not-json", { status: 200 }));
    vi.stubGlobal("fetch", fetchMock);

    await expect(draftAdd("token", [{ title: "标题", content: "<article />" }])).rejects.toMatchObject({
      kind: "parse",
      httpStatus: 200
    });

    vi.unstubAllGlobals();
  });

  it("sends draft articles as JSON", async () => {
    const fetchMock = vi.fn().mockResolvedValue(new Response(JSON.stringify({ media_id: "draft-id" }), { status: 200 }));
    vi.stubGlobal("fetch", fetchMock);

    await draftAdd("token", [{ title: "标题", content: "<article />" }]);
    const [, options] = fetchMock.mock.calls[0] as [string, RequestInit];
    expect(options.method).toBe("POST");
    expect(JSON.parse(String(options.body))).toEqual({ articles: [{ title: "标题", content: "<article />" }] });

    vi.unstubAllGlobals();
  });

  it("uploads a validated image as multipart form data", async () => {
    const directory = mkdtempSync(join(tmpdir(), "wechat-api-image-"));
    const filePath = join(directory, "image.png");
    writeFileSync(filePath, Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]));
    const fetchMock = vi.fn().mockResolvedValue(new Response(JSON.stringify({ url: "https://cdn.example/image.png" }), { status: 200 }));
    vi.stubGlobal("fetch", fetchMock);

    try {
      await expect(uploadImage("token", filePath)).resolves.toEqual({ url: "https://cdn.example/image.png" });
      const [, options] = fetchMock.mock.calls[0] as [string, RequestInit];
      expect(options.body).toBeInstanceOf(FormData);
    } finally {
      rmSync(directory, { recursive: true, force: true });
      vi.unstubAllGlobals();
    }
  });
});

