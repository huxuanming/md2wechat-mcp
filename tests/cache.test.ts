import { existsSync, mkdtempSync, readdirSync, rmSync, statSync, utimesSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { ensureCacheDir, saveHtmlCache } from "../src/cache.js";

const touched: string[] = [];

afterEach(() => {
  delete process.env.WECHAT_MCP_CACHE_DIR;
  delete process.env.WECHAT_MCP_CACHE_MAX_FILES;
  delete process.env.WECHAT_MCP_CACHE_MAX_AGE_MS;
  for (const p of touched.splice(0, touched.length)) {
    rmSync(p, { recursive: true, force: true });
  }
});

describe("ensureCacheDir", () => {
  it("prefers WECHAT_MCP_CACHE_DIR when available", () => {
    const custom = mkdtempSync(join(tmpdir(), "wechat-mcp-custom-"));
    touched.push(custom);
    process.env.WECHAT_MCP_CACHE_DIR = custom;

    const dir = ensureCacheDir();
    expect(dir).toBe(custom);
  });

  it("falls back to cwd .cache/wechat-mcp", () => {
    const cwd = mkdtempSync(join(tmpdir(), "wechat-mcp-cwd-"));
    touched.push(cwd);

    const dir = ensureCacheDir(cwd);
    expect(dir).toBe(join(cwd, ".cache", "wechat-mcp"));
  });

  it("creates unique cache files even within same second", () => {
    const cwd = mkdtempSync(join(tmpdir(), "wechat-mcp-save-"));
    touched.push(cwd);

    const first = saveHtmlCache("<article>one</article>", cwd);
    const second = saveHtmlCache("<article>two</article>", cwd);

    expect(first).not.toBe(second);
    expect(existsSync(first)).toBe(true);
    expect(existsSync(second)).toBe(true);
  });

  it("keeps cache files private and prunes old files", () => {
    const custom = mkdtempSync(join(tmpdir(), "wechat-mcp-retention-"));
    touched.push(custom);
    process.env.WECHAT_MCP_CACHE_DIR = custom;
    process.env.WECHAT_MCP_CACHE_MAX_FILES = "1";
    process.env.WECHAT_MCP_CACHE_MAX_AGE_MS = "1000";

    const oldPath = join(custom, "wechat-old.html");
    writeFileSync(oldPath, "old", "utf8");
    const oldTime = new Date(Date.now() - 10_000);
    utimesSync(oldPath, oldTime, oldTime);

    const currentPath = saveHtmlCache("<article>current</article>");
    const cacheFiles = readdirSync(custom).filter((name) => name.endsWith(".html"));

    expect(cacheFiles).toHaveLength(1);
    expect(currentPath.startsWith(custom)).toBe(true);
    expect(existsSync(oldPath)).toBe(false);
    expect(statSync(currentPath).mode & 0o777).toBe(0o600);
  });

  it("removes stale temporary files left by an interrupted write", () => {
    const custom = mkdtempSync(join(tmpdir(), "wechat-mcp-temp-cleanup-"));
    touched.push(custom);
    process.env.WECHAT_MCP_CACHE_DIR = custom;
    process.env.WECHAT_MCP_CACHE_MAX_AGE_MS = "1000";

    const staleTemp = join(custom, "wechat-interrupted.html.123e4567-e89b-12d3-a456-426614174000.tmp");
    writeFileSync(staleTemp, "partial", "utf8");
    const oldTime = new Date(Date.now() - 10_000);
    utimesSync(staleTemp, oldTime, oldTime);

    saveHtmlCache("<article>current</article>");

    expect(existsSync(staleTemp)).toBe(false);
  });
});
