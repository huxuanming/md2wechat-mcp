import { debugLog } from "./debug.js";

const DEFAULT_CACHE_TTL_MS = 24 * 60 * 60 * 1000;
const DEFAULT_CACHE_MAX_ENTRIES = 1000;

type DraftThumbCacheEntry = {
  thumbMediaId: string;
  createdAt: number;
  expiresAt: number;
};

const draftThumbCache = new Map<string, DraftThumbCacheEntry>();

function readPositiveIntegerEnv(name: string, fallback: number): number {
  const raw = process.env[name];
  const parsed = raw ? Number.parseInt(raw, 10) : NaN;
  return Number.isFinite(parsed) && parsed > 0 ? parsed : fallback;
}

function fingerprint(value: string): string {
  let hash = 2166136261;
  for (let index = 0; index < value.length; index += 1) {
    hash ^= value.charCodeAt(index);
    hash = Math.imul(hash, 16777619);
  }
  return `${hash >>> 0}`;
}

export function getDraftThumbCacheScope(args: Record<string, unknown>, accessToken: string): string {
  const explicitToken = typeof args.access_token === "string" && args.access_token.trim();
  if (explicitToken) {
    return `token:${fingerprint(accessToken)}`;
  }

  const appId = process.env.WECHAT_APPID?.trim();
  const secret = process.env.WECHAT_APPSECRET?.trim();
  if (appId && secret) {
    return `account:${fingerprint(`${appId}:${secret}`)}`;
  }

  return `token:${fingerprint(accessToken)}`;
}

function cacheKey(scope: string, mediaId: string): string {
  return `${scope}:${mediaId}`;
}

function pruneExpired(now = Date.now()): void {
  for (const [key, entry] of draftThumbCache) {
    if (entry.expiresAt <= now) {
      draftThumbCache.delete(key);
    }
  }
}

function enforceLimit(): void {
  const maxEntries = readPositiveIntegerEnv("WECHAT_MCP_DRAFT_THUMB_CACHE_MAX_ENTRIES", DEFAULT_CACHE_MAX_ENTRIES);
  while (draftThumbCache.size > maxEntries) {
    const oldest = [...draftThumbCache.entries()].sort(([, a], [, b]) => a.createdAt - b.createdAt)[0];
    if (!oldest) {
      return;
    }
    draftThumbCache.delete(oldest[0]);
  }
}

export function getDraftThumbMediaId(scope: string, mediaId: string): string | undefined {
  pruneExpired();
  const value = draftThumbCache.get(cacheKey(scope, mediaId))?.thumbMediaId;
  debugLog("draft-thumb-cache", { hit: Boolean(value) });
  return value;
}

export function setDraftThumbMediaId(scope: string, mediaId: string, thumbMediaId: string): void {
  const now = Date.now();
  pruneExpired(now);
  const ttl = readPositiveIntegerEnv("WECHAT_MCP_DRAFT_THUMB_CACHE_TTL_MS", DEFAULT_CACHE_TTL_MS);
  draftThumbCache.set(cacheKey(scope, mediaId), {
    thumbMediaId,
    createdAt: now,
    expiresAt: now + ttl
  });
  enforceLimit();
}

export function deleteDraftThumbMediaId(scope: string, mediaId: string): void {
  draftThumbCache.delete(cacheKey(scope, mediaId));
}
