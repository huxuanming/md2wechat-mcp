import { z } from "zod";
import { THEME_NAMES } from "./themes.js";

export const themeSchema = z.enum(THEME_NAMES as [string, ...string[]]);
export const fontSizePresetSchema = z.enum(["small", "medium", "large"]);

export const themeListOutputSchema = {
  themes: z.array(z.object({ name: z.string(), display_name: z.string(), description: z.string() }))
};
export const convertOutputSchema = { html: z.string(), cacheHtmlPath: z.string() };
export const cacheOpenOutputSchema = { ok: z.boolean(), opened: z.boolean(), cacheHtmlPath: z.string() };
export const tokenOutputSchema = {
  access_token: z.string().optional(),
  expires_in: z.number(),
  cached: z.boolean(),
  configured: z.boolean().optional()
};
export const uploadImageOutputSchema = { url: z.string() };
export const materialOutputSchema = { media_id: z.string(), url: z.string().optional() };
export const draftAddOutputSchema = { media_id: z.string() };
export const draftResultOutputSchema = {
  media_id: z.string(),
  cacheHtmlPath: z.string().optional(),
  thumbMediaId: z.string().optional(),
  warning: z.string().optional()
};
export const draftMutationOutputSchema = { errcode: z.number(), errmsg: z.string() };
export const draftBatchOutputSchema = { total_count: z.number(), item_count: z.number(), item: z.array(z.unknown()) };

export const articleSchema = z.object({
  article_type: z.enum(["news", "newspic"]).optional().describe("Article type: news (text+image) or newspic (pure image). Defaults to news."),
  title: z.string().max(32).describe("Article title (max 32 chars)"),
  author: z.string().max(16).optional().describe("Author name (max 16 chars)"),
  digest: z.string().max(128).optional().describe("Article summary shown in list view (max 128 chars)"),
  content: z.string().max(20000).describe("Article HTML content (max 20000 chars). Use convert_markdown_to_wechat_html to generate this."),
  content_source_url: z.string().max(1024).optional().describe("Original article URL (max 1024 chars)"),
  thumb_media_id: z.string().optional().describe("Cover image media ID obtained from WeChat material upload API"),
  need_open_comment: z.union([z.literal(0), z.literal(1)]).optional().describe("Enable comments: 1 = yes, 0 = no"),
  only_fans_can_comment: z.union([z.literal(0), z.literal(1)]).optional().describe("Only followers can comment: 1 = yes, 0 = no"),
  image_info: z
    .object({
      image_list: z
        .array(z.object({ image_media_id: z.string().describe("Permanent image material media ID (from wechat_add_material type=image)") }))
        .min(1)
        .max(20)
        .describe("Image list for newspic drafts, max 20, first is the cover.")
    })
    .optional()
    .describe("Required for article_type=newspic (image message draft).")
}).superRefine((article, context) => {
  if (article.article_type === "newspic" && !article.image_info) {
    context.addIssue({ code: "custom", path: ["image_info"], message: "image_info.image_list is required when article_type=newspic." });
  }
});

export const convertInputSchema = {
        markdown: z.string().optional().describe("Source markdown text. If both markdown and markdown_path are provided, markdown is used."),
        markdown_path: z.string().optional().describe("Local markdown file path. Use this to avoid sending full content through tokens."),
        theme: themeSchema.optional().default("default").describe(`Theme name. Available: ${THEME_NAMES.join(" | ")}`),
        font_size_preset: fontSizePresetSchema.optional().default("medium").describe("Font size preset: small | medium | large"),
        access_token: z.string().optional().describe("WeChat API access token. When provided, local images referenced as ![alt](./path) are automatically uploaded to WeChat CDN and replaced with permanent URLs.")
      };

export const listThemesInputSchema = {};

export const openHtmlInputSchema = {
        cacheHtmlPath: z.string().describe("Use convert_markdown_to_wechat_html returned meta.cacheHtmlPath directly")
      };

export const tokenInputSchema = {
        include_token: z.boolean().optional().default(false).describe("Return the raw token for explicit external integration. Keep false for normal MCP workflows.")
      };

export const draftAddInputSchema = {
        access_token: z.string().optional().describe("Optional WeChat API access token. Omit it to let the server obtain and cache one from environment variables."),
        articles: z.array(articleSchema).min(1).describe("Array of articles to include in the draft (usually 1)")
      };

export const markdownDraftInputSchema = {
        access_token: z.string().optional().describe("Optional WeChat API access token. Omit it to let the server obtain and cache one from environment variables."),
        article_title: z.string().max(32).optional().describe("Draft article title (max 32 chars). Fallback: first markdown H1, then markdown file name."),
        markdown: z.string().optional().describe("Source markdown text. If both markdown and markdown_path are provided, markdown is used."),
        markdown_path: z.string().optional().describe("Local markdown file path"),
        theme: themeSchema.optional().default("default").describe(`Theme name. Available: ${THEME_NAMES.join(" | ")}`),
        font_size_preset: fontSizePresetSchema.optional().default("medium").describe("Font size preset: small | medium | large"),
        thumb_media_id: z.string().optional().describe("Optional explicit thumb media id override."),
        author: z.string().max(16).optional().describe("Author name (max 16 chars)"),
        digest: z.string().max(128).optional().describe("Article summary (max 128 chars)"),
        content_source_url: z.string().max(1024).optional().describe("Original article URL (max 1024 chars)"),
        need_open_comment: z.union([z.literal(0), z.literal(1)]).optional().describe("Enable comments: 1=yes, 0=no"),
        only_fans_can_comment: z.union([z.literal(0), z.literal(1)]).optional().describe("Only followers can comment: 1=yes, 0=no")
      };

export const draftUpdateInputSchema = {
        access_token: z.string().optional().describe("Optional WeChat API access token. Omit it to let the server obtain and cache one from environment variables."),
        media_id: z.string().describe("Draft media_id returned from wechat_draft_add"),
        index: z.number().int().min(0).default(0).describe("0-based index of article to update within the draft"),
        article: articleSchema.describe("Updated article content"),
        base_dir: z.string().optional().describe("Base directory for resolving relative local image paths in article.content (defaults to current working directory).")
      };

export const uploadImageInputSchema = {
        access_token: z.string().optional().describe("Optional WeChat API access token. Omit it to let the server obtain and cache one from environment variables."),
        file_path: z.string().describe("Absolute local path to the image file (JPG or PNG, max 1MB)")
      };

export const addMaterialInputSchema = {
        access_token: z.string().optional().describe("Optional WeChat API access token. Omit it to let the server obtain and cache one from environment variables."),
        type: z.enum(["image", "voice", "video", "thumb"]).describe("Permanent material type"),
        file_path: z.string().describe("Absolute local file path"),
        title: z.string().optional().describe("Video title. Required when type=video"),
        introduction: z.string().optional().describe("Video introduction. Required when type=video")
      };

export const draftBatchGetInputSchema = {
        access_token: z.string().optional().describe("Optional WeChat API access token. Omit it to let the server obtain and cache one from environment variables."),
        offset: z.number().int().min(0).default(0).describe("Starting offset (0 = first item)"),
        count: z.number().int().min(1).max(20).default(10).describe("Number of drafts to return (1-20)"),
        no_content: z.union([z.literal(0), z.literal(1)]).optional().default(0).describe("1 = exclude article content field to reduce response size, 0 = include (default)")
      };

export const draftDeleteInputSchema = {
        access_token: z.string().optional().describe("Optional WeChat API access token. Omit it to let the server obtain and cache one from environment variables."),
        media_id: z.string().describe("Draft media_id to delete")
      };
