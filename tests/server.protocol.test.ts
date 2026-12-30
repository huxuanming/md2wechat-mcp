import { afterEach, describe, expect, it } from "vitest";
import { spawn, type ChildProcessWithoutNullStreams } from "node:child_process";
import { resolve } from "node:path";

let child: ChildProcessWithoutNullStreams | undefined;

afterEach(() => {
  child?.kill();
  child = undefined;
});

function startServer(): ChildProcessWithoutNullStreams {
  const root = resolve(import.meta.dirname, "..");
  return spawn(
    process.execPath,
    [resolve(root, "node_modules", "tsx", "dist", "cli.mjs"), resolve(root, "src", "server.ts")],
    { stdio: ["pipe", "pipe", "pipe"] }
  );
}

function sendRequest(
  server: ChildProcessWithoutNullStreams,
  request: Record<string, unknown>,
  timeoutMs = 5000
): Promise<Record<string, unknown>> {
  return new Promise((resolvePromise, reject) => {
    let buffer = "";
    const timer = setTimeout(() => {
      cleanup();
      reject(new Error(`Timed out waiting for MCP response to ${String(request.method)}`));
    }, timeoutMs);

    const onData = (chunk: Buffer): void => {
      buffer += chunk.toString("utf8");
      const lines = buffer.split("\n");
      buffer = lines.pop() ?? "";
      for (const line of lines) {
        if (!line.trim()) continue;
        const message = JSON.parse(line) as Record<string, unknown>;
        if (message.id === request.id) {
          cleanup();
          resolvePromise(message);
          return;
        }
      }
    };
    const onError = (error: Error): void => {
      cleanup();
      reject(error);
    };
    const cleanup = (): void => {
      clearTimeout(timer);
      server.stdout.off("data", onData);
      server.off("error", onError);
    };

    server.stdout.on("data", onData);
    server.once("error", onError);
    server.stdin.write(`${JSON.stringify(request)}\n`);
  });
}

describe("MCP stdio protocol", () => {
  it("initializes, lists tools and returns structured tool output", async () => {
    child = startServer();

    const initialize = await sendRequest(child, {
      jsonrpc: "2.0",
      id: 1,
      method: "initialize",
      params: {
        protocolVersion: "2025-11-25",
        capabilities: {},
        clientInfo: { name: "test-client", version: "1.0.0" }
      }
    });
    expect(initialize.error).toBeUndefined();

    child.stdin.write(JSON.stringify({ jsonrpc: "2.0", method: "notifications/initialized", params: {} }) + "\n");

    const toolsList = await sendRequest(child, {
      jsonrpc: "2.0",
      id: 2,
      method: "tools/list",
      params: {}
    });
    const tools = (toolsList.result as { tools?: Array<{ name: string; inputSchema?: { properties?: Record<string, unknown> } }> }).tools ?? [];
    const draftAdd = tools.find((tool) => tool.name === "wechat_draft_add");
    expect(draftAdd?.inputSchema?.properties?.access_token).toBeDefined();

    const themes = await sendRequest(child, {
      jsonrpc: "2.0",
      id: 3,
      method: "tools/call",
      params: { name: "list_wechat_themes", arguments: {} }
    });
    const structured = (themes.result as { structuredContent?: { themes?: unknown[] } }).structuredContent;
    expect(structured?.themes).toHaveLength(20);
  });
});
