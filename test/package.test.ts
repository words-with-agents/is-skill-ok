import { readFileSync } from "node:fs";
import { join } from "node:path";
import { expect, test } from "vite-plus/test";

const root = join(import.meta.dirname, "..");

test("keeps runtime dependencies to whohosts and ships yaml's license notice", () => {
  const pkg = JSON.parse(readFileSync(join(root, "package.json"), "utf8")) as {
    dependencies?: Record<string, string>;
    files?: string[];
  };
  expect(Object.keys(pkg.dependencies ?? {})).toEqual(["whohosts"]);
  expect(pkg.files).toContain("NOTICE");
  expect(readFileSync(join(root, "NOTICE"), "utf8")).toContain("yaml");
});
