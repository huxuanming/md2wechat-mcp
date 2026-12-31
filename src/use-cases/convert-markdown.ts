import { readFile } from "node:fs/promises";
import { dirname, resolve } from "node:path";
import { parseMarkdown } from "../markdown.js";
import { saveHtmlCache } from "../cache.js";
import { THEMES, type FontSizePreset } from "../themes.js";
import { uploadImage } from "../wechat-api.js";
import { uploadLocalImages } from "../image-upload.js";
import type { ToolResult } from "../tool-types.js";
import {
  FONT_SIZE_PRESETS,
  errorMessage,
  invalidFontSizePresetResult,
  invalidThemeResult,
  isRemoteUrl,
  validateMarkdown,
  validateMarkdownPath
} from "../tool-utils.js";
import {
  parseMarkdownImageTokens,
  replaceMarkdownImageSources,
  rewriteLocalMarkdownImageSources
} from "../markdown-images.js";
import { removeLeadingAtxH1 } from "../markdown-source.js";

export async function convertMarkdownToWechatHtml(args: Record<string, unknown>): Promise<ToolResult> {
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

  let markdownForRender = removeLeadingAtxH1(markdown);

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

  if (accessToken) {
    const imageTokens = parseMarkdownImageTokens(markdownForRender);
    const imageTasks = imageTokens
      .filter((token) => token.src && !isRemoteUrl(token.src) && !/^data:/iu.test(token.src))
      .map((token) => ({
        key: token.src,
        filePath: token.src.startsWith("/") ? token.src : resolve(baseDir, token.src)
      }));
    const uploaded = await uploadLocalImages(imageTasks, async (filePath) => (await uploadImage(accessToken, filePath)).url);
    markdownForRender = replaceMarkdownImageSources(markdownForRender, uploaded.urls);

    if (uploaded.errors.length > 0) {
      return {
        content: [{ type: "text", text: `Image upload failed:\n${uploaded.errors.map((error) => `${error.key}: ${error.message}`).join("\n")}` }],
        isError: true
      };
    }
  } else {
    markdownForRender = rewriteLocalMarkdownImageSources(markdownForRender, baseDir);
  }

  const html = parseMarkdown(markdownForRender, theme, undefined, fontSizePreset);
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
