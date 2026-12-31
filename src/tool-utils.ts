import { extname } from "node:path";
import { THEME_NAMES, type FontSizePreset } from "./themes.js";
import { getManagedAccessToken, invalidateManagedAccessToken } from "./token-manager.js";
import type { ToolResult } from "./tool-types.js";

export function invalidThemeResult(theme: unknown): ToolResult {
  return {
    content: [{ type: "text", text: `Invalid theme: ${String(theme)}. Available: ${[...THEME_NAMES].sort().join(", ")}` }],
    isError: true
  };
}

export const FONT_SIZE_PRESETS: FontSizePreset[] = ["small", "medium", "large"];

export function invalidFontSizePresetResult(preset: unknown): ToolResult {
  return {
    content: [{ type: "text", text: `Invalid font_size_preset: ${String(preset)}. Available: ${FONT_SIZE_PRESETS.join(", ")}` }],
    isError: true
  };
}

export function validateMarkdown(markdown: unknown): markdown is string {
  return typeof markdown === "string" && markdown.trim().length > 0;
}

export function validateMarkdownPath(path: unknown): path is string {
  return typeof path === "string" && path.trim().length > 0;
}

export function validateCachePath(path: unknown): path is string {
  return typeof path === "string" && path.trim().length > 0;
}

export async function resolveAccessToken(args: Record<string, unknown>): Promise<{ accessToken: string } | ToolResult> {
  const explicitToken = typeof args.access_token === "string" ? args.access_token.trim() : "";
  if (explicitToken) {
    return { accessToken: explicitToken };
  }

  try {
    const managed = await getManagedAccessToken();
    return { accessToken: managed.access_token };
  } catch (error) {
    return {
      content: [{ type: "text", text: error instanceof Error ? error.message : String(error) }],
      isError: true
    };
  }
}

export function getFileExtension(inputPath: string): string {
  const cleaned = inputPath.split(/[?#]/)[0] ?? inputPath;
  return extname(cleaned).toLowerCase().replace(".", "");
}

export function isRemoteUrl(url: string): boolean {
  return /^https?:\/\//i.test(url);
}
export function isToolResult(value: unknown): value is ToolResult {
  return typeof value === "object" && value !== null && "content" in value;
}

export function validateArticlePayload(article: unknown): string | undefined {
  if (!article || typeof article !== "object") {
    return "article must be an object.";
  }
  const value = article as Record<string, unknown>;
  const limits: Array<[string, number]> = [
    ["title", 32],
    ["author", 16],
    ["digest", 128],
    ["content", 20000],
    ["content_source_url", 1024]
  ];
  for (const [field, maxLength] of limits) {
    if (value[field] !== undefined && typeof value[field] !== "string") {
      return `${field} must be a string.`;
    }
    if (typeof value[field] === "string" && value[field].length > maxLength) {
      return `${field} must be at most ${maxLength} characters.`;
    }
  }

  if (value.article_type === "newspic") {
    const imageList = (value.image_info as { image_list?: unknown } | undefined)?.image_list;
    if (!Array.isArray(imageList) || imageList.length < 1 || imageList.length > 20) {
      return "article_type=newspic requires image_info.image_list with 1 to 20 items.";
    }
    if (imageList.some((item) => !item || typeof item !== "object" || typeof (item as Record<string, unknown>).image_media_id !== "string")) {
      return "image_info.image_list items require image_media_id strings.";
    }
  }

  return undefined;
}

export function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

export function formatToolError(error: unknown, accessToken?: string): string {
  const isWechatError = typeof error === "object" && error !== null && (error as { name?: unknown }).name === "WechatApiError";
  if (isWechatError) {
    const apiError = error as {
      message: string;
      kind?: string;
      httpStatus?: number;
      errcode?: number;
      requestId?: string;
    };
    if (apiError.errcode === 40001 || apiError.errcode === 40014 || apiError.errcode === 42001) {
      invalidateManagedAccessToken(accessToken);
    }
    const details = [
      apiError.kind,
      apiError.httpStatus ? `HTTP ${apiError.httpStatus}` : undefined,
      apiError.errcode ? `errcode ${apiError.errcode}` : undefined,
      apiError.requestId ? `request ${apiError.requestId}` : undefined
    ].filter(Boolean).join(", ");
    return details ? `${apiError.message} (${details})` : apiError.message;
  }
  return errorMessage(error);
}
