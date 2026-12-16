import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { chromium, expect } from "@playwright/test";
import { decode } from "@auth/core/jwt";

export async function verifyBrowserRestart({ work, application, origin, password, executablePath, images }) {
  const profile = join(work, "isolated-browser-profile");
  const launch = () => chromium.launchPersistentContext(profile, {
    executablePath, headless: true, viewport: { width: 1440, height: 900 },
  });
  const first = await launch();
  try {
    const page = first.pages()[0];
    await page.goto(origin + "/login");
    await page.getByLabel("Username", { exact: true }).fill("Admin");
    await page.getByLabel("Password", { exact: true }).fill(password);
    await page.getByRole("checkbox", { name: "Remember username on this device" }).check();
    await page.getByRole("button", { name: "Sign in", exact: true }).click();
    await expect(page).toHaveURL(origin + "/dashboard", { timeout: 30_000 });
    const authCookie = (await first.cookies()).find(cookie => cookie.name === "authjs.session-token");
    assert.ok(authCookie?.httpOnly && authCookie.expires === -1);
    const token = await decode({ token: authCookie.value, salt: authCookie.name, secret: process.env.AUTH_SECRET });
    const sessionId = createHash("sha256").update(token.sessionKey).digest("hex");
    const now = Date.now();
    await application.authSession.update({ where: { id: sessionId }, data: {
      authenticatedAt: new Date(now - 16 * 60_000), lastActivityAt: new Date(now - 15 * 60_000 - 5000),
      idleUntil: new Date(now - 5000),
    } });
  } finally {
    await first.close();
  }
  const second = await launch();
  try {
    const page = second.pages()[0];
    await page.goto(origin + "/dashboard");
    await expect(page).toHaveURL(origin + "/login", { timeout: 30_000 });
    await expect(page.getByLabel("Username", { exact: true })).toHaveValue("Admin");
    await expect(page.getByLabel("Password", { exact: true })).toHaveValue("");
    await page.screenshot({ path: join(images, "browser-restart.png"), animations: "disabled" });
    writeFileSync(join(images, "INDEX.md"),
      "# Browser restart\n\n- browser-restart.png — 1440×900, light, Administrator username survives a Chromium process relaunch while expired access is rejected.\n");
  } finally {
    await second.close();
  }
  console.log("PASS real Chromium process close and relaunch, session-only cookie, expired protected access rejected and remembered username retained.");
}
