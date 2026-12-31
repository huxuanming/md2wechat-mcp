import { debugLog } from "./debug.js";
import type { ToolResult } from "./tool-types.js";
import { convertMarkdownToWechatHtml } from "./use-cases/convert-markdown.js";
import { handleAddMaterial, handleUploadImage } from "./handlers/material-handler.js";
import {
  handleDraftAdd,
  handleDraftBatchGet,
  handleDraftDelete,
  handleDraftUpdate,
  handleMarkdownToDraft
} from "./handlers/draft-handler.js";
import { handleGetAccessToken, handleOpenHtmlInBrowser, listThemesPayload } from "./handlers/system-handler.js";

type ToolHandler = (args: Record<string, unknown>) => Promise<ToolResult>;

export type { TextContent, ToolResult } from "./tool-types.js";
export { rewriteLocalMarkdownImageSources } from "./markdown-images.js";
export { listThemesPayload } from "./handlers/system-handler.js";

const TOOL_HANDLERS: Record<string, ToolHandler> = {
  list_wechat_themes: async () => {
    const payload = listThemesPayload();
    return {
      content: [{ type: "text", text: JSON.stringify(payload, null, 2) }],
      structuredContent: payload
    };
  },
  convert_markdown_to_wechat_html: convertMarkdownToWechatHtml,
  open_wechat_html_in_browser: handleOpenHtmlInBrowser,
  wechat_get_access_token: handleGetAccessToken,
  wechat_draft_add: handleDraftAdd,
  wechat_markdown_to_draft: handleMarkdownToDraft,
  wechat_draft_update: handleDraftUpdate,
  wechat_upload_image: handleUploadImage,
  wechat_add_material: handleAddMaterial,
  wechat_draft_batchget: handleDraftBatchGet,
  wechat_draft_delete: handleDraftDelete
};

export async function handleToolCall(name: string, args: Record<string, unknown>): Promise<ToolResult> {
  const handler = TOOL_HANDLERS[name];
  if (!handler) {
    return {
      content: [{ type: "text", text: `Unknown tool: ${name}` }],
      isError: true
    };
  }

  const startedAt = Date.now();
  let result: ToolResult | undefined;
  try {
    result = await handler(args);
    return result;
  } finally {
    debugLog("tool.call", {
      tool: name,
      duration_ms: Date.now() - startedAt,
      is_error: result?.isError === true
    });
  }
}
