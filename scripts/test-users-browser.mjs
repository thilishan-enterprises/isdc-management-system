import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { expect as baseExpect } from "@playwright/test";
import { decode } from "@auth/core/jwt";

const expect = baseExpect.configure({ timeout: 20_000 });

export async function verifyUsers({ browser, origin, application, password, images }) {
  await application.employee.createMany({ data: [
    { id: "phase-clerk", fullName: "Synthetic Clerk" },
    { id: "phase-legacy-link", fullName: "Synthetic Legacy Link" },
    { id: "phase-inactive", fullName: "Synthetic Inactive", isActive: false },
  ] });
  const { passwordHash } = await application.user.findUniqueOrThrow({ where: { id: "staff" }, select: { passwordHash: true } });
  await application.user.createMany({ data: [
    { id: "phase-history", username: "Phase Historical", passwordHash, role: "STAFF" },
    { id: "phase-legacy", username: "Phase Legacy", passwordHash, role: "STAFF" },
    { id: "phase-ineligible", username: "Phase Ineligible", passwordHash, role: "STAFF", employeeId: "phase-inactive" },
    ...Array.from({ length: 12 }, (_, i) => ({ username: `Synthetic Page ${i + 1}`, passwordHash, role: "STAFF", isActive: i % 2 === 0 })),
  ] });
  await application.auditLog.createMany({ data: [
    { userId: "staff", action: "CUSTOMER_UPDATED", entityType: "Customer", entityId: "synthetic-customer",
      afterData: { approvedByUserId: "phase-history" } },
    ...Array.from({ length: 11 }, (_, i) => ({ userId: "admin", action: "USER_USERNAME_CHANGED", entityType: "User",
      entityId: "phase-history", reason: "Account administration", beforeData: { username: `Prior ${i}`, passwordHash },
      afterData: { username: `Next ${i}`, passwordHash }, createdAt: new Date(Date.now() - i * 1000) })),
  ] });
  const desktop = await browser.newContext({ viewport: { width: 1440, height: 900 } });
  const admin = await desktop.newPage();
  const staffContext = await browser.newContext();
  const staff = await staffContext.newPage();
  const runtimeErrors = new Set();
  const watch = page => {
    page.on("pageerror", error => runtimeErrors.add(error.message.split("\n")[0]));
    page.on("console", message => {
      if (message.type() === "error" && !message.text().startsWith("Failed to load resource")) {
        runtimeErrors.add(message.text().split("\n")[0]);
      }
    });
  };
  watch(admin);
  watch(staff);
  const logIn = async (page, username, secret = password, destination = "/dashboard") => {
    await page.goto(origin + "/login");
    if (username === "Staff") await page.getByText("Staff", { exact: true }).click();
    await page.getByLabel("Username", { exact: true }).filter({ visible: true }).fill(username);
    await page.getByLabel("Password", { exact: true }).filter({ visible: true }).fill(secret);
    await page.getByRole("button", { name: /^sign in$/i }).click();
    await expect(page).toHaveURL(origin + destination);
  };
  const usersLink = page => page.getByRole("link", { name: "Users", exact: true });
  const drawer = page => page.getByRole("dialog", { name: "User Details" });
  const alert = (page, name) => page.getByRole("alertdialog", { name });
  const cell = (page, name) => page.getByRole("cell", { name, exact: true });
  const openAccount = async (page, name) => {
    await page.goto(origin + "/users?q=" + encodeURIComponent(name));
    await cell(page, name).click();
    await expect(drawer(page).getByText(name, { exact: true }).first()).toBeVisible();
  };
  const choose = async (page, button, option) => {
    await button.click();
    await page.getByRole("option", { name: option, exact: true }).click();
  };
  const setReason = async (page, dialog, reason) => choose(page, dialog.getByLabel("Administrative reason"), reason);
  const capture = (page, file) => page.screenshot({ path: join(images, file), caret: "initial", animations: "disabled" });

  await logIn(admin, "Admin");
  await expect(usersLink(admin)).toBeVisible();
  await usersLink(admin).click();
  await expect(admin.getByRole("heading", { name: "Users", exact: true })).toBeVisible();
  await expect(admin.getByText("Total users", { exact: true })).toBeVisible();
  const eligibleCount = 11;
  await expect(admin.getByText(`${eligibleCount} eligible for sign-in`, { exact: true })).toBeVisible();
  await capture(admin, "01-users-desktop-light.png");
  await admin.setViewportSize({ width: 1080, height: 760 });
  await expect(admin.getByRole("heading", { name: "Users", exact: true })).toBeVisible();
  await expect(admin.getByRole("table")).toBeVisible();
  assert.ok(await admin.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth));
  await capture(admin, "07-users-narrow-desktop.png");
  await admin.setViewportSize({ width: 1440, height: 900 });
  await logIn(staff, "Staff");
  await expect(usersLink(staff)).toHaveCount(0);
  await staff.goto(origin + "/users");
  await expect(staff).toHaveURL(origin + "/dashboard");
  await admin.goto(origin + "/users?size=10&page=2");
  await expect(admin.getByText("Page 2 of 2", { exact: true })).toBeVisible();
  await admin.goto(origin + "/users?role=ADMIN");
  await expect(cell(admin, "Admin")).toBeVisible();
  await expect(cell(admin, "Synthetic Page 1")).toHaveCount(0);
  await admin.goto(origin + "/users?accountStatus=inactive");
  await expect(cell(admin, "Synthetic Page 2")).toBeVisible();
  await expect(cell(admin, "Admin")).toHaveCount(0);
  await admin.goto(origin + "/users?association=unlinked&q=Phase");
  await expect(cell(admin, "Phase Legacy")).toBeVisible();
  await expect(cell(admin, "Phase Ineligible")).toHaveCount(0);
  await admin.goto(origin + "/users?q=Synthetic Inactive");
  await expect(cell(admin, "Phase Ineligible")).toBeVisible();
  await expect(cell(admin, "Employee inactive")).toBeVisible();
  console.log("PASS Users directory authorization, statistics, filtering, pagination and eligibility.");

  await openAccount(admin, "Phase Historical");
  await expect(drawer(admin).getByText("Existing account references protect this association from change.")).toBeVisible();
  await expect(drawer(admin).getByRole("button", { name: "Associate employee" })).toHaveCount(0);
  await choose(admin, drawer(admin).getByLabel("Audit event"), "Role changed");
  await expect(drawer(admin).getByText("No matching administrative events.")).toBeVisible();
  await drawer(admin).getByRole("button", { name: "Clear history filters" }).click();
  await expect(drawer(admin).getByText("Page 1 of 2", { exact: true })).toBeVisible();
  await drawer(admin).getByRole("button", { name: "Next" }).click();
  await expect(drawer(admin).getByText("Page 2 of 2", { exact: true })).toBeVisible();
  assert.ok(!(await drawer(admin).innerText()).includes(passwordHash));
  await capture(admin, "02-user-audit-desktop-light.png");
  await drawer(admin).getByRole("button", { name: "Close", exact: true }).click();
  await expect(drawer(admin)).toHaveCount(0);
  await openAccount(admin, "Phase Legacy");
  await drawer(admin).getByRole("button", { name: "Associate employee" }).click();
  const association = alert(admin, "Associate employee");
  await association.getByRole("combobox", { name: /^Employee:/ }).click();
  await admin.getByRole("option", { name: "Synthetic Legacy Link", exact: true }).click();
  await association.getByRole("button", { name: "Associate employee", exact: true }).click();
  await expect(association).toHaveCount(0);
  assert.equal((await application.user.findUniqueOrThrow({ where: { id: "phase-legacy" } })).employeeId, "phase-legacy-link");
  await drawer(admin).getByRole("button", { name: "Close", exact: true }).click();
  await admin.getByRole("button", { name: "Add User", exact: true }).click();
  await capture(admin, "05-create-user-empty.png");
  let form = alert(admin, "Add user");
  await choose(admin, form.getByLabel("Role", { exact: true }), "Administrator");
  await form.getByLabel("Username", { exact: true }).fill("Phase Admin");
  await form.getByLabel("Temporary password", { exact: true }).fill(password);
  await form.getByLabel("Confirm temporary password", { exact: true }).fill(password);
  const actionRequestPromise = admin.waitForRequest(request => request.method() === "POST" && !!request.headers()["next-action"]);
  await form.getByRole("button", { name: "Create user", exact: true }).click();
  const actionRequest = await actionRequestPromise;
  await expect(form).toHaveCount(0);
  const adminCreated = await application.user.findUniqueOrThrow({ where: { username: "Phase Admin" } });
  assert.equal(adminCreated.role, "ADMIN");
  assert.equal(adminCreated.mustChangePassword, true);
  const replay = await staff.request.post(actionRequest.url(), {
    headers: { "next-action": actionRequest.headers()["next-action"], "content-type": actionRequest.headers()["content-type"], origin },
    data: actionRequest.postDataBuffer(),
  });
  assert.ok(replay.status() < 500);
  const replayRedirect = replay.headers()["x-action-redirect"] ?? replay.headers().location ?? "";
  assert.match(replayRedirect, /\/dashboard/);
  assert.equal(await application.auditLog.count({ where: { entityId: adminCreated.id, action: "USER_CREATED" } }), 1);

  await admin.getByRole("button", { name: "Add User", exact: true }).click();
  form = alert(admin, "Add user");
  await form.getByLabel("Username", { exact: true }).fill("Phase Clerk");
  await form.getByLabel("Temporary password", { exact: true }).fill(password);
  await form.getByLabel("Confirm temporary password", { exact: true }).fill(password);
  await form.getByRole("button", { name: "Create user", exact: true }).click();
  await expect(form.getByRole("alert")).toHaveText("Select an eligible employee.");
  await form.getByRole("combobox", { name: /^Employee:/ }).click();
  await admin.getByRole("option", { name: "Synthetic Clerk", exact: true }).click();
  await form.getByRole("button", { name: "Create user", exact: true }).click();
  await expect(form).toHaveCount(0);
  const clerk = await application.user.findUniqueOrThrow({ where: { username: "Phase Clerk" } });
  assert.equal(clerk.employeeId, "phase-clerk");

  await openAccount(admin, "Phase Clerk");
  await drawer(admin).getByRole("button", { name: "Edit username" }).click();
  form = alert(admin, "Edit username");
  await application.user.update({ where: { id: clerk.id }, data: { sessionVersion: { increment: 1 } } });
  await form.getByLabel("Username", { exact: true }).fill("Phase Stale Edit");
  await form.getByRole("button", { name: "Edit username" }).click();
  await expect(form.getByRole("alert")).toHaveText("The account changed. Refresh before trying again.");
  assert.equal((await application.user.findUniqueOrThrow({ where: { id: clerk.id } })).username, "Phase Clerk");
  await form.getByRole("button", { name: "Cancel", exact: true }).click();
  await drawer(admin).getByRole("button", { name: "Edit username" }).click();
  form = alert(admin, "Edit username");
  await form.getByLabel("Username", { exact: true }).fill("phase admin");
  await form.getByRole("button", { name: "Edit username" }).click();
  await expect(form.getByRole("alert")).toHaveText("That username is already in use.");
  await form.getByLabel("Username", { exact: true }).fill("Phase Clerk Renamed");
  await form.getByRole("button", { name: "Edit username" }).click();
  await expect(form).toHaveCount(0);
  await expect(drawer(admin).getByText("Phase Clerk Renamed", { exact: true }).first()).toBeVisible();
  await drawer(admin).getByRole("button", { name: "Change role" }).click();
  form = alert(admin, "Change role");
  await choose(admin, form.getByLabel("New role"), "Administrator");
  await setReason(admin, form, "Access review");
  await application.$executeRaw`CREATE FUNCTION reject_phase3c_audit() RETURNS trigger LANGUAGE plpgsql AS $$
    BEGIN IF NEW.action = 'USER_ROLE_CHANGED' THEN RAISE EXCEPTION 'Synthetic audit failure'; END IF; RETURN NEW; END $$`;
  await application.$executeRaw`CREATE TRIGGER reject_phase3c_audit BEFORE INSERT ON "AuditLog"
    FOR EACH ROW EXECUTE FUNCTION reject_phase3c_audit()`;
  await form.getByRole("button", { name: "Change role" }).click();
  await expect(form.getByRole("alert")).toContainText("outcome could not be confirmed");
  assert.equal((await application.user.findUniqueOrThrow({ where: { id: clerk.id } })).role, "STAFF");
  await application.$executeRaw`DROP TRIGGER reject_phase3c_audit ON "AuditLog"`;
  await form.getByRole("button", { name: "Change role" }).click();
  await expect(form).toHaveCount(0);
  assert.equal((await application.user.findUniqueOrThrow({ where: { id: clerk.id } })).role, "ADMIN");
  await drawer(admin).getByRole("button", { name: "Deactivate account" }).click();
  form = alert(admin, "Deactivate account");
  await setReason(admin, form, "Employment change");
  await form.getByRole("button", { name: "Deactivate account" }).click();
  await expect(form).toHaveCount(0);
  await drawer(admin).getByRole("button", { name: "Activate account" }).click();
  form = alert(admin, "Activate account");
  await setReason(admin, form, "Access review");
  await form.getByRole("button", { name: "Activate account" }).click();
  await expect(form).toHaveCount(0);
  const temporary = "Synthetic reset password";
  await expect(admin.getByText("Account changes saved.", { exact: true })).toHaveCount(0);
  await drawer(admin).getByRole("button", { name: "Reset password" }).click();
  form = alert(admin, "Reset password");
  await expect(form).toBeVisible();
  await capture(admin, "03-reset-confirmation-desktop.png");
  await form.getByLabel("Temporary password", { exact: true }).fill(temporary);
  await form.getByLabel("Confirm temporary password", { exact: true }).fill(temporary);
  await setReason(admin, form, "Credential assistance");
  await form.getByRole("button", { name: "Reset password" }).click();
  await expect(form).toHaveCount(0);
  const clerkContext = await browser.newContext();
  const clerkPage = await clerkContext.newPage();
  watch(clerkPage);
  await logIn(clerkPage, "Phase Clerk Renamed", temporary, "/change-password");
  await clerkPage.goto(origin + "/users");
  await expect(clerkPage).toHaveURL(origin + "/change-password");
  await drawer(admin).getByRole("button", { name: "Revoke all sessions" }).click();
  form = alert(admin, "Revoke all sessions");
  await setReason(admin, form, "Security response");
  await form.getByRole("button", { name: "Revoke all sessions" }).click();
  await expect(form).toHaveCount(0);
  await clerkPage.reload();
  await expect(clerkPage).toHaveURL(/\/login(?:\?|$)/);
  assert.equal(await application.auditLog.count({ where: { entityId: clerk.id, reason: "Security response" } }), 1);
  await logIn(clerkPage, "Phase Clerk Renamed", temporary, "/change-password");
  const permanent = "Synthetic replacement credential";
  await clerkPage.getByLabel("Current password", { exact: true }).filter({ visible: true }).fill(temporary);
  await clerkPage.getByLabel("New password", { exact: true }).filter({ visible: true }).fill(permanent);
  await clerkPage.getByLabel("Confirm new password", { exact: true }).filter({ visible: true }).fill(permanent);
  await clerkPage.getByRole("button", { name: "Change password and sign in again" }).click();
  await expect(clerkPage).toHaveURL(/\/login(?:\?|$)/);
  assert.equal((await application.user.findUniqueOrThrow({ where: { id: clerk.id } })).mustChangePassword, false);
  await logIn(clerkPage, "Phase Clerk Renamed", permanent);
  console.log("PASS Users action authorization, creation, stale-session rejection, metadata, lifecycle, audit, reset and revocation workflows.");

  for (const width of [360, 390, 430]) {
    const context = await browser.newContext({ viewport: { width, height: 844 }, isMobile: true, hasTouch: true });
    const mobile = await context.newPage();
    watch(mobile);
    await logIn(mobile, "Admin");
    await mobile.goto(origin + "/users");
    const region = mobile.getByRole("region", { name: "Table records", exact: true });
    await expect(region).toBeVisible();
    const bounds = await region.boundingBox();
    assert.ok(bounds && bounds.height > 100);
    const device = await context.newCDPSession(mobile);
    const x = bounds.x + bounds.width / 2;
    const y = bounds.y + bounds.height - 30;
    await device.send("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: [{ x, y }] });
    for (let step = 1; step <= 5; step++) {
      await device.send("Input.dispatchTouchEvent", { type: "touchMove", touchPoints: [{ x, y: y - step * 15 }] });
    }
    await device.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] });
    await expect.poll(() => region.evaluate(element => element.scrollTop)).toBeGreaterThan(0);
    await mobile.goto(origin + "/users?q=Phase%20Clerk");
    if (width === 390) {
      await mobile.evaluate(() => localStorage.setItem("theme", "dark"));
      await mobile.reload();
      await expect(mobile.locator("html")).toHaveClass(/dark/);
    }
    const row = mobile.getByRole("row").filter({ has: cell(mobile, "Phase Clerk Renamed") });
    const checkbox = row.getByRole("checkbox");
    await checkbox.tap();
    await expect(checkbox).toBeChecked();
    await expect(drawer(mobile)).toHaveCount(0);
    await checkbox.tap();
    await cell(mobile, "Phase Clerk Renamed").tap();
    await expect(drawer(mobile).getByText("Phase Clerk Renamed", { exact: true }).first()).toBeVisible();
    await expect.poll(async () => Math.round((await drawer(mobile).boundingBox())?.width ?? 0)).toBe(width);
    if (width === 390) await capture(mobile, "04-users-mobile-dark-drawer.png");
    await drawer(mobile).getByRole("button", { name: "Close", exact: true }).tap();
    await expect(drawer(mobile)).toHaveCount(0);
    assert.ok(await mobile.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth));
    await cell(mobile, "Phase Clerk Renamed").tap();
    await expect(drawer(mobile)).toBeVisible();
    await context.close();
  }
  await staff.getByRole("button", { name: "Open account menu" }).click();
  await expect(staff.getByRole("menuitem", { name: "Change password" })).toBeVisible();
  await capture(staff, "06-account-menu.png");
  await staff.getByRole("menuitem", { name: "Sign out of all devices" }).click();
  await alert(staff, "Sign out of all devices").getByRole("button", { name: "Sign out of all devices" }).click();
  await expect(staff).toHaveURL(/\/login(?:\?|$)/);
  await admin.goto(origin + "/users");
  await admin.getByRole("button", { name: "Add User", exact: true }).click();
  form = alert(admin, "Add user");
  await choose(admin, form.getByLabel("Role", { exact: true }), "Administrator");
  await form.getByLabel("Username", { exact: true }).fill("Phase Expired Submission");
  await form.getByLabel("Temporary password", { exact: true }).fill(password);
  await form.getByLabel("Confirm temporary password", { exact: true }).fill(password);
  let expiredPost = false;
  await admin.route(origin + "/users", async route => {
    if (route.request().method() === "POST" && route.request().headers()["next-action"]) {
      const cookie = (await desktop.cookies()).find(item => item.name === "authjs.session-token");
      assert.ok(cookie);
      const token = await decode({ token: cookie.value, salt: cookie.name, secret: process.env.AUTH_SECRET });
      const id = createHash("sha256").update(token.sessionKey).digest("hex");
      const now = Date.now();
      await application.authSession.update({ where: { id }, data: {
        authenticatedAt: new Date(now - 960_000), lastActivityAt: new Date(now - 900_010),
        idleUntil: new Date(now - 10),
      } });
      expiredPost = true;
    }
    await route.continue();
  });
  await form.getByRole("button", { name: "Create user", exact: true }).click();
  await expect(admin).toHaveURL(/\/login(?:\?|$)/);
  assert.ok(expiredPost);
  assert.equal(await application.user.count({ where: { username: "Phase Expired Submission" } }), 0);
  assert.deepEqual([...runtimeErrors].filter(message => !message.includes("validate instant") &&
    !message.includes("validate `instant`")), []);
  console.log("PASS current account controls and actual touch row and checkbox interactions at 360, 390 and 430 px.");
  writeFileSync(join(images, "INDEX.md"), [
    "# Phase 3C synthetic screenshots", "",
    "- 01-users-desktop-light.png — 1440×900, ADMIN, light, directory statistics and filters.",
    "- 02-user-audit-desktop-light.png — 1440×900, ADMIN, light, bounded administrative activity.",
    "- 03-reset-confirmation-desktop.png — 1440×900, ADMIN, light, empty password reset form and consequences.",
    "- 04-users-mobile-dark-drawer.png — 390×844, ADMIN, dark, drawer opened by touch.",
    "- 05-create-user-empty.png — 1440×900, ADMIN, light, creation dialog before credentials are entered.",
    "- 06-account-menu.png — 1440×900, STAFF, light, self-service account options.",
    "- 07-users-narrow-desktop.png — 1080×760, ADMIN, light, directory with no document-level horizontal overflow.",
  ].join("\n") + "\n");
}
