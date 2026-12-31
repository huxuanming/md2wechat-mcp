import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { handleToolCall } from "./tools.js";
import {
  addMaterialInputSchema,
  articleSchema,
  cacheOpenOutputSchema,
  convertInputSchema,
  convertOutputSchema,
  draftAddInputSchema,
  draftAddOutputSchema,
  draftBatchGetInputSchema,
  draftBatchOutputSchema,
  draftDeleteInputSchema,
  draftMutationOutputSchema,
  draftResultOutputSchema,
  draftUpdateInputSchema,
  fontSizePresetSchema,
  listThemesInputSchema,
  markdownDraftInputSchema,
  materialOutputSchema,
  openHtmlInputSchema,
  themeListOutputSchema,
  themeSchema,
  tokenInputSchema,
  tokenOutputSchema,
  uploadImageInputSchema,
  uploadImageOutputSchema
} from "./server-schemas.js";

export function registerTools(server: McpServer): void {
  server.registerTool(
    "convert_markdown_to_wechat_html",
    {
      description: "Convert Markdown to WeChat-friendly HTML. Output mapping: content[0].text is article HTML; meta.cacheHtmlPath is the cached file path for open_wechat_html_in_browser.cacheHtmlPath.",
      outputSchema: convertOutputSchema,
      inputSchema: convertInputSchema
    },
    async (args) => handleToolCall("convert_markdown_to_wechat_html", args as Record<string, unknown>)
  );

  server.registerTool(
    "list_wechat_themes",
    {
      description: "List available rendering themes.",
      outputSchema: themeListOutputSchema,
      inputSchema: listThemesInputSchema
    },
    async () => handleToolCall("list_wechat_themes", {})
  );

  server.registerTool(
    "open_wechat_html_in_browser",
    {
      description: "Open cached HTML in browser for manual copy workflows. Pass convert_markdown_to_wechat_html result meta.cacheHtmlPath; do not guess temp paths.",
      outputSchema: cacheOpenOutputSchema,
      inputSchema: openHtmlInputSchema
    },
    async (args) => handleToolCall("open_wechat_html_in_browser", args as Record<string, unknown>)
  );

  server.registerTool(
    "wechat_get_access_token",
    {
      description: "Ensure a cached WeChat API access_token is available. By default returns status and expiry without exposing the token. Set include_token=true only when an external caller explicitly needs the raw token.",
      outputSchema: tokenOutputSchema,
      inputSchema: tokenInputSchema
    },
    async (args) => handleToolCall("wechat_get_access_token", args as Record<string, unknown>)
  );

  server.registerTool(
    "wechat_draft_add",
    {
      description: "Add a new draft to WeChat Official Account draft box. articles[].content must be HTML from convert_markdown_to_wechat_html content[0].text.",
      outputSchema: draftAddOutputSchema,
      inputSchema: draftAddInputSchema
    },
    async (args) => handleToolCall("wechat_draft_add", args as Record<string, unknown>)
  );

  server.registerTool(
    "wechat_markdown_to_draft",
    {
      description: "One-shot tool: convert markdown to WeChat HTML and create draft. Cover is handled automatically (title=封面 preferred, else first local JPG/JPEG).",
      outputSchema: draftResultOutputSchema,
      inputSchema: markdownDraftInputSchema
    },
    async (args) => handleToolCall("wechat_markdown_to_draft", args as Record<string, unknown>)
  );

  server.registerTool(
    "wechat_draft_update",
    {
      description:
        "Update an existing draft in WeChat Official Account draft box by media_id. The leading <h1> in article.content is removed automatically; local <img src> paths are auto-uploaded and replaced with WeChat URLs.",
      outputSchema: draftMutationOutputSchema,
      inputSchema: draftUpdateInputSchema
    },
    async (args) => handleToolCall("wechat_draft_update", args as Record<string, unknown>)
  );

  server.registerTool(
    "wechat_upload_image",
    {
      description: "Upload a local JPG/PNG image (max 1MB) to WeChat for use in article content. Returns a permanent image URL. Does not count toward the 100,000 material limit.",
      outputSchema: uploadImageOutputSchema,
      inputSchema: uploadImageInputSchema
    },
    async (args) => handleToolCall("wechat_upload_image", args as Record<string, unknown>)
  );

  server.registerTool(
    "wechat_add_material",
    {
      description: "Upload permanent material to WeChat material library (image/voice/video/thumb). Returns media_id and image url when type=image.",
      outputSchema: materialOutputSchema,
      inputSchema: addMaterialInputSchema
    },
    async (args) => handleToolCall("wechat_add_material", args as Record<string, unknown>)
  );

  server.registerTool(
    "wechat_draft_batchget",
    {
      description: "Query draft list from WeChat Official Account draft box with pagination.",
      outputSchema: draftBatchOutputSchema,
      inputSchema: draftBatchGetInputSchema
    },
    async (args) => handleToolCall("wechat_draft_batchget", args as Record<string, unknown>)
  );

  server.registerTool(
    "wechat_draft_delete",
    {
      description: "Delete a draft from WeChat Official Account draft box by media_id. This action is irreversible.",
      outputSchema: draftMutationOutputSchema,
      inputSchema: draftDeleteInputSchema
    },
    async (args) => handleToolCall("wechat_draft_delete", args as Record<string, unknown>)
  );

}
