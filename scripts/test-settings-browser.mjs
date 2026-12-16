import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { decode } from "@auth/core/jwt";
import { expect as baseExpect } from "@playwright/test";

const expect = baseExpect.configure({ timeout: 20_000 });

export async function verifySettingsBrowser({ browser, origin, application, password, images }) {
  const index = ["# Phase 4D synthetic Settings evidence", "", "Chromium, light and dark themes, synthetic fixtures and fallback fonts.", ""];
  const errors = [];
  const watch = page => page.on("pageerror", error => errors.push(error.message));
  const adminContext = await browser.newContext({ viewport: { width: 1440, height: 900 } });
  const secondContext = await browser.newContext({ viewport: { width: 1080, height: 800 } });
  const staffContext = await browser.newContext();
  const admin = await adminContext.newPage();
  const second = await secondContext.newPage();
  const staff = await staffContext.newPage();
  for (const page of [admin, second, staff]) watch(page);
  const shot = async (page, name, detail) => {
    await page.screenshot({ path: join(images, name + ".png"), animations: "disabled" });
    index.push(`- ${name}.png — ${detail}`);
  };
  async function login(page, role, touch = false) {
    await page.goto(origin + "/login");
    const choice = page.getByText(role === "Admin" ? "Administrator" : "Staff", { exact: true });
    await (touch ? choice.tap() : choice.click());
    await page.getByLabel("Username", { exact: true }).fill(role);
    await page.getByLabel("Password", { exact: true }).fill(password);
    const submit = page.getByRole("button", { name: "Sign in", exact: true });
    await (touch ? submit.tap() : submit.click());
    await expect(page).toHaveURL(/\/dashboard$/);
  }
  const section = (page, label) => page.getByRole("navigation", { name: "Settings categories" }).getByRole("link", { name: label, exact: true });
  const collection = page => page.locator("#collectionRate").filter({ visible: true });
  const driver = page => page.locator("#driverDailyAmount").filter({ visible: true });
  const reason = page => page.locator("#commission-reason").filter({ visible: true });
  const dialogue = page => page.getByRole("alertdialog", { name: "Confirm commission rates" });
  const history = () => application.auditLog.count({ where: { action: "EMPLOYEE_COMMISSION_SETTINGS_UPDATED" } });
  const saved = () => application.employeeCommissionSettings.findUniqueOrThrow({ where: { id: 1 } });

  await login(admin, "Admin");
  await admin.getByRole("link", { name: "Settings", exact: true }).click();
  await expect(admin.getByText("Sri Lankan rupee (LKR)", { exact: true })).toBeVisible();
  await shot(admin, "01-business-context", "1440px, ADMIN, light, established read-only context");
  await section(admin, "Security & Data Policy").click();
  await expect(admin.getByText("15 minutes", { exact: true })).toBeVisible();
  await shot(admin, "02-security-policy", "1440px, ADMIN, light, security and retention");
  await section(admin, "Commission Settings").click();
  const original = await saved();
  await expect(collection(admin)).toHaveValue(original.collectionRate.toFixed(2));
  await expect(driver(admin)).toHaveValue(original.driverDailyAmount.toFixed(2));
  await shot(admin, "03-commission-rates", "1440px, ADMIN, light, saved global rates");
  await collection(admin).fill("12.25");
  await expect(admin.getByRole("status").filter({ hasText: "Unsaved changes" })).toBeVisible();
  await admin.getByRole("button", { name: "Reset", exact: true }).click();
  await expect(collection(admin)).toHaveValue(original.collectionRate.toFixed(2));
  await expect(admin.getByRole("button", { name: "Save Changes", exact: true })).toBeDisabled();
  await section(admin, "Settings Change History").focus();
  await admin.keyboard.press("Enter");
  await expect(admin.getByText("No commission settings changes recorded.")).toBeVisible();
  await section(admin, "Business Context").focus();
  await admin.keyboard.press("Tab");
  await expect(section(admin, "Commission Settings")).toBeFocused();
  await admin.keyboard.press("Enter");
  await collection(admin).focus();
  await admin.keyboard.press("Tab");
  await expect(driver(admin)).toBeFocused();
  await admin.keyboard.press("Shift+Tab");
  await expect(collection(admin)).toBeFocused();
  await admin.keyboard.press("ControlOrMeta+a");
  await admin.keyboard.type("12.25");
  await admin.keyboard.press("Tab");
  await admin.keyboard.press("Tab");
  await expect(reason(admin)).toBeFocused();
  await admin.keyboard.type("Synthetic keyboard review");
  await admin.keyboard.press("Tab");
  const reset = admin.getByRole("button", { name: "Reset", exact: true });
  const save = admin.getByRole("button", { name: "Save Changes", exact: true });
  await expect(reset).toBeFocused();
  await admin.keyboard.press("Tab");
  await expect(save).toBeFocused();
  await expect.poll(() => save.evaluate(element => element.matches(":focus-visible")), {
    message: "Save Changes shows keyboard focus",
  }).toBe(true);
  await shot(admin, "07-keyboard-focus", "Settings Rates, ADMIN, light, 1440px, keyboard focus on Save Changes");
  await admin.keyboard.press("Space");
  await expect(dialogue(admin)).toBeVisible();
  await expect(dialogue(admin).getByRole("button", { name: "Cancel", exact: true })).toBeFocused();
  for (const key of ["Tab", "Tab", "Tab", "Shift+Tab"]) {
    await admin.keyboard.press(key);
    await expect.poll(() => dialogue(admin).evaluate(element => element.contains(document.activeElement)), {
      message: "Commission confirmation keeps focus inside after " + key,
    }).toBe(true);
  }
  await admin.keyboard.press("Escape");
  await expect(dialogue(admin)).toHaveCount(0);
  await expect(save).toBeFocused();
  await section(admin, "Business Context").focus();
  await admin.keyboard.press("Enter");
  const unsaved = admin.getByRole("alertdialog", { name: "Unsaved changes", exact: true });
  await expect(unsaved.getByRole("button", { name: "Stay on Page" })).toBeFocused();
  await admin.keyboard.press("Enter");
  await expect(unsaved).toHaveCount(0);
  await expect(collection(admin)).toHaveValue("12.25");
  await reset.focus();
  await admin.keyboard.press("Space");
  await expect(collection(admin)).toHaveValue(original.collectionRate.toFixed(2));
  assert.equal(await history(), 0);

  await login(second, "Admin");
  await second.goto(origin + "/employees/commissions/settings");
  await expect(second).toHaveURL(/\/settings\?category=commission$/);
  await expect(collection(second)).toHaveValue(original.collectionRate.toFixed(2));

  async function prepare(page, rate, driverAmount, note) {
    if (rate !== undefined) await collection(page).fill(rate);
    if (driverAmount !== undefined) await driver(page).fill(driverAmount);
    await reason(page).fill(note);
    await page.getByRole("button", { name: "Save Changes", exact: true }).click();
    await expect(dialogue(page)).toBeVisible();
  }
  await prepare(admin, "12.25", "2200.50", "Synthetic approved rate change");
  await expect(dialogue(admin)).toContainText(`${original.collectionRate.toFixed(2)} % → 12.25 %`);
  await shot(admin, "04-confirmation", "1440px, ADMIN, light, previous and proposed amounts with reason");
  const actionRequest = admin.waitForRequest(request => request.method() === "POST" && !!request.headers()["next-action"]);
  await dialogue(admin).getByRole("button", { name: "Confirm Save" }).click();
  const submitted = await actionRequest;
  await expect.poll(history).toBe(1);
  await expect(dialogue(admin)).toHaveCount(0);
  const first = await saved();
  assert.equal(first.collectionRate.toFixed(2), "12.25");
  assert.equal(first.driverDailyAmount.toFixed(2), "2200.50");
  assert.equal(first.automaticSettlement, original.automaticSettlement);
  assert.deepEqual(first.settlementActivation, original.settlementActivation);

  await prepare(second, "13", undefined, "Synthetic stale edit");
  await dialogue(second).getByRole("button", { name: "Confirm Save" }).click();
  await expect(dialogue(second).getByRole("alert")).toContainText("Commission settings changed");
  await shot(second, "08-stale-admin-edit", "Settings Rates, ADMIN, light, 1080px, stale version rejection");
  assert.equal(await history(), 1);
  await second.reload();
  await prepare(second, "100.001", undefined, "Synthetic invalid precision");
  await dialogue(second).getByRole("button", { name: "Confirm Save" }).click();
  await expect(dialogue(second).getByRole("alert")).toContainText("nonnegative Driver amount");
  assert.equal(await history(), 1);
  await second.reload();
  await application.$executeRawUnsafe(`CREATE FUNCTION test_reject_rate_audit() RETURNS trigger LANGUAGE plpgsql AS $$
    BEGIN IF NEW.action = 'EMPLOYEE_COMMISSION_SETTINGS_UPDATED' THEN RAISE EXCEPTION 'synthetic audit failure'; END IF; RETURN NEW; END $$`);
  await application.$executeRawUnsafe(`CREATE TRIGGER test_reject_rate_audit BEFORE INSERT ON "AuditLog"
    FOR EACH ROW EXECUTE FUNCTION test_reject_rate_audit()`);
  try {
    await prepare(second, undefined, "2300", "Synthetic audit rollback");
    await dialogue(second).getByRole("button", { name: "Confirm Save" }).click();
    await expect(dialogue(second).getByRole("alert")).toContainText("could not be saved");
    assert.equal((await saved()).driverDailyAmount.toFixed(2), "2200.50");
    assert.equal(await history(), 1);
  } finally {
    await application.$executeRawUnsafe('DROP TRIGGER test_reject_rate_audit ON "AuditLog"');
  }
  await second.reload();
  await prepare(second, "12.50", undefined, "Synthetic collection-only update");
  await dialogue(second).getByRole("button", { name: "Confirm Save" }).click();
  await expect.poll(history).toBe(2);
  assert.equal((await saved()).driverDailyAmount.toFixed(2), "2200.50");

  async function replay(context, modify = body => body) {
    const headers = submitted.headers();
    return context.request.post(submitted.url(), {
      headers: { "next-action": headers["next-action"], "content-type": headers["content-type"], origin },
      data: modify(submitted.postDataBuffer()),
    });
  }
  await replay(adminContext);
  assert.equal(await history(), 2);
  const unsupported = await replay(adminContext, body => {
    const text = body.toString("utf8");
    assert.match(text, /name="[^"]*reason"/);
    return Buffer.from(text.replace(/name="([^"]*)reason"/, 'name="$1automaticSettlement"'));
  });
  assert.match(await unsupported.text(), /Unsupported commission setting/);
  const currentVersion = (await saved()).version;
  const editRequest = (body, values) => {
    let form = body.toString("utf8");
    for (const [field, value] of Object.entries(values)) {
      const part = new RegExp('(name="[^"]*' + field + '"\\r\\n\\r\\n)[^\\r\\n]*');
      assert.match(form, part);
      form = form.replace(part, (_, header) => header + value);
    }
    return Buffer.from(form);
  };
  const noChange = { version: currentVersion, collectionRate: "12.50", driverDailyAmount: "2200.50" };
  assert.match(await (await replay(adminContext, body => editRequest(body, noChange))).text(), /"changed":false/);
  for (const values of [
    { collectionRate: "-1" }, { collectionRate: "101" }, { driverDailyAmount: "abc" }, { driverDailyAmount: "0.001" },
  ]) {
    const invalid = await replay(adminContext, body => editRequest(body, { ...noChange, ...values }));
    assert.match(await invalid.text(), /nonnegative Driver amount/);
  }
  for (const reason of ["", "abc", "x".repeat(1001)]) {
    const invalid = await replay(adminContext, body => editRequest(body, { ...noChange, collectionRate: "17", reason }));
    assert.match(await invalid.text(), /Enter a reason of 5 to 1,000 characters/);
  }
  assert.equal(await history(), 2);
  await login(staff, "Staff");
  await expect(staff.getByRole("link", { name: "Settings", exact: true })).toHaveCount(0);
  for (const path of ["/settings?category=history", "/employees/commissions/settings"]) {
    await staff.goto(origin + path);
    await expect(staff).toHaveURL(/\/dashboard$/);
  }
  const denied = await replay(staffContext);
  assert.match(await denied.text(), /Only administrators/);
  assert.equal(await history(), 2);

  await section(admin, "Settings Change History").click();
  await expect(admin.getByText("Synthetic approved rate change", { exact: true })).toBeVisible();
  await expect(admin.getByText("Synthetic collection-only update", { exact: true })).toBeVisible();
  const event = await application.auditLog.findFirstOrThrow({ where: { reason: "Synthetic approved rate change" } });
  const eventRow = admin.getByRole("row").filter({ hasText: "Synthetic approved rate change" });
  await expect(eventRow).toContainText("Admin");
  await expect(eventRow).toContainText(original.collectionRate.toFixed(2));
  await expect(eventRow).toContainText("12.25");
  await expect(eventRow).toContainText(new Intl.DateTimeFormat("en-LK", {
    dateStyle: "medium", timeStyle: "short", timeZone: "Asia/Colombo",
  }).format(event.createdAt));
  await shot(admin, "05-settings-history", "1440px, ADMIN, light, scoped settings audit history");

  for (const width of [360, 390, 430]) {
    const touch = await browser.newContext({ viewport: { width, height: 810 }, hasTouch: true, isMobile: true });
    const page = await touch.newPage();
    watch(page);
    await login(page, "Admin", true);
    await page.goto(origin + "/settings");
    if (width === 390) {
      await page.evaluate(() => localStorage.setItem("theme", "dark"));
      await page.reload();
    }
    await section(page, "Commission Settings").tap();
    await collection(page).tap();
    await collection(page).fill("13");
    await reason(page).fill("Synthetic mobile confirmation");
    await page.getByRole("button", { name: "Save Changes", exact: true }).tap();
    await expect(dialogue(page)).toBeVisible();
    if (width === 390) await shot(page, "06-mobile-confirmation", "390px touch, ADMIN, dark, rate confirmation");
    await dialogue(page).getByRole("button", { name: "Cancel", exact: true }).tap();
    await expect(dialogue(page)).toHaveCount(0);
    await page.getByRole("button", { name: "Reset", exact: true }).tap();
    await section(page, "Settings Change History").tap();
    await expect(page.getByText("Synthetic approved rate change", { exact: true })).toBeVisible();
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth));
    await touch.close();
  }

  await second.goto(origin + "/settings?category=commission");
  await prepare(second, "14", undefined, "Synthetic expired settings save");
  const cookie = (await secondContext.cookies()).find(item => item.name === "authjs.session-token");
  const token = await decode({ token: cookie.value, salt: cookie.name, secret: process.env.AUTH_SECRET });
  const sessionId = createHash("sha256").update(token.sessionKey).digest("hex");
  await second.route("**/settings?category=commission", async route => {
    if (route.request().method() === "POST" && route.request().headers()["next-action"]) {
      const now = Date.now();
      await application.authSession.update({ where: { id: sessionId }, data: {
        authenticatedAt: new Date(now - 16 * 60_000), lastActivityAt: new Date(now - 15 * 60_000 - 2_000),
        idleUntil: new Date(now - 2_000),
      } });
    }
    await route.continue();
  });
  await dialogue(second).getByRole("button", { name: "Confirm Save" }).click();
  await expect(dialogue(second).getByRole("alert")).toContainText("Only administrators");
  assert.equal(await history(), 2);

  const racerContext = await browser.newContext();
  const racer = await racerContext.newPage();
  watch(racer);
  await login(racer, "Admin");
  for (const page of [admin, racer]) await page.goto(origin + "/settings?category=commission");
  await prepare(admin, "14", undefined, "Synthetic concurrent first edit");
  await prepare(racer, undefined, "2400", "Synthetic concurrent second edit");
  await Promise.all([admin, racer].map(page => dialogue(page).getByRole("button", { name: "Confirm Save" }).click()));
  await expect.poll(history).toBe(3);
  await expect.poll(async () => {
    const messages = await Promise.all([admin, racer].map(async page => dialogue(page).getByRole("alert").allTextContents()));
    return messages.flat().filter(message => message.includes("Commission settings changed")).length;
  }).toBe(1);
  await racerContext.close();

  await verifyDriverWorkflows({ browser, origin, application, admin, login, prepare, dialogue, saved, watch, shot });

  await application.auditLog.createMany({ data: Array.from({ length: 10 }, (_, i) => ({
    id: "synthetic-settings-history-" + i, userId: "admin", action: "EMPLOYEE_COMMISSION_SETTINGS_UPDATED",
    entityType: "EmployeeCommissionSettings", entityId: "1", createdAt: new Date("2025-01-01T00:00:00Z"),
    afterData: { unrelated: "Synthetic internal value" },
  })) });
  try {
    await admin.goto(origin + "/settings?category=history&size=10");
    await expect(admin.getByRole("row")).toHaveCount(11);
    const next = admin.getByRole("link", { name: "Next page", exact: true });
    await next.focus();
    await admin.keyboard.press("Enter");
    await expect(admin).toHaveURL(/page=2/);
    await expect(admin.getByText("Legacy settings change", { exact: true }).first()).toBeVisible();
    await expect(admin.getByText("Unavailable", { exact: true }).first()).toBeVisible();
    await expect(admin.getByText("Synthetic internal value", { exact: true })).toHaveCount(0);
  } finally {
    await application.auditLog.deleteMany({ where: { id: { startsWith: "synthetic-settings-history-" } } });
  }
  await application.$executeRawUnsafe('ALTER TABLE "AuditLog" RENAME TO "AuditLogSyntheticUnavailable"');
  try {
    await admin.goto(origin + "/settings?category=history");
    await expect(admin.getByRole("alert").filter({ hasText: "Settings history could not be loaded" })).toBeVisible();
  } finally {
    await application.$executeRawUnsafe('ALTER TABLE "AuditLogSyntheticUnavailable" RENAME TO "AuditLog"');
  }

  await application.user.update({ where: { id: "admin" }, data: { isActive: false } });
  assert.match(await (await replay(adminContext)).text(), /Only administrators/);
  await application.user.update({ where: { id: "admin" }, data: { isActive: true, mustChangePassword: true } });
  assert.match(await (await replay(adminContext)).text(), /Only administrators/);
  const ineligible = await application.employee.create({ data: { fullName: "Synthetic ineligible administrator", isActive: false } });
  await application.user.update({ where: { id: "admin" }, data: {
    mustChangePassword: false, employeeId: ineligible.id,
  } });
  assert.match(await (await replay(adminContext)).text(), /Only administrators/);
  await application.user.update({ where: { id: "admin" }, data: {
    employeeId: null, sessionVersion: { increment: 1 },
  } });
  assert.match(await (await replay(adminContext)).text(), /Only administrators/);
  assert.equal(await history(), 8);
  assert.deepEqual(errors, []);
  for (const context of [adminContext, secondContext, staffContext]) await context.close();
  writeFileSync(join(images, "INDEX.md"), index.join("\n") + "\n");
}

