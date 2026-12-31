import { getAccessToken } from "./wechat-api.js";
import { debugLog } from "./debug.js";

const TOKEN_REFRESH_SKEW_MS = 5 * 60 * 1000;

type CachedToken = {
  value: string;
  appId: string;
  secretFingerprint: string;
  expiresAt: number;
  expiresIn: number;
};

let cachedToken: CachedToken | undefined;
let pendingRequest: { appId: string; secretFingerprint: string; promise: Promise<CachedToken> } | undefined;

function readCredentials(): { appId: string; secret: string } {
  const appId = process.env.WECHAT_APPID?.trim();
  const secret = process.env.WECHAT_APPSECRET?.trim();

  if (!appId) {
    throw new Error("Environment variable WECHAT_APPID is not set.");
  }
  if (!secret) {
    throw new Error("Environment variable WECHAT_APPSECRET is not set.");
  }

  return { appId, secret };
}

function fingerprintSecret(secret: string): string {
  let hash = 2166136261;
  for (let index = 0; index < secret.length; index += 1) {
    hash ^= secret.charCodeAt(index);
    hash = Math.imul(hash, 16777619);
  }
  return `${hash >>> 0}`;
}

function isUsableToken(token: CachedToken, appId: string, secretFingerprint: string, now = Date.now()): boolean {
  return token.appId === appId && token.secretFingerprint === secretFingerprint && token.expiresAt > now + TOKEN_REFRESH_SKEW_MS;
}

async function requestToken(appId: string, secret: string, secretFingerprint: string): Promise<CachedToken> {
  const result = await getAccessToken(appId, secret);
  if (!result.access_token || !Number.isFinite(result.expires_in) || result.expires_in <= 0) {
    throw new Error("WeChat API returned an invalid access token response.");
  }

  return {
    value: result.access_token,
    appId,
    secretFingerprint,
    expiresIn: result.expires_in,
    expiresAt: Date.now() + result.expires_in * 1000
  };
}

export async function getManagedAccessToken(): Promise<{ access_token: string; expires_in: number; cached: boolean }> {
  const { appId, secret } = readCredentials();
  const secretFingerprint = fingerprintSecret(secret);

  if (cachedToken && isUsableToken(cachedToken, appId, secretFingerprint)) {
    debugLog("token.cache", { hit: true });
    return {
      access_token: cachedToken.value,
      expires_in: Math.max(0, Math.ceil((cachedToken.expiresAt - Date.now()) / 1000)),
      cached: true
    };
  }

  if (!pendingRequest || pendingRequest.appId !== appId || pendingRequest.secretFingerprint !== secretFingerprint) {
    debugLog("token.cache", { hit: false, deduplicated: false });
    const promise = requestToken(appId, secret, secretFingerprint).then((token) => {
      const currentAppId = process.env.WECHAT_APPID?.trim();
      const currentSecret = process.env.WECHAT_APPSECRET?.trim();
      if (currentAppId === appId && currentSecret && fingerprintSecret(currentSecret) === secretFingerprint) {
        cachedToken = token;
      }
      return token;
    });
    pendingRequest = { appId, secretFingerprint, promise };
  } else {
    debugLog("token.cache", { hit: false, deduplicated: true });
  }
  const request = pendingRequest.promise;

  try {
    const token = await request;
    return { access_token: token.value, expires_in: token.expiresIn, cached: false };
  } finally {
    if (pendingRequest?.promise === request) {
      pendingRequest = undefined;
    }
  }
}

export function invalidateManagedAccessToken(accessToken?: string): void {
  if (!cachedToken || !accessToken || cachedToken.value === accessToken) {
    cachedToken = undefined;
  }
}

export function getCachedTokenStatus(): { configured: boolean; cached: boolean; expires_in?: number } {
  const appId = process.env.WECHAT_APPID?.trim();
  const secret = process.env.WECHAT_APPSECRET?.trim();
  const configured = Boolean(appId && secret);
  if (!configured || !cachedToken || !isUsableToken(cachedToken, appId ?? "", fingerprintSecret(secret ?? ""))) {
    return { configured, cached: false };
  }
  return { configured, cached: true, expires_in: Math.max(0, Math.ceil((cachedToken.expiresAt - Date.now()) / 1000)) };
}
