import { defineConfig } from "vite-plus";

export default defineConfig({
  // The library and the CLI. ESM only, and publint fails the build on a broken package.json.
  pack: {
    entry: { index: "src/index.ts", cli: "src/cli.ts" },
    format: ["esm"],
    fixedExtension: true,
    platform: "node",
    deps: { onlyBundle: ["yaml"] },
    dts: true,
    clean: true,
    publint: true,
  },
  test: {
    include: ["test/**/*.test.ts"],
  },
  staged: {
    "*": "vp check --fix",
  },
  fmt: { ignorePatterns: ["**/dist/**"] },
  lint: {
    ignorePatterns: ["**/dist/**"],
    options: { typeAware: true, typeCheck: false },
    overrides: [
      {
        files: ["src/**"],
        rules: {
          "typescript/no-explicit-any": "error",
          "typescript/no-unnecessary-type-assertion": "error",
          "typescript/no-unnecessary-condition": "error",
        },
      },
    ],
  },
});
