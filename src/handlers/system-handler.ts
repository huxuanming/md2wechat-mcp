import { openFileInBrowser } from "../browser.js";
import { THEME_METADATA } from "../themes.js";
import { getCachedTokenStatus, getManagedAccessToken } from "../token-manager.js";
import type { ToolResult } from "../tool-types.js";
import { errorMessage, validateCachePath } from "../tool-utils.js";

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

export async function handleOpenHtmlInBrowser(args: Record<string, unknown>): Promise<ToolResult> {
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

export async function handleGetAccessToken(args: Record<string, unknown>): Promise<ToolResult> {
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

