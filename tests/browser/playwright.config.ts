import { defineConfig } from "@playwright/test";

// Browser tests against the built app (`npm run build` first), with fake map, routing and search servers
// (tests/browser/fakes). CHROME=/path/to/chrome uses that browser instead of Playwright's own.
// E2E_SLOW=2.5 stretches every timeout on a slow machine.
const slow = Number(process.env.E2E_SLOW ?? 1);
export default defineConfig({
  testDir: "./specs",
  outputDir: "../../test-results",
  timeout: 120_000 * slow,
  expect: { timeout: 5000 * slow },
  fullyParallel: false,
  workers: Number(process.env.E2E_WORKERS ?? 4),
  reporter: [["dot"]],
  use: {
    baseURL: "http://localhost:8788",
    viewport: { width: 1440, height: 900 },
    deviceScaleFactor: 2,
    acceptDownloads: true,
    permissions: ["clipboard-read", "clipboard-write"],
    trace: "off",
    actionTimeout: 10_000 * slow,
    launchOptions: { executablePath: process.env.CHROME || undefined, args: ["--no-sandbox", "--use-angle=swiftshader", "--enable-unsafe-swiftshader", "--ignore-gpu-blocklist"] },
  },
  webServer: { command: "npx vite preview --port 8788 --strictPort", cwd: "../..", url: "http://localhost:8788", reuseExistingServer: true },
});
