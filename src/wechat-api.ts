import { openAsBlob } from "node:fs";
import { basename } from "node:path";
import { validateUploadFile } from "./file-upload.js";
import { debugLog } from "./debug.js";

const WECHAT_BASE = "https://api.weixin.qq.com";
const DEFAULT_WECHAT_TIMEOUT_MS = 15000;
const MAX_SAFE_RETRIES = 2;

export type WechatApiErrorKind = "timeout" | "network" | "http" | "wechat" | "parse";

export class WechatApiError extends Error {
  readonly kind: WechatApiErrorKind;
  readonly httpStatus?: number;
  readonly errcode?: number;
  readonly retryable: boolean;
  readonly requestId?: string;

  constructor(
    message: string,
    options: {
      kind: WechatApiErrorKind;
      httpStatus?: number;
      errcode?: number;
      retryable?: boolean;
      requestId?: string;
    }
  ) {
    super(message);
    this.name = "WechatApiError";
    this.kind = options.kind;
    this.httpStatus = options.httpStatus;
    this.errcode = options.errcode;
    this.retryable = options.retryable ?? false;
    this.requestId = options.requestId;
  }
}

function getWechatTimeoutMs(): number {
  const raw = process.env.WECHAT_API_TIMEOUT_MS;
  const parsed = raw ? Number.parseInt(raw, 10) : NaN;
  if (Number.isFinite(parsed) && parsed > 0) {
    return parsed;
  }
  return DEFAULT_WECHAT_TIMEOUT_MS;
}

export interface WechatArticle {
  article_type?: "news" | "newspic";
  title: string;
  author?: string;
  digest?: string;
  content: string;
  content_source_url?: string;
  thumb_media_id?: string;
  need_open_comment?: 0 | 1;
  only_fans_can_comment?: 0 | 1;
  /** 图片消息（article_type=newspic）专用：图片列表，最多 20 张，首张为封面。 */
  image_info?: {
    image_list: Array<{ image_media_id: string }>;
  };
}

function isRetryableHttpStatus(status: number): boolean {
  return status === 408 || status === 425 || status === 429 || status >= 500;
}

function wait(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function sanitizeErrorDetail(value: string): string {
  return value.replace(/((?:access_token|secret)=)[^&\s]+/giu, "$1[redacted]");
}

async function wechatFetch<T>(url: string, options?: RequestInit, allowRetry = false): Promise<T> {
  const timeoutMs = getWechatTimeoutMs();

  for (let attempt = 0; attempt <= (allowRetry ? MAX_SAFE_RETRIES : 0); attempt += 1) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    let res: Response;

    try {
      res = await fetch(url, { ...options, signal: controller.signal });
    } catch (error) {
      const isTimeout = error instanceof Error && error.name === "AbortError";
      const apiError = new WechatApiError(
        isTimeout
          ? `WeChat API request timeout after ${timeoutMs}ms`
          : `WeChat API network request failed: ${sanitizeErrorDetail(error instanceof Error ? error.message : String(error))}`,
        { kind: isTimeout ? "timeout" : "network", retryable: true }
      );
      if (allowRetry && apiError.retryable && attempt < MAX_SAFE_RETRIES) {
        debugLog("wechat.retry", { attempt: attempt + 1, reason: apiError.kind });
        await wait(250 * 2 ** attempt);
        continue;
      }
      throw apiError;
    } finally {
      clearTimeout(timer);
    }

    const requestId = res.headers.get("x-request-id") ?? res.headers.get("x-wechat-request-id") ?? undefined;
    let bodyText: string;
    try {
      bodyText = await res.text();
    } catch (error) {
      const apiError = new WechatApiError(
        `WeChat API response body could not be read: ${sanitizeErrorDetail(error instanceof Error ? error.message : String(error))}`,
        { kind: "network", retryable: true, httpStatus: res.status, requestId }
      );
      if (allowRetry && attempt < MAX_SAFE_RETRIES) {
        debugLog("wechat.retry", { attempt: attempt + 1, reason: apiError.kind, http_status: res.status });
        await wait(250 * 2 ** attempt);
        continue;
      }
      throw apiError;
    }
    let data: (T & { errcode?: number; errmsg?: string }) | undefined;
    try {
      data = JSON.parse(bodyText) as T & { errcode?: number; errmsg?: string };
    } catch {
      const apiError = new WechatApiError(
        res.ok ? "WeChat API returned invalid JSON." : `WeChat API HTTP error ${res.status}: ${res.statusText}`,
        {
          kind: res.ok ? "parse" : "http",
          httpStatus: res.status,
          retryable: !res.ok && isRetryableHttpStatus(res.status),
          requestId
        }
      );
      if (allowRetry && apiError.retryable && attempt < MAX_SAFE_RETRIES) {
        debugLog("wechat.retry", { attempt: attempt + 1, reason: apiError.kind, http_status: res.status });
        await wait(250 * 2 ** attempt);
        continue;
      }
      throw apiError;
    }

    if (!res.ok) {
      const apiError = new WechatApiError(`WeChat API HTTP error ${res.status}: ${res.statusText}`, {
        kind: "http",
        httpStatus: res.status,
        retryable: isRetryableHttpStatus(res.status),
        requestId
      });
      if (allowRetry && apiError.retryable && attempt < MAX_SAFE_RETRIES) {
        debugLog("wechat.retry", { attempt: attempt + 1, reason: apiError.kind, http_status: res.status });
        await wait(250 * 2 ** attempt);
        continue;
      }
      throw apiError;
    }

    if (typeof data.errcode === "number" && data.errcode !== 0) {
      throw new WechatApiError(`WeChat API error ${data.errcode}: ${data.errmsg ?? "unknown"}`, {
        kind: "wechat",
        errcode: data.errcode,
        requestId,
        retryable: false
      });
    }
    return data as T;
  }

  throw new WechatApiError("WeChat API request failed after retries.", { kind: "network", retryable: false });
}

