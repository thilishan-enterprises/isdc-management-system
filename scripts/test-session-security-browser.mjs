import assert from "node:assert/strict";
import { execFileSync, spawn } from "node:child_process";
import { createHash } from "node:crypto";
import { cpSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { createServer } from "node:net";
import { basename, dirname, join, resolve } from "node:path";
import { setTimeout as pause } from "node:timers/promises";
import { chromium, expect } from "@playwright/test";
import { decode } from "@auth/core/jwt";
import { isolatedDatabaseEnvironment } from "./database-target-safety.mjs";

export async function verifySessionBrowser({ work, target, application, database, password, archive, executablePath, scenario,
  production = false, canonicalLoopback = false, prepareSource }) {
  mkdirSync(".next", { recursive: true });
  const stageRoot = realpathSync(".next");
  const source = mkdtempSync(join(stageRoot, "isdc-session-browser-"));
  const images = join(work, "screenshots");
  mkdirSync(images);
  for (const file of ["src", "public", "next.config.ts", "tsconfig.json", "package.json", "package-lock.json"]) {
    cpSync(resolve(file), join(source, file), { recursive: true });
  }
  const config = join(source, "next.config.ts");
  const originalConfig = readFileSync(config, "utf8");
  assert.ok(originalConfig.includes("turbopack: {"));
  writeFileSync(config, originalConfig.replace("turbopack: {", `turbopack: { root: ${JSON.stringify(resolve("."))},`)
    .replace("cacheComponents: true,", scenario ? "cacheComponents: true, devIndicators: false," : "cacheComponents: true,"));
  const layout = join(source, "src/app/layout.tsx");
  const originalLayout = readFileSync(layout, "utf8");
  const fontImport = 'import { Geist, Geist_Mono } from "next/font/google";';
  assert.ok(originalLayout.includes(fontImport));
  // Use browser fallback fonts for synthetic screenshots so the local app makes no font-network requests.
  writeFileSync(layout, originalLayout.replace(fontImport,
    'const Geist = (_options: object) => ({ variable: "" });\nconst Geist_Mono = Geist;'));
  if (scenario) {
    const css = join(source, "src/app/globals.css");
    writeFileSync(css, readFileSync(css, "utf8") + "\n:root { --font-geist-sans: Arial, sans-serif; --font-geist-mono: monospace; }\n");
  }
  if (prepareSource) await prepareSource({ source });
  const probe = createServer();
  await new Promise((done, reject) => probe.once("error", reject).listen(0, "127.0.0.1", done));
  const port = probe.address().port;
  await new Promise(done => probe.close(done));
  // NextURL canonicalizes loopback hosts to localhost in Auth.js route handlers.
  const origin = `http://${canonicalLoopback ? "localhost" : "127.0.0.1"}:${port}`;
  const nextCli = resolve("node_modules/next/dist/bin/next");
  const environment = {
    ...isolatedDatabaseEnvironment(target), AUTH_URL: origin, NEXT_TELEMETRY_DISABLED: "1",
    NODE_ENV: production ? "production" : "development",
    ...(prepareSource ? { REPORT_LOADING_TEST: "1" } : {}),
  };
  if (production) {
    execFileSync(process.execPath, [nextCli, "build"], { cwd: source, env: environment, windowsHide: true, stdio: "inherit", timeout: 240_000 });
  }
  const server = spawn(process.execPath, [nextCli, production ? "start" : "dev", "--hostname", "127.0.0.1", "--port", String(port)], {
    cwd: source, windowsHide: true, env: environment,
    stdio: ["ignore", "pipe", "pipe"],
  });
  let log = "";
  let initialLog = "";
  for (const stream of [server.stdout, server.stderr]) stream.on("data", data => {
    if (initialLog.length < 5_000) initialLog += data;
    log = (log + data).slice(-8_000);
  });
  let browser;
  try {
    const startupDeadline = Date.now() + 60_000;
    let ready = false;
    while (!ready && Date.now() < startupDeadline && server.exitCode === null) {
      try { ready = (await fetch(origin + "/api/auth/csrf", { signal: AbortSignal.timeout(10_000) })).ok; }
      catch { /* Wait for the disposable application. */ }
      if (!ready) await pause(500);
    }
    assert.ok(ready, "Isolated Next.js server did not start.");
    browser = await chromium.launch({ executablePath, headless: true });
    if (scenario) {
      await scenario({ browser, origin, application, database, password, images });
      mkdirSync(dirname(archive), { recursive: true });
      execFileSync("tar.exe", ["-a", "-c", "-f", archive, "-C", images, "."], { windowsHide: true });
      console.log(`PASS isolated ${production ? "production" : "development"} browser verification. Screenshot archive ${archive}`);
      return;
    }
    const desktop = await browser.newContext({ viewport: { width: 1440, height: 900 }, timezoneId: "America/Los_Angeles" });
    const mobile = await browser.newContext({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true, timezoneId: "Pacific/Honolulu" });
    const admin = await desktop.newPage();
    const staff = await mobile.newPage();
    for (const page of [admin, staff]) page.setDefaultTimeout(45_000);

    const logIn = async (page, username, destination = "dashboard") => {
      assert.equal((await page.goto(origin + "/login"))?.status(), 200);
      if (username !== "Admin") await page.getByText("Staff", { exact: true }).click();
      await page.getByLabel("Username", { exact: true }).fill(username);
      await page.getByLabel("Password", { exact: true }).fill(password);
      await page.getByRole("button", { name: /^sign in$/i }).click();
      await expect(page).toHaveURL(new RegExp("/" + destination + "(?:$|[?#])"));
    };
    const age = async (page, userId, mode, remaining) => {
      const cookie = (await page.context().cookies()).find(item => item.name === "authjs.session-token");
      assert.ok(cookie);
      const token = await decode({ token: cookie.value, salt: cookie.name, secret: process.env.AUTH_SECRET });
      assert.equal(token?.id, userId);
      assert.equal(typeof token.sessionKey, "string");
      const id = createHash("sha256").update(token.sessionKey).digest("hex");
      const now = Date.now();
      // Reposition deadlines only in the synthetic database. The application uses the real server clock.
      await application.authSession.update({ where: { id }, data: {
        authenticatedAt: new Date(now - 16 * 60_000),
        lastActivityAt: new Date(now - (mode === "midnight" ? 1_000 : 15 * 60_000 - remaining)),
        idleUntil: new Date(now + (mode === "midnight" ? 14 * 60_000 : remaining)),
        midnightAt: new Date(now + (mode === "midnight" ? remaining : 16 * 60_000)),
        absoluteUntil: new Date(now + 20 * 60_000),
      } });
    };
    await logIn(admin, "Admin");
    const cookie = (await desktop.cookies()).find(item => item.name === "authjs.session-token");
    assert.ok(cookie?.httpOnly && cookie.sameSite === "Lax" && cookie.expires === -1);
    await admin.request.get(origin + "/api/auth/session");
    assert.equal((await desktop.cookies()).find(item => item.name === "authjs.session-token").expires, -1);
    await admin.reload();
    await expect(admin).toHaveURL(/\/dashboard$/);
    await logIn(staff, "Staff");
    await staff.evaluate(() => { localStorage.setItem("theme", "dark"); });
    await staff.reload();
    await expect(staff.locator("html")).toHaveClass(/dark/);

    // Compile and warm the protected workspace before moving clocks close to the boundary.
    const tab = await desktop.newPage();
    await tab.goto(origin + "/dashboard");
    await expect(tab).toHaveURL(/\/dashboard$/);
    const overflowBefore = await admin.locator("body").evaluate(body => getComputedStyle(body).overflow);
    await age(admin, "admin", "idle", 90_000);
    await admin.reload();
    const idleDialog = admin.getByRole("alertdialog", { name: "Your session is about to expire" });
    await expect(idleDialog).toBeVisible();
    const initialTiming = await (await tab.request.get(origin + "/api/session-activity")).json();
    const polledTiming = await (await tab.request.get(origin + "/api/session-activity")).json();
    assert.equal(polledTiming.idleUntil, initialTiming.idleUntil);
    assert.equal((await tab.request.post(origin + "/api/session-activity", {
      headers: { origin: "https://example.invalid", "sec-fetch-site": "cross-site" },
      data: { idleUntil: initialTiming.idleUntil, explicit: true },
    })).status(), 403);
    await idleDialog.getByRole("button", { name: "Continue Session" }).focus();
    await admin.screenshot({ path: join(images, "01-desktop-admin-inactivity.png"), caret: "initial" });
    await admin.keyboard.press("Enter");
    await expect(idleDialog).toHaveCount(0);
    await expect.poll(() => admin.locator("body").evaluate(body => getComputedStyle(body).overflow)).toBe(overflowBefore);
    const sharedTiming = await (await tab.request.get(origin + "/api/session-activity")).json();
    assert.ok(sharedTiming.idleUntil > initialTiming.idleUntil);
    await age(admin, "admin", "idle", 60_000);
    await admin.reload();
    await expect(idleDialog).toBeVisible();
    await idleDialog.getByRole("button", { name: "Sign Out Now" }).click();
    await expect(admin).toHaveURL(/\/login(?:\?|$)/);
    await expect(tab).toHaveURL(/\/login(?:\?|$)/);
    assert.equal((await desktop.cookies()).find(item => item.name === "authjs.session-token"), undefined);
    await logIn(admin, "Admin");
    await admin.bringToFront();
    await age(admin, "admin", "idle", 6_000);
    await admin.evaluate(() => window.dispatchEvent(new Event("focus")));
    await expect(admin.getByRole("alertdialog", { name: "Your session is about to expire" })).toBeVisible();
    await expect(admin).toHaveURL(/\/login(?:\?|$)/, { timeout: 15_000 });

    await staff.bringToFront();
    await age(staff, "staff", "midnight", 90_000);
    await staff.reload();
    const midnightDialog = staff.getByRole("alertdialog", { name: "Daily session ending" });
    await expect(midnightDialog).toBeVisible();
    await expect(midnightDialog.getByRole("button", { name: "Continue Session" })).toHaveCount(0);
    await staff.screenshot({ path: join(images, "02-mobile-staff-midnight.png"), caret: "initial" });
    await age(staff, "staff", "midnight", -1);
    await staff.evaluate(() => window.dispatchEvent(new Event("focus")));
    await expect(staff).toHaveURL(/\/login(?:\?|$)/);
    await staff.goto(origin + "/dashboard");
    await expect(staff).toHaveURL(/\/login(?:\?|$)/);
    await staff.screenshot({ path: join(images, "03-mobile-expired-login.png"), caret: "initial" });
    await logIn(staff, "Restricted", "change-password");
    await staff.goto(origin + "/dashboard");
    await expect(staff).toHaveURL(/\/change-password$/);
    await expect(staff.getByRole("heading", { name: "Change password" })).toBeVisible();
    const restrictedBefore = await application.user.findUniqueOrThrow({
      where: { id: "restricted" }, select: { sessionVersion: true, mustChangePassword: true },
    });
    let expiredActionSent = false;
    await staff.route(origin + "/change-password", async route => {
      if (route.request().method() === "POST") {
        await age(staff, "restricted", "idle", -1);
        expiredActionSent = true;
      }
      await route.continue();
    });
    await staff.getByLabel("Current password", { exact: true }).filter({ visible: true }).fill(password);
    await staff.getByLabel("New password", { exact: true }).filter({ visible: true }).fill("Synthetic unused alternate pass");
    await staff.getByLabel("Confirm new password", { exact: true }).filter({ visible: true }).fill("Synthetic unused alternate pass");
    await staff.getByRole("button", { name: "Change password and sign in again" }).click();
    await expect(staff).toHaveURL(/\/login(?:\?|$)/);
    assert.ok(expiredActionSent);
    assert.deepEqual(await application.user.findUniqueOrThrow({
      where: { id: "restricted" }, select: { sessionVersion: true, mustChangePassword: true },
    }), restrictedBefore);

    writeFileSync(join(images, "INDEX.md"), [
      "# Phase 3B synthetic session verification", "",
      "- 01-desktop-admin-inactivity.png — 1440×900, ADMIN, light, keyboard focus on Continue Session.",
      "- 02-mobile-staff-midnight.png — 390×844, STAFF, dark, midnight countdown with sign-out.",
      "- 03-mobile-expired-login.png — 390×844, former STAFF session, dark preference, direct Dashboard request after expiry.",
    ].join("\n") + "\n");
    mkdirSync(dirname(archive), { recursive: true });
    execFileSync("tar.exe", ["-a", "-c", "-f", archive, "-C", images, "."], { windowsHide: true });
    console.log(`PASS disposable authenticated desktop/mobile session checks. Screenshot archive ${archive}`);
  } catch (error) {
    console.error((initialLog + "\n" + log).replace(/postgresql:\/\/[^\s]+/g, "[disposable URL]"));
    if (scenario) throw new Error(String(error?.message ?? error).replaceAll(password, "[synthetic password]"));
    throw error;
  } finally {
    if (browser) await browser.close();
    if (server.exitCode === null) {
      if (process.platform === "win32") execFileSync("taskkill.exe", ["/pid", String(server.pid), "/T", "/F"], { windowsHide: true, stdio: "ignore" });
      else server.kill();
    }
    const actual = realpathSync(source);
    assert.equal(dirname(actual), stageRoot);
    assert.match(basename(actual), /^isdc-session-browser-[A-Za-z0-9]+$/);
    rmSync(actual, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
  }
}
