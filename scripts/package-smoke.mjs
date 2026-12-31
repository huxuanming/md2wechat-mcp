import { execFileSync } from "node:child_process";
import { existsSync, mkdtempSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const root = resolve(fileURLToPath(new URL("..", import.meta.url)));
const packDir = mkdtempSync(join(tmpdir(), "md2wechat-pack-"));
const installDir = mkdtempSync(join(tmpdir(), "md2wechat-install-"));

try {
  execFileSync("npm", ["pack", "--pack-destination", packDir], { cwd: root, stdio: "inherit" });
  const tarballName = readdirSync(packDir).find((name) => name.endsWith(".tgz"));
  if (!tarballName) {
    throw new Error("npm pack did not create a tarball.");
  }
  const tarball = join(packDir, tarballName);

  execFileSync("npm", ["init", "-y"], { cwd: installDir, stdio: "ignore" });
  execFileSync("npm", ["install", "--ignore-scripts", "--no-package-lock", tarball], { cwd: installDir, stdio: "inherit" });

  const packageRoot = join(installDir, "node_modules", "md2wechat-mcp");
  const cliPath = join(packageRoot, "dist", "cli.js");
  const serverPath = join(packageRoot, "dist", "server.js");
  if (!existsSync(cliPath) || !existsSync(serverPath)) {
    throw new Error("Packed package is missing CLI or server entrypoints.");
  }

  const cliHelp = execFileSync(process.execPath, [cliPath, "--help"], { encoding: "utf8" });
  if (!cliHelp.includes("Convert Markdown to WeChat HTML.")) {
    throw new Error("Packed CLI help output is invalid.");
  }

  const serverModule = pathToFileURL(serverPath).href;
  const probePath = join(installDir, "server-probe.mjs");
  writeFileSync(probePath, `const module = await import(${JSON.stringify(serverModule)}); if (!module.createServer()) throw new Error("createServer() returned nothing");\n`, "utf8");
  execFileSync(process.execPath, [probePath], {
    stdio: "inherit"
  });

  console.log("Package smoke test passed.");
} finally {
  rmSync(packDir, { recursive: true, force: true });
  rmSync(installDir, { recursive: true, force: true });
}
