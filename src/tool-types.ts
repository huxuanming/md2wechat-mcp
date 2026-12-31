export type TextContent = { type: "text"; text: string };

export type ToolResult = {
  content: TextContent[];
  isError?: boolean;
  meta?: Record<string, unknown>;
  structuredContent?: Record<string, unknown>;
};
