import { expect, test } from "vite-plus/test";
import { codexModelConfig } from "../src/agents.ts";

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
