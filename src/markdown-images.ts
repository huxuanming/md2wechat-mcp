import { resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { uploadImage } from "./wechat-api.js";
import { uploadLocalImages } from "./image-upload.js";
import { isRemoteUrl } from "./tool-utils.js";

export type MarkdownImageToken = {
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

export function parseMarkdownImageTokens(markdown: string): MarkdownImageToken[] {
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

export function replaceMarkdownImageSources(markdown: string, srcMap: Map<string, string>): string {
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

export async function uploadLocalImageSourcesInHtml(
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

