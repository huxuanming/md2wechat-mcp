import { MATERIAL_EXTENSION_RULES } from "../file-upload.js";
import { addMaterial, uploadImage, type PermanentMaterialType } from "../wechat-api.js";
import type { ToolResult } from "../tool-types.js";
import { formatToolError, getFileExtension, resolveAccessToken, isToolResult } from "../tool-utils.js";

const PERMANENT_MATERIAL_TYPES: PermanentMaterialType[] = ["image", "voice", "video", "thumb"];

export async function handleUploadImage(args: Record<string, unknown>): Promise<ToolResult> {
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

export async function handleAddMaterial(args: Record<string, unknown>): Promise<ToolResult> {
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

