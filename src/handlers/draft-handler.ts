import { dirname, resolve } from "node:path";
import { draftAdd, draftBatchGet, draftDelete, draftUpdate, addMaterial, type WechatArticle } from "../wechat-api.js";
import { uploadLocalImageSourcesInHtml } from "../markdown-tools.js";
import { parseMarkdownImageTokens } from "../markdown-images.js";
import { removeLeadingAtxH1, inferArticleTitle, removeLeadingHtmlH1, removeMarkdownSlice, resolveMarkdownSource } from "../markdown-source.js";
import { convertMarkdownToWechatHtml } from "../use-cases/convert-markdown.js";
import type { ToolResult } from "../tool-types.js";
import {
  formatToolError,
  getFileExtension,
  isRemoteUrl,
  isToolResult,
  resolveAccessToken,
  validateArticlePayload,
  validateMarkdown
} from "../tool-utils.js";
import { deleteDraftThumbMediaId, getDraftThumbCacheScope, getDraftThumbMediaId, setDraftThumbMediaId } from "../draft-cache.js";

export async function handleDraftAdd(args: Record<string, unknown>): Promise<ToolResult> {
    const accessTokenResult = await resolveAccessToken(args);
    if (isToolResult(accessTokenResult)) {
      return accessTokenResult;
    }
    const { accessToken } = accessTokenResult;
    const cacheScope = getDraftThumbCacheScope(args, accessToken);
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
          setDraftThumbMediaId(cacheScope, result.media_id, thumbMediaId);
        }
      }
      return { content: [{ type: "text", text: JSON.stringify(result, null, 2) }], structuredContent: result };
    } catch (error) {
      return { content: [{ type: "text", text: formatToolError(error, accessToken) }], isError: true };
    }
  }


export async function handleMarkdownToDraft(args: Record<string, unknown>): Promise<ToolResult> {
    const accessTokenResult = await resolveAccessToken(args);
    if (isToolResult(accessTokenResult)) {
      return accessTokenResult;
    }
    const { accessToken } = accessTokenResult;
    const cacheScope = getDraftThumbCacheScope(args, accessToken);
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

    const convertResult = await convertMarkdownToWechatHtml({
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
        setDraftThumbMediaId(cacheScope, draftResult.media_id, finalThumbMediaId);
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


export async function handleDraftUpdate(args: Record<string, unknown>): Promise<ToolResult> {
    const accessTokenResult = await resolveAccessToken(args);
    if (isToolResult(accessTokenResult)) {
      return accessTokenResult;
    }
    const { accessToken } = accessTokenResult;
    const cacheScope = getDraftThumbCacheScope(args, accessToken);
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
      const cachedThumbMediaId = getDraftThumbMediaId(cacheScope, mediaId);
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
        setDraftThumbMediaId(cacheScope, mediaId, articleToUpdate.thumb_media_id);
      }
      return { content: [{ type: "text", text: JSON.stringify(result, null, 2) }], structuredContent: result };
    } catch (error) {
      return { content: [{ type: "text", text: formatToolError(error, accessToken) }], isError: true };
    }
  }


export async function handleDraftBatchGet(args: Record<string, unknown>): Promise<ToolResult> {
    const accessTokenResult = await resolveAccessToken(args);
    if (isToolResult(accessTokenResult)) {
      return accessTokenResult;
    }
    const { accessToken } = accessTokenResult;
    const cacheScope = getDraftThumbCacheScope(args, accessToken);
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


export async function handleDraftDelete(args: Record<string, unknown>): Promise<ToolResult> {
    const accessTokenResult = await resolveAccessToken(args);
    if (isToolResult(accessTokenResult)) {
      return accessTokenResult;
    }
    const { accessToken } = accessTokenResult;
    const cacheScope = getDraftThumbCacheScope(args, accessToken);
    const mediaId = args.media_id;
    if (typeof mediaId !== "string" || !mediaId.trim()) {
      return { content: [{ type: "text", text: "media_id is required." }], isError: true };
    }
    try {
      const result = await draftDelete(accessToken, mediaId);
      deleteDraftThumbMediaId(cacheScope, mediaId);
      return { content: [{ type: "text", text: JSON.stringify(result, null, 2) }], structuredContent: result };
    } catch (error) {
      return { content: [{ type: "text", text: formatToolError(error, accessToken) }], isError: true };
    }
  }

