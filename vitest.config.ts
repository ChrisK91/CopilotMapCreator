import { defineConfig, mergeConfig } from "vitest/config";
import viteConfig from "./vite.config";

// Unit tests: plain Node, no browser. A file that needs a DOM says so on its first line:
// `// @vitest-environment happy-dom`. See tests/README.md.
export default mergeConfig(
  viteConfig,
  defineConfig({
    test: {
      include: ["tests/unit/**/*.test.ts"],
      environment: "node",
      globals: false, // import { describe, it, expect } from "vitest"
      restoreMocks: true,
      reporters: ["dot"], // a few lines when everything passes; failures are listed in full
      coverage: { provider: "v8", include: ["src/**"], reporter: ["text-summary"] },
    },
  }),
);
