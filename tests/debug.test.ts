import { afterEach, describe, expect, it, vi } from "vitest";
import { debugLog } from "../src/debug.js";

describe("debug logging", () => {
  afterEach(() => {
    delete process.env.WECHAT_MCP_DEBUG;
    vi.restoreAllMocks();
  });

  it("stays silent unless debug mode is enabled", () => {
    const write = vi.spyOn(process.stderr, "write").mockImplementation(() => true as never);

    debugLog("tool.call", { tool: "demo" });
    expect(write).not.toHaveBeenCalled();

    process.env.WECHAT_MCP_DEBUG = "1";
    debugLog("tool.call", { tool: "demo", access_token: "secret-token", markdown: "full article" });

    expect(write).toHaveBeenCalledTimes(1);
    const output = String(write.mock.calls[0]?.[0]);
    expect(output).toContain('"event":"tool.call"');
    expect(output).toContain('"tool":"demo"');
    expect(output).not.toContain("secret-token");
    expect(output).not.toContain("full article");
  });
});
