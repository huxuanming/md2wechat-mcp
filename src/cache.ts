import { randomUUID } from "node:crypto";
import { chmodSync, existsSync, mkdirSync, readdirSync, renameSync, statSync, unlinkSync, writeFileSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import { resolve, join } from "node:path";

const DEFAULT_CACHE_MAX_FILES = 100;
const DEFAULT_CACHE_MAX_AGE_MS = 7 * 24 * 60 * 60 * 1000;
const CACHE_FILE_PATTERN = /^wechat-.*\.html$/u;
const CACHE_TEMP_FILE_PATTERN = /^wechat-.*\.html\.[0-9a-f-]+\.tmp$/u;

function readPositiveIntegerEnv(name: string, fallback: number): number {
  const raw = process.env[name];
  const parsed = raw ? Number.parseInt(raw, 10) : NaN;
  return Number.isFinite(parsed) && parsed > 0 ? parsed : fallback;
}

function ensureWritableDirectory(path: string): string | null {
  try {
    mkdirSync(path, { recursive: true, mode: 0o700 });
    chmodSync(path, 0o700);
    return path;
  } catch {
    return null;
  }
}

export function ensureCacheDir(cwd?: string): string {
  const baseDir = cwd ?? process.cwd();
  const configuredCacheDir = process.env.WECHAT_MCP_CACHE_DIR?.trim();
  if (configuredCacheDir) {
    const candidate = resolve(configuredCacheDir);
    if (ensureWritableDirectory(candidate)) {
      return candidate;
    }
    throw new Error(`WECHAT_MCP_CACHE_DIR is not writable: ${candidate}`);
  }

  const xdgCache = process.env.XDG_CACHE_HOME;
  const candidates = [
    join(baseDir, ".cache", "wechat-mcp"),
    baseDir !== process.cwd() ? join(process.cwd(), ".cache", "wechat-mcp") : undefined,
    xdgCache ? join(resolve(xdgCache), "wechat-mcp") : undefined,
    process.platform === "darwin" ? join(homedir(), "Library", "Caches", "wechat-mcp") : join(homedir(), ".cache", "wechat-mcp"),
    join(tmpdir(), "wechat-mcp")
  ];

  for (const raw of candidates) {
    if (!raw) {
      continue;
    }
    const candidate = resolve(raw);
    const writable = ensureWritableDirectory(candidate);
    if (writable) {
      return writable;
    }
  }

  throw new Error("Failed to create cache directory.");
}

type CacheEntry = { path: string; mtimeMs: number };

export function pruneHtmlCache(cacheDir: string, now = Date.now()): void {
  const maxFiles = readPositiveIntegerEnv("WECHAT_MCP_CACHE_MAX_FILES", DEFAULT_CACHE_MAX_FILES);
  const maxAgeMs = readPositiveIntegerEnv("WECHAT_MCP_CACHE_MAX_AGE_MS", DEFAULT_CACHE_MAX_AGE_MS);
  const cutoff = now - maxAgeMs;
  const entries: CacheEntry[] = [];

  for (const entry of readdirSync(cacheDir, { withFileTypes: true })) {
    if (!entry.isFile() || (!CACHE_FILE_PATTERN.test(entry.name) && !CACHE_TEMP_FILE_PATTERN.test(entry.name))) {
      continue;
    }
    const filePath = join(cacheDir, entry.name);
    try {
      const stats = statSync(filePath);
      if (CACHE_TEMP_FILE_PATTERN.test(entry.name)) {
        if (stats.mtimeMs < cutoff) {
          unlinkSync(filePath);
        }
        continue;
      }
      if (stats.mtimeMs < cutoff) {
        unlinkSync(filePath);
        continue;
      }
      entries.push({ path: filePath, mtimeMs: stats.mtimeMs });
    } catch {
      // A concurrent cleanup or user deletion should not fail a new conversion.
    }
  }

  entries.sort((a, b) => b.mtimeMs - a.mtimeMs);
  for (const entry of entries.slice(maxFiles)) {
    try {
      unlinkSync(entry.path);
    } catch {
      // Best effort cleanup. The current conversion can still succeed.
    }
  }
}

export function saveHtmlCache(html: string, cwd?: string, cacheDir?: string): string {
  const requestedDir = cacheDir ? resolve(cacheDir) : ensureCacheDir(cwd);
  const finalDir = ensureWritableDirectory(requestedDir);
  if (!finalDir) {
    throw new Error(`Cache directory is not writable: ${requestedDir}`);
  }

  pruneHtmlCache(finalDir);

  const filePath = join(finalDir, `wechat-${Date.now()}-${randomUUID()}.html`);
  const tempPath = `${filePath}.${randomUUID()}.tmp`;
  try {
    writeFileSync(tempPath, html, { encoding: "utf8", flag: "wx", mode: 0o600 });
    renameSync(tempPath, filePath);
  } finally {
    if (existsSync(tempPath)) {
      try {
        unlinkSync(tempPath);
      } catch {
        // Ignore cleanup failures after a successful rename.
      }
    }
  }

  pruneHtmlCache(finalDir);
  return filePath;
}
