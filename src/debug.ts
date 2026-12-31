const SENSITIVE_KEY_PATTERN = /token|secret|authorization|password|content|markdown|html/iu;
const MAX_LOG_STRING_LENGTH = 200;

function isDebugEnabled(): boolean {
  const value = process.env.WECHAT_MCP_DEBUG?.trim().toLowerCase();
  return value === "1" || value === "true" || value === "yes";
}

function sanitize(value: unknown, key?: string): unknown {
  if (key && SENSITIVE_KEY_PATTERN.test(key)) {
    return "[redacted]";
  }
  if (typeof value === "string") {
    if (value.length > MAX_LOG_STRING_LENGTH) {
      return `[omitted ${value.length} chars]`;
    }
    return value.replace(/((?:access_token|secret)=)[^&\s]+/giu, "$1[redacted]");
  }
  if (Array.isArray(value)) {
    return value.map((item) => sanitize(item));
  }
  if (value && typeof value === "object") {
    return Object.fromEntries(Object.entries(value).map(([entryKey, entryValue]) => [entryKey, sanitize(entryValue, entryKey)]));
  }
  return value;
}

export function debugLog(event: string, details: Record<string, unknown> = {}): void {
  if (!isDebugEnabled()) {
    return;
  }
  const payload = sanitize({ event, ...details }) as Record<string, unknown>;
  process.stderr.write(`[md2wechat-mcp] ${JSON.stringify(payload)}\n`);
}
