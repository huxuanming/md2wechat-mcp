import { readFile } from "node:fs/promises";
import { basename, extname } from "node:path";
import type { ToolResult } from "./tool-types.js";
import { errorMessage, validateMarkdown, validateMarkdownPath } from "./tool-utils.js";

export function removeLeadingHtmlH1(html: string): string {
  // Handle two common shapes:
  // 1) HTML starts directly with <h1>...</h1>
  // 2) HTML starts with a wrapper (e.g. <article ...>) and then leading <h1>...</h1>
  let cleaned = html.replace(/^\s*<h1\b[^>]*>[\s\S]*?<\/h1>\s*/iu, "");
  cleaned = cleaned.replace(/(^\s*<article\b[^>]*>\s*)<h1\b[^>]*>[\s\S]*?<\/h1>\s*/iu, "$1");
  return cleaned;
}

export function removeMarkdownSlice(markdown: string, start: number, end: number): string {
  const removed = `${markdown.slice(0, start)}${markdown.slice(end)}`;
  return removed.replace(/\n{3,}/g, "\n\n");
}

export function removeLeadingAtxH1(markdown: string): string {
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

export function extractLeadingAtxH1(markdown: string): string | undefined {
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

export function inferArticleTitle(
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

export async function resolveMarkdownSource(args: Record<string, unknown>): Promise<{ markdown: string; markdownPath?: string } | ToolResult> {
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
