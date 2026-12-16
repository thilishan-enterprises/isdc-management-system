import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { decode } from "@auth/core/jwt";
import { expect as baseExpect } from "@playwright/test";

const expect = baseExpect.configure({ timeout: 20_000 });
const preference = "isdc.login.usernames.v1";

export async function verifyLogin({ browser, origin, application, password, images }) {
  const { passwordHash } = await application.user.findUniqueOrThrow({ where: { id: "admin" }, select: { passwordHash: true } });
  await application.user.create({ data: { username: "Another Admin", passwordHash, role: "ADMIN" } });
  const desktop = await browser.newContext({ viewport: { width: 1440, height: 900 } });
  const page = await desktop.newPage();
  const errors = new Set();
  const watch = target => target.on("pageerror", error => errors.add(error.message.split("\n")[0]));
  watch(page);
  const username = target => target.getByLabel("Username", { exact: true }).filter({ visible: true });
  const secret = target => target.getByLabel("Password", { exact: true }).filter({ visible: true });
  const remember = target => target.getByRole("checkbox", { name: "Remember username on this device" });
  const saved = target => target.evaluate(key => JSON.parse(localStorage.getItem(key) ?? "{}"), preference);
  const shot = (target, name) => target.screenshot({ path: join(images, name + ".png"), animations: "disabled", caret: "initial" });
  const select = (target, role, touch = false) => {
    const label = target.getByText(role, { exact: true });
    return touch ? label.tap() : label.click();
  };
  const submit = (target, touch = false) => {
    const button = target.getByRole("button", { name: "Sign in", exact: true });
    return touch ? button.tap() : button.click();
  };
  const signIn = async (target, account, role, destination = "dashboard", touch = false) => {
    await select(target, role, touch);
    await username(target).fill(account);
    await secret(target).fill(password);
    await submit(target, touch);
    await expect(target).toHaveURL(origin + "/" + destination);
  };
  const go = (target, path) => target.goto(origin + path);
  const signOut = async target => {
    await target.getByRole("button", { name: "Open account menu" }).click();
    await target.getByRole("menuitem", { name: "Sign out", exact: true }).click();
    await expect(target).toHaveURL(/\/login\?notice=signedOut/);
  };

  await go(page, "/");
  await expect(page).toHaveURL(origin + "/login");
  await expect(username(page)).toHaveValue("");
  await expect(remember(page)).not.toBeChecked();
  await shot(page, "01-desktop-light");
  await page.getByRole("button", { name: "Switch to dark mode" }).click();
  await expect(page.locator("html")).toHaveClass(/dark/);
  await shot(page, "02-desktop-dark");

  await username(page).fill("Admin");
  await secret(page).fill(password);
  await page.getByRole("radio", { name: "Administrator" }).focus();
  await page.keyboard.press("ArrowRight");
  await expect(page.getByRole("radio", { name: "Staff" })).toBeChecked();
  await expect(secret(page)).toHaveValue("");
  await remember(page).click();
  await username(page).fill("Admin");
  await secret(page).fill(password);
  await submit(page);
  await expect(page.getByRole("alert").filter({ hasText: "Sign-in failed" })).toBeVisible();
  assert.deepEqual(await saved(page), {});
  await expect(username(page)).toHaveValue("Admin");
  await expect(secret(page)).toHaveValue("");
  await shot(page, "07-generic-error");

  await select(page, "Administrator");
  await remember(page).click();
  await application.$executeRaw`CREATE FUNCTION reject_phase3d_session_event() RETURNS trigger LANGUAGE plpgsql AS $$
    BEGIN IF NEW.kind = 'SIGN_IN' THEN RAISE EXCEPTION 'Synthetic sign-in persistence failure'; END IF;
    RETURN NEW; END $$`;
  await application.$executeRaw`CREATE TRIGGER reject_phase3d_session_event BEFORE INSERT ON "AuthSecurityEvent"
    FOR EACH ROW EXECUTE FUNCTION reject_phase3d_session_event()`;
  await username(page).fill("Admin");
  await secret(page).fill(password);
  await submit(page);
  await expect(page.getByRole("alert").filter({ hasText: "temporarily unavailable" })).toBeVisible();
  assert.deepEqual(await saved(page), {});
  assert.equal((await desktop.cookies()).some(item => item.name === "authjs.session-token"), false);
  await application.$executeRaw`DROP TRIGGER reject_phase3d_session_event ON "AuthSecurityEvent"`;
  await username(page).fill("  Admin  ");
  await secret(page).fill(password);
  await page.keyboard.press("Enter");
  await expect(page).toHaveURL(origin + "/dashboard");
  assert.deepEqual(await saved(page), { version: 1, ADMIN: "Admin" });
  const cookie = (await desktop.cookies()).find(item => item.name === "authjs.session-token");
  assert.ok(cookie?.httpOnly && cookie.sameSite === "Lax" && cookie.expires === -1);
  await go(page, "/login");
  await expect(page).toHaveURL(origin + "/dashboard");
  await go(page, "/");
  await expect(page).toHaveURL(origin + "/dashboard");
  await signOut(page);
  await expect(username(page)).toHaveValue("Admin");
  await expect(remember(page)).toBeChecked();
  await shot(page, "05-remembered-admin");
  await select(page, "Staff");
  await expect(username(page)).toHaveValue("");
  await remember(page).click();
  await username(page).fill("Staff");
  await secret(page).fill(password);
  await submit(page);
  await expect(page).toHaveURL(origin + "/dashboard");
  assert.deepEqual(await saved(page), { version: 1, ADMIN: "Admin", STAFF: "Staff" });
  await signOut(page);
  await select(page, "Staff");
  await expect(username(page)).toHaveValue("Staff");
  await shot(page, "06-forget-staff");
  await page.getByRole("button", { name: "Forget saved username" }).click();
  assert.deepEqual(await saved(page), { version: 1, ADMIN: "Admin" });
  await select(page, "Administrator");
  await username(page).fill("Another Admin");
  await secret(page).fill("Incorrect synthetic credential");
  await submit(page);
  await expect(page.getByRole("alert").filter({ hasText: "Sign-in failed" })).toBeVisible();
  assert.deepEqual(await saved(page), { version: 1, ADMIN: "Admin" });
  await signIn(page, "Another Admin", "Administrator");
  assert.deepEqual(await saved(page), { version: 1, ADMIN: "Another Admin" });
  await signOut(page);
  await expect(username(page)).toHaveValue("Another Admin");
  await remember(page).click();
  assert.deepEqual(await saved(page), {});

  const restrict = await browser.newContext();
  const restricted = await restrict.newPage();
  watch(restricted);
  await go(restricted, "/login");
  await signIn(restricted, "Restricted", "Staff", "change-password");
  await go(restricted, "/");
  await expect(restricted).toHaveURL(origin + "/change-password");
  await go(restricted, "/login");
  await expect(restricted).toHaveURL(origin + "/change-password");
  await expect(restricted.getByRole("heading", { name: "Change password" })).toBeVisible();
  await shot(restricted, "10-mandatory-password");
  const replacement = password + " replaced";
  await restricted.getByLabel("Current password", { exact: true }).filter({ visible: true }).fill(password);
  await restricted.getByLabel("New password", { exact: true }).filter({ visible: true }).fill(replacement);
  await restricted.getByLabel("Confirm new password", { exact: true }).filter({ visible: true }).fill(replacement);
  await restricted.getByRole("button", { name: "Change password and sign in again" }).click();
  await expect(restricted.getByRole("status").filter({ hasText: "Your password has been changed" })).toBeVisible();
  assert.deepEqual(await saved(restricted), {});

  for (const width of [360, 390, 430]) {
    const context = await browser.newContext({ viewport: { width, height: 790 }, isMobile: true, hasTouch: true });
    const target = await context.newPage();
    watch(target);
    if (width === 430) {
      await target.addInitScript(() => Object.defineProperty(window, "localStorage", { get() { throw new Error("Storage unavailable"); } }));
    } else if (width === 390) {
      await target.addInitScript(key => localStorage.setItem(key, "{INVALID"), preference);
    }
    await go(target, "/");
    await expect(username(target)).toHaveValue("");
    await expect(remember(target)).not.toBeChecked();
    assert.ok(await target.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth));
    if (width === 360) await shot(target, "03-mobile-administrator");
    await select(target, "Staff", true);
    await expect(target.getByRole("radio", { name: "Staff" })).toBeChecked();
    if (width === 390) await shot(target, "04-mobile-staff");
    await secret(target).fill(password);
    await target.getByRole("button", { name: "Show password" }).tap();
    await expect(secret(target)).toHaveAttribute("type", "text");
    await target.getByRole("button", { name: "Hide password" }).tap();
    await expect(secret(target)).toHaveAttribute("type", "password");
    await remember(target).tap();
    await expect(remember(target)).toBeChecked();
    await signIn(target, width === 360 ? "Admin" : "Staff", width === 360 ? "Administrator" : "Staff", "dashboard", true);
    await context.close();
  }

  for (const reason of ["inactivity", "midnight"]) {
    await go(page, "/login");
    await remember(page).click();
    await signIn(page, "Admin", "Administrator");
    const current = (await desktop.cookies()).find(item => item.name === "authjs.session-token");
    const token = await decode({ token: current.value, salt: current.name, secret: process.env.AUTH_SECRET });
    const id = createHash("sha256").update(token.sessionKey).digest("hex");
    const now = Date.now();
    await application.authSession.update({ where: { id }, data: {
      authenticatedAt: new Date(now - 960_000),
      lastActivityAt: new Date(now - (reason === "inactivity" ? 890_000 : 2_000)),
      idleUntil: new Date(now + (reason === "inactivity" ? 6_000 : 600_000)),
      midnightAt: new Date(now + (reason === "midnight" ? 6_000 : 600_000)),
      absoluteUntil: new Date(now + 900_000),
    } });
    await page.reload();
    await expect(page).toHaveURL(new RegExp("/login\\?notice=" + reason));
    await expect(username(page)).toHaveValue("Admin");
    assert.equal((await desktop.cookies()).some(item => item.name === "authjs.session-token"), false);
    await shot(page, reason === "inactivity" ? "08-inactivity" : "09-midnight");
    // Leave the next loop with a clean opt-in state.
    await page.getByRole("button", { name: "Forget saved username" }).click();
  }

  const failing = await browser.newContext();
  async function direct(role, account = "Staff") {
    const { csrfToken } = await (await failing.request.get(origin + "/api/auth/csrf")).json();
    return failing.request.post(origin + "/api/auth/callback/credentials", { maxRedirects: 0, form: {
      csrfToken, username: account, password, ...(role === undefined ? {} : { role }),
      callbackUrl: "https://example.invalid/escape",
    } });
  }
  const baseline = await application.authSession.count();
  const failedBefore = await application.authSecurityEvent.count({ where: { kind: "SIGN_IN_FAILED" } });
  for (const [index, role] of [undefined, "administrator", "ADMIN", '["STAFF"]', "ADMIN"].entries()) {
    const response = await direct(role, index === 1 ? "sTaFf" : "Staff");
    assert.match(response.headers().location, /error=CredentialsSignin/);
  }
  const blocked = await direct("STAFF");
  assert.match(blocked.headers().location, /error=CredentialsSignin/);
  assert.equal(await application.authSecurityEvent.count({ where: { kind: "SIGN_IN_FAILED" } }), failedBefore + 5);
  assert.ok(await application.authSecurityEvent.count({ where: { kind: "SIGN_IN_THROTTLED" } }));
  assert.equal(await application.authSession.count(), baseline);
  assert.equal((await failing.cookies()).some(item => item.name === "authjs.session-token"), false);
  const safe = await direct("ADMIN", "Admin");
  assert.equal(new URL(safe.headers().location, origin).origin, origin);
  assert.ok((await failing.cookies()).some(item => item.name === "authjs.session-token"));
  await application.user.update({ where: { id: "admin" }, data: { sessionVersion: { increment: 1 } } });
  const revoked = await failing.newPage();
  await go(revoked, "/");
  await expect(revoked).toHaveURL(origin + "/login");
  assert.deepEqual([...errors].filter(message => !message.includes("validate instant") && !message.includes("validate `instant`")), []);
  writeFileSync(join(images, "INDEX.md"), [
    "# Phase 3D synthetic screenshots", "",
    "- 01 Desktop light login, 1440×900.",
    "- 02 Desktop dark login, 1440×900.",
    "- 03 Mobile Administrator selection, 360×790.",
    "- 04 Mobile Staff selection, 390×790.",
    "- 05 Remembered canonical Administrator username.",
    "- 06 Independent Staff preference and Forget saved username.",
    "- 07 Generic incorrect-role error.",
    "- 08 Inactivity sign-in message.",
    "- 09 Midnight sign-in message.",
    "- 10 Mandatory password-change page.",
  ].join("\n") + "\n");
}