export async function getAccessToken(appid: string, secret: string): Promise<{ access_token: string; expires_in: number }> {
  const url = `${WECHAT_BASE}/cgi-bin/token?grant_type=client_credential&appid=${encodeURIComponent(appid)}&secret=${encodeURIComponent(secret)}`;
  return wechatFetch(url, undefined, true);
}

export async function draftAdd(accessToken: string, articles: WechatArticle[]): Promise<{ media_id: string }> {
  const url = `${WECHAT_BASE}/cgi-bin/draft/add?access_token=${encodeURIComponent(accessToken)}`;
  return wechatFetch(url, {
    method: "POST",
    headers: { "Content-Type": "application/json; charset=utf-8" },
    body: JSON.stringify({ articles })
  });
}

export async function draftUpdate(accessToken: string, mediaId: string, index: number, article: WechatArticle): Promise<{ errcode: number; errmsg: string }> {
  const url = `${WECHAT_BASE}/cgi-bin/draft/update?access_token=${encodeURIComponent(accessToken)}`;
  return wechatFetch(url, {
    method: "POST",
    headers: { "Content-Type": "application/json; charset=utf-8" },
    body: JSON.stringify({ media_id: mediaId, index, articles: article })
  });
}

export interface DraftNewsItem {
  article_type: "news" | "newspic";
  title: string;
  author: string;
  digest: string;
  content: string;
  content_source_url: string;
  thumb_media_id: string;
  need_open_comment: number;
  only_fans_can_comment: number;
  url: string;
}

export interface DraftItem {
  media_id: string;
  content: { news_item: DraftNewsItem[] };
  update_time: number;
}

export interface DraftBatchGetResult {
  total_count: number;
  item_count: number;
  item: DraftItem[];
}

export async function draftBatchGet(accessToken: string, offset: number, count: number, noContent?: 0 | 1): Promise<DraftBatchGetResult> {
  const url = `${WECHAT_BASE}/cgi-bin/draft/batchget?access_token=${encodeURIComponent(accessToken)}`;
  return wechatFetch(url, {
    method: "POST",
    headers: { "Content-Type": "application/json; charset=utf-8" },
    body: JSON.stringify({ offset, count, no_content: noContent ?? 0 })
  }, true);
}

export async function uploadImage(accessToken: string, filePath: string): Promise<{ url: string }> {
  const url = `${WECHAT_BASE}/cgi-bin/media/uploadimg?access_token=${encodeURIComponent(accessToken)}`;
  const fileInfo = await validateUploadFile(filePath, "inline-image");
  const fileBlob = await openAsBlob(filePath, { type: fileInfo.mimeType });
  const form = new FormData();
  form.append("media", fileBlob, basename(filePath));
  return wechatFetch(url, { method: "POST", body: form });
}

export type PermanentMaterialType = "image" | "voice" | "video" | "thumb";

export interface MaterialDescription {
  title?: string;
  introduction?: string;
}

export interface AddMaterialResult {
  media_id: string;
  url?: string;
}

export async function addMaterial(
  accessToken: string,
  type: PermanentMaterialType,
  filePath: string,
  description?: MaterialDescription
): Promise<AddMaterialResult> {
  const url = `${WECHAT_BASE}/cgi-bin/material/add_material?access_token=${encodeURIComponent(accessToken)}&type=${encodeURIComponent(type)}`;
  const fileInfo = await validateUploadFile(filePath, type);
  const fileBlob = await openAsBlob(filePath, { type: fileInfo.mimeType });
  const form = new FormData();
  form.append("media", fileBlob, basename(filePath));

  if (type === "video" && description) {
    form.append("description", JSON.stringify(description));
  }

  return wechatFetch(url, { method: "POST", body: form });
}

export async function draftDelete(accessToken: string, mediaId: string): Promise<{ errcode: number; errmsg: string }> {
  const url = `${WECHAT_BASE}/cgi-bin/draft/delete?access_token=${encodeURIComponent(accessToken)}`;
  return wechatFetch(url, {
    method: "POST",
    headers: { "Content-Type": "application/json; charset=utf-8" },
    body: JSON.stringify({ media_id: mediaId })
  });
}
