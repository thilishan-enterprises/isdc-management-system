import { defineConfig } from "@playwright/test";

const baseURL = process.env.RETURNS_E2E_ORIGIN;
const htmlOutputFolder = process.env.PLAYWRIGHT_HTML_OUTPUT_DIR ?? "playwright-report";
if (!baseURL || !/^http:\/\/127\.0\.0\.1:\d+$/.test(baseURL)) {
  throw new Error("Start browser tests through the isolated Returns harness.");
}

export default defineConfig({
  testDir: "./tests/e2e",
  workers: 1,
  retries: 0,
  timeout: 45_000,
  expect: { timeout: 10_000 },
  reporter: [["list"], ["html", { open: "never", outputFolder: htmlOutputFolder }]],
  use: {
    baseURL,
    channel: "chrome",
    screenshot: "only-on-failure",
    // Authentication inputs and session cookies must stay out of artifacts.
    trace: "off",
  },
  projects: [
    { name: "desktop", use: { viewport: { width: 1440, height: 900 } } },
    { name: "mobile", use: { viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true } },
  ],
});
