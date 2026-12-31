#!/usr/bin/env node

import { realpathSync } from "node:fs";
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import pkg from "../package.json" with { type: "json" };

import { registerTools } from "./register-tools.js";
import { SERVER_INSTRUCTIONS } from "./server-instructions.js";

const SERVER_NAME = pkg.name;
const SERVER_VERSION = pkg.version;

export function createServer(): McpServer {
  const server = new McpServer({ name: SERVER_NAME, version: SERVER_VERSION }, { instructions: SERVER_INSTRUCTIONS });

  registerTools(server);
  return server;
}

export async function main(): Promise<void> {
  if (process.argv.includes("--help") || process.argv.includes("-h")) {
    process.stdout.write(`${SERVER_NAME} v${SERVER_VERSION}

MCP server that converts Markdown to WeChat-friendly HTML.

Tools:
  convert_markdown_to_wechat_html  Convert Markdown to inline-styled HTML
  list_wechat_themes               List available themes
  open_wechat_html_in_browser      Open cached HTML in browser (use meta.cacheHtmlPath from convert result)
  wechat_get_access_token          Get WeChat access token from env
  wechat_upload_image              Upload inline article image
  wechat_add_material              Upload permanent material
  wechat_draft_add                 Add draft
  wechat_markdown_to_draft         One-shot markdown to draft
  wechat_draft_update              Update draft
  wechat_draft_batchget            Query draft list
  wechat_draft_delete              Delete draft

MCP config:
  {
    "mcpServers": {
      "${SERVER_NAME}": {
        "command": "npx",
        "args": ["-y", "${SERVER_NAME}"]
      }
    }
  }
`);
    process.exit(0);
  }

  const server = createServer();
  const transport = new StdioServerTransport();
  await server.connect(transport);
}

if (import.meta.url === `file://${realpathSync(process.argv[1])}`) {
  main().catch((error) => {
    console.error("Server error:", error);
    process.exit(1);
  });
}
