import { parseMarkdown } from "./markdown.js";
import { saveHtmlCache } from "./cache.js";
import { openFileInBrowser } from "./browser.js";
import { THEME_METADATA, THEME_NAMES, THEMES, type FontSizePreset } from "./themes.js";
import { readFile } from "node:fs/promises";
import { basename, dirname, extname, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import {
  draftAdd,
  draftUpdate,
  draftDelete,
  draftBatchGet,
  uploadImage,
  addMaterial,
  type WechatArticle,
  type PermanentMaterialType
} from "./wechat-api.js";
import { getCachedTokenStatus, getManagedAccessToken, invalidateManagedAccessToken } from "./token-manager.js";
import { uploadLocalImages } from "./image-upload.js";
import { MATERIAL_EXTENSION_RULES } from "./file-upload.js";

export type TextContent = { type: "text"; text: string };

export type ToolResult = {
  content: TextContent[];
  isError?: boolean;
  meta?: Record<string, unknown>;
  structuredContent?: Record<string, unknown>;
};

export function listThemesPayload(): {
  themes: Array<{ name: string; display_name: string; description: string }>;
} {
  return {
    themes: THEME_METADATA.map(({ name, display_name, description, category, source }) => ({
      name,
      display_name,
      description: `${description} · ${category} · ${source === "classic" ? "经典主题" : "Publisher 主题包"}`
    }))
  };
}

function invalidThemeResult(theme: unknown): ToolResult {
  return {
    content: [{ type: "text", text: `Invalid theme: ${String(theme)}. Available: ${[...THEME_NAMES].sort().join(", ")}` }],
    isError: true
  };
}

const FONT_SIZE_PRESETS: FontSizePreset[] = ["small", "medium", "large"];

function invalidFontSizePresetResult(preset: unknown): ToolResult {
  return {
    content: [{ type: "text", text: `Invalid font_size_preset: ${String(preset)}. Available: ${FONT_SIZE_PRESETS.join(", ")}` }],
    isError: true
  };
}

function validateMarkdown(markdown: unknown): markdown is string {
  return typeof markdown === "string" && markdown.trim().length > 0;
}

function validateMarkdownPath(path: unknown): path is string {
  return typeof path === "string" && path.trim().length > 0;
}

function validateCachePath(path: unknown): path is string {
  return typeof path === "string" && path.trim().length > 0;
}

async function resolveAccessToken(args: Record<string, unknown>): Promise<{ accessToken: string } | ToolResult> {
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

function getFileExtension(inputPath: string): string {
  const cleaned = inputPath.split(/[?#]/)[0] ?? inputPath;
  return extname(cleaned).toLowerCase().replace(".", "");
}

function isRemoteUrl(url: string): boolean {
  return /^https?:\/\//i.test(url);
}

type MarkdownImageToken = {
  start: number;
  end: number;
  alt: string;
  src: string;
  title?: string;
  titleQuote?: "'" | "\"";
};

function isWhitespace(char: string): boolean {
  return /\s/.test(char);
}

type TextRange = { start: number; end: number };

function mergeRanges(ranges: TextRange[]): TextRange[] {
  if (ranges.length === 0) return [];
  const sorted = [...ranges].sort((a, b) => a.start - b.start);
  const merged: TextRange[] = [sorted[0] as TextRange];
  for (let i = 1; i < sorted.length; i += 1) {
    const current = sorted[i] as TextRange;
    const last = merged[merged.length - 1] as TextRange;
    if (current.start <= last.end) {
      last.end = Math.max(last.end, current.end);
    } else {
      merged.push({ ...current });
    }
  }
  return merged;
}

function computeExcludedRanges(markdown: string): TextRange[] {
  const ranges: TextRange[] = [];
  const lines = markdown.split("\n");
  let offset = 0;
  let inFence = false;
  let fenceChar = "";
  let fenceLen = 0;
  let fenceStart = -1;

  for (const line of lines) {
    const trimmedLeft = line.replace(/^\s{0,3}/, "");
    const fenceMatch = trimmedLeft.match(/^(`{3,}|~{3,})/);
    if (fenceMatch) {
      const marker = fenceMatch[1] as string;
      const markerChar = marker[0] as string;
      const markerLen = marker.length;
      if (!inFence) {
        inFence = true;
        fenceChar = markerChar;
        fenceLen = markerLen;
        fenceStart = offset;
      } else if (markerChar === fenceChar && markerLen >= fenceLen) {
        ranges.push({ start: fenceStart, end: offset + line.length + 1 });
        inFence = false;
        fenceChar = "";
        fenceLen = 0;
        fenceStart = -1;
      }
    }
    offset += line.length + 1;
  }
  if (inFence && fenceStart >= 0) {
    ranges.push({ start: fenceStart, end: markdown.length });
  }

  // inline code spans outside fenced code
  const fenceRanges = mergeRanges(ranges);
  let i = 0;
  let fenceIdx = 0;
  while (i < markdown.length) {
    const activeFence = fenceRanges[fenceIdx];
    if (activeFence && i >= activeFence.start) {
      i = Math.max(i, activeFence.end);
      fenceIdx += 1;
      continue;
    }
    if (markdown[i] !== "`") {
      i += 1;
      continue;
    }

    let runLen = 1;
    while (i + runLen < markdown.length && markdown[i + runLen] === "`") runLen += 1;
    const start = i;
    i += runLen;
    let close = -1;
    while (i < markdown.length) {
      if (markdown[i] !== "`") {
        i += 1;
        continue;
      }
      let closeRun = 1;
      while (i + closeRun < markdown.length && markdown[i + closeRun] === "`") closeRun += 1;
      if (closeRun === runLen) {
        close = i + runLen;
        break;
      }
      i += closeRun;
    }
    if (close > 0) {
      ranges.push({ start, end: close });
      i = close;
    } else {
      i = start + runLen;
    }
  }

  return mergeRanges(ranges);
}

function findRangeAt(ranges: TextRange[], index: number): TextRange | undefined {
  let left = 0;
  let right = ranges.length - 1;
  while (left <= right) {
    const mid = Math.floor((left + right) / 2);
    const range = ranges[mid] as TextRange;
    if (index < range.start) right = mid - 1;
    else if (index >= range.end) left = mid + 1;
    else return range;
  }
  return undefined;
}

function readEscapedChar(input: string, cursor: number, escapable: Set<string>): { value: string; next: number } | undefined {
  if (input[cursor] !== "\\" || cursor + 1 >= input.length) return undefined;
  const nextChar = input[cursor + 1] as string;
  if (!escapable.has(nextChar)) return undefined;
  return { value: nextChar, next: cursor + 2 };
}

function escapeForQuotedTitle(value: string, quote: "'" | "\""): string {
  const escapedSlash = value.replaceAll("\\", "\\\\");
  return escapedSlash.replaceAll(quote, `\\${quote}`);
}

function parseMarkdownImageTokens(markdown: string): MarkdownImageToken[] {
  const tokens: MarkdownImageToken[] = [];
  const excludedRanges = computeExcludedRanges(markdown);

  let i = 0;
  while (i < markdown.length) {
    const blocked = findRangeAt(excludedRanges, i);
    if (blocked) {
      i = blocked.end;
      continue;
    }
    if (markdown[i] !== "!" || markdown[i + 1] !== "[") {
      i += 1;
      continue;
    }
    const start = i;
    let cursor = i + 2;

    let alt = "";
    let altClosed = false;
    while (cursor < markdown.length) {
      const c = markdown[cursor];
      const escaped = readEscapedChar(markdown, cursor, new Set(["\\", "]", "[", "(", ")", "\"", "'"]));
      if (escaped) {
        alt += escaped.value;
        cursor = escaped.next;
        continue;
      }
      if (c === "]") {
        altClosed = true;
        cursor += 1;
        break;
      }
      alt += c;
      cursor += 1;
    }
    if (!altClosed || markdown[cursor] !== "(") {
      i += 1;
      continue;
    }
    cursor += 1;

    while (cursor < markdown.length && isWhitespace(markdown[cursor])) cursor += 1;

    let src = "";
    if (markdown[cursor] === "<") {
      cursor += 1;
      while (cursor < markdown.length) {
        const c = markdown[cursor];
        const escaped = readEscapedChar(markdown, cursor, new Set(["\\", ">", "<", "(", ")", "\"", "'", " "]));
        if (escaped) {
          src += escaped.value;
          cursor = escaped.next;
          continue;
        }
        if (c === ">") {
          cursor += 1;
          break;
        }
        src += c;
        cursor += 1;
      }
    } else {
      let depth = 0;
      while (cursor < markdown.length) {
        const c = markdown[cursor];
        const escaped = readEscapedChar(markdown, cursor, new Set(["\\", "(", ")", " "]));
        if (escaped) {
          src += escaped.value;
          cursor = escaped.next;
          continue;
        }
        if (c === "(") {
          depth += 1;
          src += c;
          cursor += 1;
          continue;
        }
        if (c === ")") {
          if (depth === 0) break;
          depth -= 1;
          src += c;
          cursor += 1;
          continue;
        }
        if (isWhitespace(c) && depth === 0) break;
        src += c;
        cursor += 1;
      }
    }

    while (cursor < markdown.length && isWhitespace(markdown[cursor])) cursor += 1;

    let title: string | undefined;
    let titleQuote: "'" | "\"" | undefined;
    if (markdown[cursor] === "\"" || markdown[cursor] === "'") {
      titleQuote = markdown[cursor] as "'" | "\"";
      cursor += 1;
      let titleText = "";
      while (cursor < markdown.length) {
        const c = markdown[cursor];
        const escaped = readEscapedChar(markdown, cursor, new Set(["\\", "\"", "'"]));
        if (escaped) {
          titleText += escaped.value;
          cursor = escaped.next;
          continue;
        }
        if (c === titleQuote) {
          cursor += 1;
          break;
        }
        titleText += c;
        cursor += 1;
      }
      title = titleText;
      while (cursor < markdown.length && isWhitespace(markdown[cursor])) cursor += 1;
    }

    if (markdown[cursor] !== ")" || !src) {
      i += 1;
      continue;
    }

    tokens.push({ start, end: cursor + 1, alt, src, title, titleQuote });
    i = cursor + 1;
  }
  return tokens;
}

function replaceMarkdownImageSources(markdown: string, srcMap: Map<string, string>): string {
  const tokens = parseMarkdownImageTokens(markdown);
  if (tokens.length === 0) return markdown;

  let out = "";
  let last = 0;

  for (const token of tokens) {
    out += markdown.slice(last, token.start);
    const mapped = srcMap.get(token.src);
    if (!mapped) {
      out += markdown.slice(token.start, token.end);
      last = token.end;
      continue;
    }
    const quote = token.titleQuote ?? "\"";
    const titlePart = token.title ? ` ${quote}${escapeForQuotedTitle(token.title, quote)}${quote}` : "";
    out += `![${token.alt}](${mapped}${titlePart})`;
    last = token.end;
  }

  out += markdown.slice(last);
  return out;
}

export function rewriteLocalMarkdownImageSources(markdown: string, baseDir: string): string {
  const rewritten = new Map<string, string>();

  for (const token of parseMarkdownImageTokens(markdown)) {
    const rawPath = token.src.trim();
    if (!rawPath || isRemoteUrl(rawPath) || /^data:/iu.test(rawPath) || rewritten.has(rawPath)) {
      continue;
    }
    const absPath = rawPath.startsWith("/") ? rawPath : resolve(baseDir, rawPath);
    rewritten.set(rawPath, pathToFileURL(absPath).href);
  }

  return replaceMarkdownImageSources(markdown, rewritten);
}

async function uploadLocalImageSourcesInHtml(
  html: string,
  accessToken: string,
  baseDir: string
): Promise<{ html: string; uploadedCount: number }> {
  const imgTags = [...html.matchAll(/<img\b[^>]*\bsrc\s*=\s*(?:"[^"]*"|'[^']*'|[^\s"'=<>`]+)[^>]*>/giu)];
  if (imgTags.length === 0) {
    return { html, uploadedCount: 0 };
  }

  const replacements = new Map<string, string>();
  const sourceAttributes = new Map<string, string>();
  const tasks: Array<{ key: string; filePath: string }> = [];
  for (const match of imgTags) {
    const imgTag = match[0];
    if (sourceAttributes.has(imgTag)) {
      continue;
    }
    const srcMatch = imgTag.match(/src\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'=<>`]+))/iu);
    if (!srcMatch) {
      continue;
    }
    const rawSrc = srcMatch?.[1] ?? srcMatch?.[2] ?? srcMatch?.[3];
    if (!rawSrc) {
      continue;
    }
    const normalizedSrc = rawSrc.trim();
    if (!normalizedSrc || isRemoteUrl(normalizedSrc) || /^data:/iu.test(normalizedSrc)) {
      continue;
    }

    const absPath = normalizedSrc.startsWith("/") ? normalizedSrc : resolve(baseDir, normalizedSrc);
    sourceAttributes.set(imgTag, srcMatch[0]);
    tasks.push({ key: normalizedSrc, filePath: absPath });
  }

  const uploaded = await uploadLocalImages(tasks, async (filePath) => (await uploadImage(accessToken, filePath)).url);
  if (uploaded.errors.length > 0) {
    throw new Error(`Image upload failed:\n${uploaded.errors.map((error) => `${error.key}: ${error.message}`).join("\n")}`);
  }

  for (const [imgTag, sourceAttribute] of sourceAttributes) {
    const normalizedSrc = imgTag.match(/src\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'=<>`]+))/iu);
    const rawSrc = normalizedSrc?.[1] ?? normalizedSrc?.[2] ?? normalizedSrc?.[3];
    const url = rawSrc ? uploaded.urls.get(rawSrc.trim()) : undefined;
    if (url) {
      replacements.set(imgTag, imgTag.replace(sourceAttribute, `src="${url}"`));
    }
  }

  let rewrittenHtml = html;
  for (const [before, after] of replacements) {
    rewrittenHtml = rewrittenHtml.split(before).join(after);
  }

  return { html: rewrittenHtml, uploadedCount: uploaded.urls.size };
}

function removeLeadingHtmlH1(html: string): string {
  // Handle two common shapes:
  // 1) HTML starts directly with <h1>...</h1>
  // 2) HTML starts with a wrapper (e.g. <article ...>) and then leading <h1>...</h1>
  let cleaned = html.replace(/^\s*<h1\b[^>]*>[\s\S]*?<\/h1>\s*/iu, "");
  cleaned = cleaned.replace(/(^\s*<article\b[^>]*>\s*)<h1\b[^>]*>[\s\S]*?<\/h1>\s*/iu, "$1");
  return cleaned;
}

function removeMarkdownSlice(markdown: string, start: number, end: number): string {
  const removed = `${markdown.slice(0, start)}${markdown.slice(end)}`;
  return removed.replace(/\n{3,}/g, "\n\n");
}

function removeLeadingAtxH1(markdown: string): string {
  const normalized = markdown.replace(/^\uFEFF/, "").replaceAll("\r\n", "\n");
  const lines = normalized.split("\n");

  let index = 0;
  while (index < lines.length && !lines[index]?.trim()) {
    index += 1;
  }

  if (lines[index]?.trim() === "---") {
    index += 1;
    while (index < lines.length && lines[index]?.trim() !== "---") {
      index += 1;
    }
    if (index < lines.length) {
      index += 1;
    }
  }

  while (index < lines.length && !lines[index]?.trim()) {
    index += 1;
  }

  const line = lines[index];
  if (!line || !/^\s{0,3}#\s+(.+?)\s*#*\s*$/u.test(line)) {
    return markdown;
  }

  lines.splice(index, 1);
  while (index < lines.length && !lines[index]?.trim()) {
    lines.splice(index, 1);
  }

  return lines.join("\n");
}

function extractLeadingAtxH1(markdown: string): string | undefined {
  const normalized = markdown.replace(/^\uFEFF/, "").replaceAll("\r\n", "\n");
  const lines = normalized.split("\n");

  let index = 0;
  while (index < lines.length && !lines[index]?.trim()) {
    index += 1;
  }

  if (lines[index]?.trim() === "---") {
    index += 1;
    while (index < lines.length && lines[index]?.trim() !== "---") {
      index += 1;
    }
    if (index < lines.length) {
      index += 1;
    }
  }

  while (index < lines.length && !lines[index]?.trim()) {
    index += 1;
  }

  const line = lines[index];
  const match = line?.match(/^\s{0,3}#\s+(.+?)\s*#*\s*$/u);
  return match?.[1]?.trim() || undefined;
}

function inferArticleTitle(
  rawArticleTitle: unknown,
  markdown: string,
  markdownPath?: string
): string | undefined {
  if (typeof rawArticleTitle === "string" && rawArticleTitle.trim()) {
    return rawArticleTitle.trim();
  }

  const headingTitle = extractLeadingAtxH1(markdown);
  if (headingTitle) {
    return headingTitle;
  }

  if (typeof markdownPath === "string" && markdownPath.trim()) {
    const base = basename(markdownPath.trim(), extname(markdownPath.trim())).trim();
    if (base) {
      return base;
    }
  }

  return undefined;
}

async function resolveMarkdownSource(args: Record<string, unknown>): Promise<{ markdown: string; markdownPath?: string } | ToolResult> {
  const directMarkdown = args.markdown;
  const markdownPath = args.markdown_path;

  if (directMarkdown !== undefined) {
    if (!validateMarkdown(directMarkdown)) {
      return {
        content: [{ type: "text", text: "markdown must be a non-empty string when provided." }],
        isError: true
      };
    }
    return { markdown: directMarkdown, markdownPath: typeof markdownPath === "string" ? markdownPath : undefined };
  }

  if (validateMarkdownPath(markdownPath)) {
    try {
      const markdown = await readFile(markdownPath, "utf8");
      if (!validateMarkdown(markdown)) {
        return {
          content: [{ type: "text", text: "markdown_path points to an empty markdown file." }],
          isError: true
        };
      }
      return { markdown, markdownPath };
    } catch (error) {
      return {
        content: [{ type: "text", text: `Failed to read markdown_path: ${errorMessage(error)}` }],
        isError: true
      };
    }
  }

  return {
    content: [{ type: "text", text: "Provide one markdown source: markdown or markdown_path." }],
    isError: true
  };
}

function isToolResult(value: unknown): value is ToolResult {
  return typeof value === "object" && value !== null && "content" in value;
}

const PERMANENT_MATERIAL_TYPES: PermanentMaterialType[] = ["image", "voice", "video", "thumb"];
const draftThumbCache = new Map<string, string>();

function validateArticlePayload(article: unknown): string | undefined {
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

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

function formatToolError(error: unknown, accessToken?: string): string {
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

export async function handleToolCall(name: string, args: Record<string, unknown>): Promise<ToolResult> {
  if (name === "list_wechat_themes") {
    const payload = listThemesPayload();
    return {
      content: [{ type: "text", text: JSON.stringify(payload, null, 2) }],
      structuredContent: payload
    };
  }

  if (name === "convert_markdown_to_wechat_html") {
    const directMarkdown = args.markdown;
    const markdownPath = args.markdown_path;

    let markdown: string | undefined;
    if (directMarkdown !== undefined) {
      if (!validateMarkdown(directMarkdown)) {
        return {
          content: [{ type: "text", text: "markdown must be a non-empty string when provided." }],
          isError: true
        };
      }
      markdown = directMarkdown;
    } else if (validateMarkdownPath(markdownPath)) {
      try {
        markdown = await readFile(markdownPath, "utf8");
      } catch (error) {
        return {
          content: [{ type: "text", text: `Failed to read markdown_path: ${errorMessage(error)}` }],
          isError: true
        };
      }
      if (!validateMarkdown(markdown)) {
        return {
          content: [{ type: "text", text: "markdown_path points to an empty markdown file." }],
          isError: true
        };
      }
    }

    if (!validateMarkdown(markdown)) {
      return {
        content: [{ type: "text", text: "Provide one markdown source: markdown or markdown_path." }],
        isError: true
      };
    }

    markdown = removeLeadingAtxH1(markdown);

    const theme = args.theme ?? "default";
    if (typeof theme !== "string" || !(theme in THEMES)) {
      return invalidThemeResult(theme);
    }
    const fontSizePresetArg = args.font_size_preset ?? "medium";
    if (typeof fontSizePresetArg !== "string" || !FONT_SIZE_PRESETS.includes(fontSizePresetArg as FontSizePreset)) {
      return invalidFontSizePresetResult(fontSizePresetArg);
    }
    const fontSizePreset = fontSizePresetArg as FontSizePreset;

    const accessToken = typeof args.access_token === "string" ? args.access_token.trim() : undefined;

    const baseDir = typeof markdownPath === "string" ? dirname(markdownPath) : process.cwd();

    // Upload local images if access_token is provided
    if (accessToken) {
      const imageTokens = parseMarkdownImageTokens(markdown);
      const imageTasks = imageTokens
        .filter((token) => token.src && !isRemoteUrl(token.src) && !/^data:/iu.test(token.src))
        .map((token) => ({
          key: token.src,
          filePath: token.src.startsWith("/") ? token.src : resolve(baseDir, token.src)
        }));
      const uploaded = await uploadLocalImages(imageTasks, async (filePath) => (await uploadImage(accessToken, filePath)).url);
      markdown = replaceMarkdownImageSources(markdown, uploaded.urls);

      if (uploaded.errors.length > 0) {
        return {
          content: [{ type: "text", text: `Image upload failed:\n${uploaded.errors.map((error) => `${error.key}: ${error.message}`).join("\n")}` }],
          isError: true
        };
      }
    } else {
      markdown = rewriteLocalMarkdownImageSources(markdown, baseDir);
    }

    // MCP conversion intentionally does not inject a separate in-body title.
    // Article title should come from Markdown H1 parsing and/or draft metadata.
    const html = parseMarkdown(markdown, theme, undefined, fontSizePreset);
    const savedPath = saveHtmlCache(html);

    const visibleMetaLines = [`cacheHtmlPath=${savedPath}`];

    return {
      content: [
        { type: "text", text: html },
        { type: "text", text: visibleMetaLines.join("\n") }
      ],
      meta: { cacheHtmlPath: savedPath },
      structuredContent: { html, cacheHtmlPath: savedPath }
    };
  }

  if (name === "open_wechat_html_in_browser") {
    const cacheHtmlPath = args.cacheHtmlPath;
    if (!validateCachePath(cacheHtmlPath)) {
      return {
        content: [{ type: "text", text: "cacheHtmlPath is required and must be a non-empty string." }],
        isError: true
      };
    }
    const openedPath = cacheHtmlPath;

    try {
      await openFileInBrowser(openedPath);
    } catch (error) {
      return {
        content: [{ type: "text", text: `Browser open failed: ${errorMessage(error)}` }],
        isError: true,
        meta: { cacheHtmlPath: openedPath }
      };
    }

    return {
      content: [
        {
          type: "text",
          text: JSON.stringify({ ok: true, opened: true, cacheHtmlPath: openedPath })
        }
      ],
      meta: { cacheHtmlPath: openedPath },
      structuredContent: { ok: true, opened: true, cacheHtmlPath: openedPath }
    };
  }

  if (name === "wechat_get_access_token") {
    try {
      const result = await getManagedAccessToken();
      const includeToken = args.include_token === true;
      const payload = includeToken
        ? result
        : {
            ...getCachedTokenStatus(),
            expires_in: result.expires_in,
            cached: result.cached
          };
      return { content: [{ type: "text", text: JSON.stringify(payload, null, 2) }], structuredContent: payload };
    } catch (error) {
      return { content: [{ type: "text", text: error instanceof Error ? error.message : String(error) }], isError: true };
    }
  }

  if (name === "wechat_draft_add") {
    const accessTokenResult = await resolveAccessToken(args);
    if (isToolResult(accessTokenResult)) {
      return accessTokenResult;
    }
    const { accessToken } = accessTokenResult;
    const articles = args.articles;
    if (!Array.isArray(articles) || articles.length === 0) {
      return { content: [{ type: "text", text: "articles must be a non-empty array." }], isError: true };
    }
    const invalidArticle = articles.map((article) => validateArticlePayload(article)).find((message): message is string => Boolean(message));
    if (invalidArticle) {
      return {
        content: [{ type: "text", text: invalidArticle }],
        isError: true
      };
    }
    try {
      const result = await draftAdd(accessToken, articles as WechatArticle[]);
      if (articles.length === 1) {
        const thumbMediaId = (articles[0] as Record<string, unknown>).thumb_media_id;
        if (typeof thumbMediaId === "string" && thumbMediaId) {
          draftThumbCache.set(result.media_id, thumbMediaId);
        }
      }
      return { content: [{ type: "text", text: JSON.stringify(result, null, 2) }], structuredContent: result };
    } catch (error) {
      return { content: [{ type: "text", text: formatToolError(error, accessToken) }], isError: true };
    }
  }

  if (name === "wechat_markdown_to_draft") {
    const accessTokenResult = await resolveAccessToken(args);
    if (isToolResult(accessTokenResult)) {
      return accessTokenResult;
    }
    const { accessToken } = accessTokenResult;
    const rawArticleTitle = args.article_title;
    const author = typeof args.author === "string" ? args.author : undefined;
    const digest = typeof args.digest === "string" ? args.digest : undefined;
    const contentSourceUrl = typeof args.content_source_url === "string" ? args.content_source_url : undefined;
    const thumbMediaIdInput = typeof args.thumb_media_id === "string" ? args.thumb_media_id : undefined;
    const needOpenComment = args.need_open_comment;
    const onlyFansCanComment = args.only_fans_can_comment;

    if (needOpenComment !== undefined && needOpenComment !== 0 && needOpenComment !== 1) {
      return { content: [{ type: "text", text: "need_open_comment must be 0 or 1." }], isError: true };
    }
    if (onlyFansCanComment !== undefined && onlyFansCanComment !== 0 && onlyFansCanComment !== 1) {
      return { content: [{ type: "text", text: "only_fans_can_comment must be 0 or 1." }], isError: true };
    }

    const source = await resolveMarkdownSource(args);
    if (isToolResult(source)) {
      return source;
    }

    const articleTitle = inferArticleTitle(rawArticleTitle, source.markdown, source.markdownPath);
    if (!articleTitle) {
      return {
        content: [{ type: "text", text: "article_title is required when markdown has no leading H1 and markdown_path is unavailable." }],
        isError: true
      };
    }

    let markdownForConvert = source.markdown;
    const markdownPath = source.markdownPath;
    const baseDir = markdownPath ? dirname(markdownPath) : process.cwd();
    const imageTokens = parseMarkdownImageTokens(markdownForConvert);

    let designatedCoverMediaId: string | undefined;
    let firstImageCoverMediaId: string | undefined;
    let coverWarning: string | undefined;

    if (!thumbMediaIdInput) {
      const designatedCoverToken = imageTokens.find((token) => token.title?.trim() === "封面");
      if (designatedCoverToken && !isRemoteUrl(designatedCoverToken.src)) {
        const coverExt = getFileExtension(designatedCoverToken.src);
        if (coverExt === "jpg" || coverExt === "jpeg") {
          const coverPath = designatedCoverToken.src.startsWith("/") ? designatedCoverToken.src : resolve(baseDir, designatedCoverToken.src);
          try {
            const coverResult = await addMaterial(accessToken, "thumb", coverPath);
            designatedCoverMediaId = coverResult.media_id;
            markdownForConvert = removeMarkdownSlice(markdownForConvert, designatedCoverToken.start, designatedCoverToken.end);
          } catch (error) {
            return { content: [{ type: "text", text: `Cover upload failed: ${formatToolError(error, accessToken)}` }], isError: true };
          }
        }
      }

      if (!designatedCoverMediaId) {
        const firstLocalImage = imageTokens.find((token) => !isRemoteUrl(token.src));
        if (firstLocalImage) {
          const ext = getFileExtension(firstLocalImage.src);
          if (ext === "jpg" || ext === "jpeg") {
            const firstPath = firstLocalImage.src.startsWith("/") ? firstLocalImage.src : resolve(baseDir, firstLocalImage.src);
            try {
              const firstResult = await addMaterial(accessToken, "thumb", firstPath);
              firstImageCoverMediaId = firstResult.media_id;
            } catch (error) {
              firstImageCoverMediaId = undefined;
              coverWarning = `Automatic cover upload skipped: ${formatToolError(error, accessToken)}`;
            }
          }
        }
      }
    }

    markdownForConvert = removeLeadingAtxH1(markdownForConvert);

    const convertResult = await handleToolCall("convert_markdown_to_wechat_html", {
      markdown: markdownForConvert,
      markdown_path: markdownPath,
      theme: args.theme,
      font_size_preset: args.font_size_preset,
      access_token: accessToken
    });
    if (convertResult.isError) {
      return convertResult;
    }

    const html = convertResult.content[0]?.text;
    if (!validateMarkdown(html)) {
      return {
        content: [{ type: "text", text: "Failed to generate HTML content from markdown." }],
        isError: true
      };
    }

    const finalThumbMediaId = thumbMediaIdInput || designatedCoverMediaId || firstImageCoverMediaId;

    const article: WechatArticle = {
      title: articleTitle,
      content: html,
      ...(author ? { author } : {}),
      ...(digest ? { digest } : {}),
      ...(contentSourceUrl ? { content_source_url: contentSourceUrl } : {}),
      ...(finalThumbMediaId ? { thumb_media_id: finalThumbMediaId } : {}),
      ...(needOpenComment === 0 || needOpenComment === 1 ? { need_open_comment: needOpenComment } : {}),
      ...(onlyFansCanComment === 0 || onlyFansCanComment === 1 ? { only_fans_can_comment: onlyFansCanComment } : {})
    };

    const articleError = validateArticlePayload(article);
    if (articleError) {
      return { content: [{ type: "text", text: articleError }], isError: true };
    }

    try {
      const draftResult = await draftAdd(accessToken, [article]);
      if (finalThumbMediaId) {
        draftThumbCache.set(draftResult.media_id, finalThumbMediaId);
      }
      return {
        content: [{ type: "text", text: JSON.stringify(draftResult, null, 2) }],
        meta: {
          mediaId: draftResult.media_id,
          cacheHtmlPath: convertResult.meta?.cacheHtmlPath,
          ...(finalThumbMediaId ? { thumbMediaId: finalThumbMediaId } : {}),
          ...(coverWarning ? { warning: coverWarning } : {})
        },
        structuredContent: {
          media_id: draftResult.media_id,
          ...(convertResult.meta?.cacheHtmlPath ? { cacheHtmlPath: convertResult.meta.cacheHtmlPath } : {}),
          ...(finalThumbMediaId ? { thumbMediaId: finalThumbMediaId } : {}),
          ...(coverWarning ? { warning: coverWarning } : {})
        }
      };
    } catch (error) {
      return { content: [{ type: "text", text: formatToolError(error, accessToken) }], isError: true };
    }
  }

  if (name === "wechat_draft_update") {
    const accessTokenResult = await resolveAccessToken(args);
    if (isToolResult(accessTokenResult)) {
      return accessTokenResult;
    }
    const { accessToken } = accessTokenResult;
    const mediaId = args.media_id;
    const index = args.index ?? 0;
    const article = args.article;
    const baseDirArg = args.base_dir;
    if (typeof mediaId !== "string" || !mediaId.trim()) {
      return { content: [{ type: "text", text: "media_id is required." }], isError: true };
    }
    if (typeof index !== "number") {
      return { content: [{ type: "text", text: "index must be a number." }], isError: true };
    }
    if (typeof article !== "object" || article === null) {
      return { content: [{ type: "text", text: "article is required." }], isError: true };
    }
    const articleError = validateArticlePayload(article);
    if (articleError) {
      return { content: [{ type: "text", text: articleError }], isError: true };
    }

    const baseDir = typeof baseDirArg === "string" && baseDirArg.trim() ? baseDirArg.trim() : process.cwd();
    const articleToUpdate: WechatArticle = { ...(article as WechatArticle) };

    if (!articleToUpdate.thumb_media_id) {
      const cachedThumbMediaId = draftThumbCache.get(mediaId);
      if (cachedThumbMediaId) {
        articleToUpdate.thumb_media_id = cachedThumbMediaId;
      }
    }

    if (!articleToUpdate.thumb_media_id) {
      try {
        let offset = 0;
        const pageSize = 20;
        let totalCount = Number.POSITIVE_INFINITY;
        while (offset < totalCount) {
          const page = await draftBatchGet(accessToken, offset, pageSize, 0);
          totalCount = page.total_count ?? 0;
          const target = page.item?.find((it) => it.media_id === mediaId);
          if (target) {
            const existing = target.content?.news_item?.[index];
            if (existing?.thumb_media_id) {
              articleToUpdate.thumb_media_id = existing.thumb_media_id;
            }
            break;
          }
          offset += pageSize;
        }
      } catch {
        // Keep update path best-effort; fallback to caller-provided payload.
      }
    }

    if (typeof articleToUpdate.content === "string" && articleToUpdate.content.trim()) {
      try {
        const sanitizedHtml = removeLeadingHtmlH1(articleToUpdate.content);
        const replaced = await uploadLocalImageSourcesInHtml(sanitizedHtml, accessToken, baseDir);
        articleToUpdate.content = replaced.html;
      } catch (error) {
        return { content: [{ type: "text", text: formatToolError(error, accessToken) }], isError: true };
      }
    }
    try {
      const result = await draftUpdate(accessToken, mediaId, index, articleToUpdate);
      if (articleToUpdate.thumb_media_id) {
        draftThumbCache.set(mediaId, articleToUpdate.thumb_media_id);
      }
      return { content: [{ type: "text", text: JSON.stringify(result, null, 2) }], structuredContent: result };
    } catch (error) {
      return { content: [{ type: "text", text: formatToolError(error, accessToken) }], isError: true };
    }
  }

  if (name === "wechat_upload_image") {
    const accessTokenResult = await resolveAccessToken(args);
    if (isToolResult(accessTokenResult)) {
      return accessTokenResult;
    }
    const { accessToken } = accessTokenResult;
    const filePath = args.file_path;
    if (typeof filePath !== "string" || !filePath.trim()) {
      return { content: [{ type: "text", text: "file_path is required." }], isError: true };
    }
    const ext = getFileExtension(filePath);
    if (ext !== "jpg" && ext !== "jpeg" && ext !== "png") {
      return { content: [{ type: "text", text: "Only JPG and PNG files are supported." }], isError: true };
    }
    try {
      const result = await uploadImage(accessToken, filePath);
      return { content: [{ type: "text", text: JSON.stringify(result, null, 2) }], structuredContent: result };
    } catch (error) {
      return { content: [{ type: "text", text: formatToolError(error, accessToken) }], isError: true };
    }
  }

  if (name === "wechat_add_material") {
    const accessTokenResult = await resolveAccessToken(args);
    if (isToolResult(accessTokenResult)) {
      return accessTokenResult;
    }
    const { accessToken } = accessTokenResult;
    const type = args.type;
    const filePath = args.file_path;
    const title = typeof args.title === "string" ? args.title.trim() : undefined;
    const introduction = typeof args.introduction === "string" ? args.introduction.trim() : undefined;

    if (typeof type !== "string" || !PERMANENT_MATERIAL_TYPES.includes(type as PermanentMaterialType)) {
      return { content: [{ type: "text", text: "type must be one of: image, voice, video, thumb." }], isError: true };
    }
    if (typeof filePath !== "string" || !filePath.trim()) {
      return { content: [{ type: "text", text: "file_path is required." }], isError: true };
    }

    const ext = getFileExtension(filePath);
    const allowedExt = MATERIAL_EXTENSION_RULES[type as PermanentMaterialType];
    if (!ext || !allowedExt.includes(ext)) {
      return {
        content: [{ type: "text", text: `Invalid file extension for type=${type}. Allowed: ${allowedExt.join(", ")}.` }],
        isError: true
      };
    }

    if (type === "video" && (!title || !introduction)) {
      return {
        content: [{ type: "text", text: "For video material, both title and introduction are required." }],
        isError: true
      };
    }

    try {
      const result = await addMaterial(accessToken, type as PermanentMaterialType, filePath, title || introduction ? { title, introduction } : undefined);
      return {
        content: [{ type: "text", text: JSON.stringify(result, null, 2) }],
        structuredContent: { media_id: result.media_id, ...(result.url ? { url: result.url } : {}) }
      };
    } catch (error) {
      return { content: [{ type: "text", text: formatToolError(error, accessToken) }], isError: true };
    }
  }

  if (name === "wechat_draft_batchget") {
    const accessTokenResult = await resolveAccessToken(args);
    if (isToolResult(accessTokenResult)) {
      return accessTokenResult;
    }
    const { accessToken } = accessTokenResult;
    const offset = args.offset ?? 0;
    const count = args.count ?? 10;
    const noContent = args.no_content ?? 0;
    if (typeof offset !== "number" || typeof count !== "number") {
      return { content: [{ type: "text", text: "offset and count must be numbers." }], isError: true };
    }
    if (count < 1 || count > 20) {
      return { content: [{ type: "text", text: "count must be between 1 and 20." }], isError: true };
    }
    try {
      const result = await draftBatchGet(accessToken, offset, count, noContent as 0 | 1);
      return {
        content: [{ type: "text", text: JSON.stringify(result, null, 2) }],
        structuredContent: { total_count: result.total_count, item_count: result.item_count, item: result.item }
      };
    } catch (error) {
      return { content: [{ type: "text", text: formatToolError(error, accessToken) }], isError: true };
    }
  }

  if (name === "wechat_draft_delete") {
    const accessTokenResult = await resolveAccessToken(args);
    if (isToolResult(accessTokenResult)) {
      return accessTokenResult;
    }
    const { accessToken } = accessTokenResult;
    const mediaId = args.media_id;
    if (typeof mediaId !== "string" || !mediaId.trim()) {
      return { content: [{ type: "text", text: "media_id is required." }], isError: true };
    }
    try {
      const result = await draftDelete(accessToken, mediaId);
      draftThumbCache.delete(mediaId);
      return { content: [{ type: "text", text: JSON.stringify(result, null, 2) }], structuredContent: result };
    } catch (error) {
      return { content: [{ type: "text", text: formatToolError(error, accessToken) }], isError: true };
    }
  }

  return {
    content: [{ type: "text", text: `Unknown tool: ${name}` }],
    isError: true
  };
}
