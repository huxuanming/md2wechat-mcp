import { afterEach, describe, expect, it, vi } from "vitest";
import {
  deleteDraftThumbMediaId,
  getDraftThumbCacheScope,
  getDraftThumbMediaId,
  setDraftThumbMediaId
} from "../src/draft-cache.js";

describe("draft thumb cache", () => {
  afterEach(() => {
    delete process.env.WECHAT_APPID;
    delete process.env.WECHAT_APPSECRET;
    delete process.env.WECHAT_MCP_DRAFT_THUMB_CACHE_TTL_MS;
    delete process.env.WECHAT_MCP_DRAFT_THUMB_CACHE_MAX_ENTRIES;
    vi.useRealTimers();
  });

  it("isolates explicit access tokens", () => {
    const firstScope = getDraftThumbCacheScope({ access_token: "token-a" }, "token-a");
    const secondScope = getDraftThumbCacheScope({ access_token: "token-b" }, "token-b");

    setDraftThumbMediaId(firstScope, "media-1", "thumb-a");

    expect(getDraftThumbMediaId(firstScope, "media-1")).toBe("thumb-a");
    expect(getDraftThumbMediaId(secondScope, "media-1")).toBeUndefined();
  });

  it("isolates managed tokens by account configuration", () => {
    process.env.WECHAT_APPID = "appid-a";
    process.env.WECHAT_APPSECRET = "secret-a";
    const firstScope = getDraftThumbCacheScope({}, "managed-token-a");

    process.env.WECHAT_APPID = "appid-b";
    process.env.WECHAT_APPSECRET = "secret-b";
    const secondScope = getDraftThumbCacheScope({}, "managed-token-b");

    setDraftThumbMediaId(firstScope, "media-2", "thumb-a");

    expect(getDraftThumbMediaId(firstScope, "media-2")).toBe("thumb-a");
    expect(getDraftThumbMediaId(secondScope, "media-2")).toBeUndefined();
  });

  it("expires entries and enforces the configured size limit", () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2030-01-01T00:00:00Z"));
    process.env.WECHAT_MCP_DRAFT_THUMB_CACHE_TTL_MS = "1000";
    process.env.WECHAT_MCP_DRAFT_THUMB_CACHE_MAX_ENTRIES = "1";
    const scope = getDraftThumbCacheScope({ access_token: "token-c" }, "token-c");

    setDraftThumbMediaId(scope, "media-3", "thumb-c");
    vi.advanceTimersByTime(1001);
    expect(getDraftThumbMediaId(scope, "media-3")).toBeUndefined();

    setDraftThumbMediaId(scope, "media-4", "thumb-d");
    vi.advanceTimersByTime(1);
    setDraftThumbMediaId(scope, "media-5", "thumb-e");
    expect(getDraftThumbMediaId(scope, "media-4")).toBeUndefined();
    expect(getDraftThumbMediaId(scope, "media-5")).toBe("thumb-e");
  });
});