async function verifyDriverWorkflows({ browser, origin, application, admin, login, prepare, dialogue, saved, watch, shot }) {
  const operatorContext = await browser.newContext({ viewport: { width: 1440, height: 900 } });
  const operator = await operatorContext.newPage();
  watch(operator);
  await login(operator, "Admin");
  const customer = await application.customer.create({
    data: { fullName: "Synthetic Settings Collection Customer", nic: "200000000087", mobile: "0771000087", address: "Synthetic address" },
  });
  const product = await application.product.create({ data: { name: "Synthetic Settings Product", price: 1000 } });
  let nextRate = 3000;
  async function changeRate() {
    const rate = String(++nextRate);
    await admin.goto(origin + "/settings?category=commission");
    await prepare(admin, undefined, rate, "Synthetic posting-time verification");
    await dialogue(admin).getByRole("button", { name: "Confirm Save" }).click();
    await expect(dialogue(admin)).toHaveCount(0);
    assert.equal((await saved()).driverDailyAmount.toFixed(2), rate + ".00");
    return rate + ".00";
  }
  const cases = [
    { key: "single", review: "Review Collection", save: "Confirm & Save Collection", amounts: ["17"] },
    { key: "multiple", review: "Review Payments", save: "Confirm & Save Payments", amounts: ["19", "23"] },
    { key: "batch", review: "Review Batch", save: "Confirm & Save Batch", amounts: ["29"] },
  ];
  for (const [position, scenario] of cases.entries()) {
    const employee = await application.employee.create({ data: { fullName: "Synthetic " + scenario.key + " Driver" } });
    const bill = await application.sale.create({ data: {
      billNumber: String(988820 + position), customerId: customer.id, totalAmount: 1000,
      saleDate: new Date("2025-01-01"), installments: { create: { installmentNumber: 1,
        dueDate: new Date("2025-02-01"), scheduledAmount: 1000 } },
      items: { create: { productId: product.id, productName: product.name, quantity: 1, unitPrice: 1000,
        lineTotal: 1000, stockDeducted: false } },
    } });
    await operator.goto(origin + (scenario.key === "batch" ? "/collections/batch" : "/collections?mode=record"));
    if (scenario.key === "multiple") await operator.getByRole("button", { name: "Multiple Payments for One Bill" }).click();
    const chooseBill = async () => {
      await operator.getByRole("combobox", { name: "Find a bill" }).fill(bill.billNumber);
      await operator.getByRole("option", { name: new RegExp("Bill " + bill.billNumber) }).click();
    };
    if (scenario.key !== "batch") await chooseBill();
    await operator.locator("#collection-employee").filter({ visible: true }).click();
    await operator.getByRole("option", { name: employee.fullName, exact: true }).click();
    if (scenario.key === "batch") await chooseBill();
    await operator.getByRole("checkbox", { name: /Also assign Driver duty/ }).check();
    for (const amount of scenario.amounts) {
      await operator.getByLabel("Actual amount (LKR)").filter({ visible: true }).fill(amount);
      if (scenario.key !== "single") {
        await operator.getByRole("button", { name: scenario.key === "batch" ? "Add to Batch" : "Add Payment", exact: true }).click();
      }
    }
    await expect(operator.getByRole("status").filter({ hasText: "Draft saved at" })).toBeVisible();
    const draftId = new URL(operator.url()).searchParams.get("draft");
    assert.ok(draftId);
    const originalQuote = (await saved()).driverDailyAmount.toFixed(2);
    let current = await changeRate();
    if (scenario.key === "single") {
      await operator.reload();
      await expect(operator.getByLabel("Actual amount (LKR)").filter({ visible: true })).toHaveValue(scenario.amounts[0]);
      await expect(operator.getByRole("checkbox", { name: /Also assign Driver duty/ })).toBeChecked();
      await expect(operator.getByText(new RegExp("Bill " + bill.billNumber)).first()).toBeVisible();
    }
    await operator.getByRole("button", { name: scenario.review, exact: true }).click();
    const review = operator.getByRole("alertdialog", { name: scenario.key === "batch" ? "Review batch" :
      scenario.key === "multiple" ? "Review multiple payments" : "Review collection", exact: true });
    await expect(review).toContainText("LKR " + originalQuote);
    const confirm = review.getByRole("button", { name: scenario.save, exact: true });
    const accept = review.getByRole("button", { name: "Use Current Rate", exact: true });
    const payments = () => application.payment.findMany({ where: { saleId: bill.id } });
    const driverDays = () => application.employeeDriverDay.findMany({ where: { employeeId: employee.id, assigned: true } });
    async function rejectAndReview(previous, latest, capture) {
      await confirm.click();
      await expect(review.getByRole("alert")).toContainText(previous);
      await expect(review.getByRole("alert")).toContainText(latest);
      await expect(confirm).toBeDisabled();
      assert.equal((await payments()).length, 0);
      assert.equal((await driverDays()).length, 0);
      assert.equal(await application.userDraft.count({ where: { id: draftId, closedAt: null } }), 1);
      if (capture) await shot(operator, "driver-" + scenario.key, "ADMIN, light, 1440px, stale quote and retained collection review");
      await accept.focus();
      await operator.keyboard.press("Enter");
      await expect(confirm).toBeEnabled();
      assert.equal((await payments()).length, 0);
    }
    await rejectAndReview(originalQuote, current, true);
    if (scenario.key === "single") {
      const previous = current;
      current = await changeRate();
      await rejectAndReview(previous, current, false);
    }
    await confirm.click();
    await expect(review).toHaveCount(0);
    assert.deepEqual((await payments()).map(row => row.amount.toFixed(2)).sort(),
      scenario.amounts.map(amount => amount + ".00").sort());
    assert.deepEqual((await driverDays()).map(row => row.amount.toFixed(2)), [current]);
    assert.equal(await application.userDraft.count({ where: { id: draftId, closedAt: null } }), 0);
    console.log("PASS " + scenario.key + " Collection browser stale quote, retained data and explicit posting.");
  }
  await operatorContext.close();

  const assignmentContext = await browser.newContext({ viewport: { width: 1440, height: 900 } });
  const assignment = await assignmentContext.newPage();
  watch(assignment);
  await login(assignment, "Admin");
  const employee = await application.employee.create({ data: { fullName: "Synthetic Assignment Driver" } });
  await assignment.goto(origin + "/employees/assignments?employee=" + employee.id);
  const task = assignment.getByRole("checkbox", { name: /Driver.*Daily commission applies/ });
  await task.check();
  const workspace = assignment.getByRole("link", { name: "Dashboard", exact: true }).first();
  await workspace.click();
  const unsaved = assignment.getByRole("alertdialog", { name: "Unsaved changes", exact: true });
  await unsaved.getByRole("button", { name: "Stay on Page" }).click();
  await expect(task).toBeChecked();
  const previous = (await saved()).driverDailyAmount.toFixed(2);
  await expect(assignment.getByText(/Driver duty selected.*daily commission preview/)).toBeVisible();
  const current = await changeRate();
  const submit = assignment.getByRole("button", { name: "Add Assignments", exact: true });
  await submit.click();
  const review = assignment.getByRole("alertdialog", { name: "Review daily Driver commission" });
  await expect(review).toContainText(previous);
  await expect(review).toContainText(current);
  assert.equal(await application.employeeAssignment.count({ where: { employeeId: employee.id } }), 0);
  assert.equal(await application.employeeDriverDay.count({ where: { employeeId: employee.id } }), 0);
  await shot(assignment, "driver-assignment", "Employee Assignment, ADMIN, light, 1440px, stale Driver quote");
  await expect(review.getByRole("button", { name: "Cancel", exact: true })).toBeFocused();
  await assignment.keyboard.press("Tab");
  await expect(review.getByRole("button", { name: "Use Current Rate" })).toBeFocused();
  await assignment.keyboard.press("Enter");
  await expect(review).toHaveCount(0);
  await expect(task).toBeChecked();
  assert.equal(await application.employeeAssignment.count({ where: { employeeId: employee.id } }), 0);
  await submit.click();
  await expect.poll(() => application.employeeAssignment.count({ where: { employeeId: employee.id } })).toBe(1);
  const earning = await application.employeeDriverDay.findFirstOrThrow({ where: { employeeId: employee.id, assigned: true } });
  assert.equal(earning.amount.toFixed(2), current);
  console.log("PASS Employee Assignment browser stale quote, keyboard review, unsaved changes and explicit posting.");

  const peer = await application.employee.create({ data: { fullName: "Synthetic Concurrent Vehicle Driver" } });
  const vehicle = await application.vehicle.create({ data: {
    name: "Synthetic Settings Vehicle", registrationNumber: "STG 4242", registrationNormalized: "STG4242",
  } });
  await assignment.goto(origin + "/employees/assignments?employee=" + peer.id);
  await assignment.getByRole("checkbox", { name: /Driver.*Daily commission applies/ }).check();
  const manual = await assignmentContext.newPage();
  watch(manual);
  await manual.goto(origin + "/vehicles/" + vehicle.id);
  await manual.getByRole("button", { name: "Assign Driver", exact: true }).click();
  const vehicleDialog = manual.getByRole("dialog", { name: "Assign Driver", exact: true });
  await vehicleDialog.getByRole("combobox", { name: "Employee" }).click();
  await manual.getByRole("option", { name: peer.fullName, exact: true }).click();
  await expect(vehicleDialog.getByText("A daily Driver duty will be recorded using the configured commission rules.")).toBeVisible();
  await Promise.all([submit.click(), vehicleDialog.getByRole("button", { name: "Assign Driver", exact: true }).click()]);
  await expect(vehicleDialog).toHaveCount(0);
  await expect.poll(() => application.vehicleDriverDay.count({ where: { vehicleId: vehicle.id, employeeId: peer.id } })).toBe(1);
  const earnings = await application.employeeDriverDay.findMany({ where: { employeeId: peer.id, assigned: true } });
  assert.deepEqual(earnings.map(row => row.amount.toFixed(2)), [current]);
  console.log("PASS concurrent manual vehicle and Employee Assignment submissions reuse one daily Driver earning.");
  await assignmentContext.close();
}
