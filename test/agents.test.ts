import { mkdir, mkdtemp, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, test } from "vite-plus/test";
import { antigravityBinary, codexModelConfig, toAgentId } from "../src/agents.ts";

test("Codex keeps only how it reaches its model from the user's config", () => {
  const config = [
    'model = "gpt-6.1-sol"',
    'model_provider = "pool"',
    'approval_policy = "on-request"',
    "",
    "[model_providers.pool]",
    'base_url = "https://example.test/v1"',
    "[model_providers.pool.http_headers]",
    '"X-Team" = "a"',
    "",
    "[mcp_servers.executor]",
    'url = "https://example.test/mcp"',
    '[projects."/home/user/app"]',
    'trust_level = "trusted"',
  ].join("\n");
  expect(codexModelConfig(config)).toBe(
    [
      'model = "gpt-6.1-sol"',
      'model_provider = "pool"',
      "[model_providers.pool]",
      'base_url = "https://example.test/v1"',
      "[model_providers.pool.http_headers]",
      '"X-Team" = "a"',
      "",
    ].join("\n"),
  );
});

test("agent ids and aliases map to one id", () => {
  expect(toAgentId("claude")).toBe("claude-code");
  expect(toAgentId("antigravity")).toBe("antigravity-cli");
  expect(toAgentId("cursor")).toBeUndefined();
});

test("Antigravity falls back to the newest binary an adapter names", async () => {
  const root = await mkdtemp(join(tmpdir(), "agents-"));
  const versions = join(root, `${process.platform}-${process.arch}`, "versions");
  for (const version of ["1.0.0", "2.0.0"]) {
    await mkdir(join(versions, version), { recursive: true });
    await writeFile(join(versions, version, "antigravity"), "");
  }
  const adapter = { paths: () => ({ home: root, tools: { "antigravity-acp": root } }) };
  await expect(antigravityBinary([adapter], "")).resolves.toBe(
    join(versions, "2.0.0", "antigravity"),
  );
  await expect(antigravityBinary([{ paths: () => ({ home: root }) }], "")).rejects.toThrow(
    "not installed",
  );
});
