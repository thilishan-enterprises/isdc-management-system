import { test as base, expect, type BrowserContext, type Page } from "@playwright/test";
import { mkdtemp, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";

type ShellFixtures = {
  shellContext: BrowserContext;
  page: Page;
};

export const test = base.extend<ShellFixtures>({
  shellContext: async ({ playwright, browserName, channel, headless, launchOptions, baseURL, viewport, isMobile, hasTouch }, provide) => {
    if (browserName !== "chromium") {
      throw new Error(`The shell browser fixture requires Chromium, received ${browserName}.`);
    }

    const userDataDir = await mkdtemp(path.join(os.tmpdir(), "isdc-shell-chrome-profile-"));
    let context: BrowserContext | undefined;

    try {
      context = await playwright.chromium.launchPersistentContext(userDataDir, {
        ...launchOptions,
        channel,
        headless,
        baseURL,
        viewport,
        isMobile,
        hasTouch,
      });
      await provide(context);
    } finally {
      try {
        await context?.close();
      } finally {
        await rm(userDataDir, { recursive: true, force: true });
      }
    }
  },
  page: async ({ shellContext }, provide) => {
    const [page] = shellContext.pages();
    if (!page) throw new Error("Persistent Chrome context did not create its initial page.");
    await provide(page);
  },
});

export { expect, type Page };
