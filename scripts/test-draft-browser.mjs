import assert from "node:assert/strict";
import { createHash, randomUUID } from "node:crypto";
import { decode } from "@auth/core/jwt";
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { expect as baseExpect } from "@playwright/test";

const expect = baseExpect.configure({ timeout: 25_000 });

export async function verifyDraftBrowser({ browser, origin, application, password, images }) {
  const entries = [];
  const errors = [];
  const shot = async (page, file, description) => {
    await page.screenshot({ path: join(images, `${file}.png`), animations: "disabled" });
    entries.push(`- \`${file}.png\` — ${description}`);
  };
  const context = await browser.newContext({ viewport: { width: 1440, height: 900 } });
  const page = await context.newPage();
  const watch = target => target.on("pageerror", error => errors.push(error.message));
  watch(page);
  const login = async (target, role, tap = false) => {
    await target.goto(origin + "/login");
    const option = target.getByText(role, { exact: true });
    await (tap ? option.tap() : option.click());
    await target.getByLabel("Username", { exact: true }).fill(role === "Administrator" ? "Admin" : "Staff");
    await target.getByLabel("Password", { exact: true }).fill(password);
    const submit = target.getByRole("button", { name: "Sign in", exact: true });
    await (tap ? submit.tap() : submit.click());
    await expect(target).toHaveURL(/\/dashboard/);
  };
  const saved = target => target.getByRole("status").filter({ hasText: "Draft saved at" });
  const menu = target => target.getByRole("button", { name: "Open account menu" });
  const myDrafts = target => target.getByRole("menuitem", { name: "My Drafts" });
  const name = target => target.locator('input[name="fullName"]').filter({ visible: true });
  const visible = selector => page.locator(selector).filter({ visible: true });
  const sessionToken = async target => {
    const cookie = (await target.context().cookies()).find(item => item.name === "authjs.session-token");
    assert.ok(cookie);
    return decode({ token: cookie.value, salt: cookie.name, secret: process.env.AUTH_SECRET });
  };
  const age = async (target, reason, remaining) => {
    const token = await sessionToken(target);
    const id = createHash("sha256").update(token.sessionKey).digest("hex");
    const now = Date.now();
    await application.authSession.update({ where: { id }, data: {
      authenticatedAt: new Date(now - 16 * 60_000), lastActivityAt: new Date(now - 15 * 60_000),
      idleUntil: new Date(now + (reason === "idle" ? remaining : 10 * 60_000)),
      midnightAt: new Date(now + (reason === "midnight" ? remaining : 12 * 60_000)),
      absoluteUntil: new Date(now + 20 * 60_000),
    } });
  };
  await login(page, "Administrator");
  const csrf = await page.request.post(origin + "/api/drafts", {
    headers: { origin: "https://example.invalid", "sec-fetch-site": "cross-site" }, data: {},
  });
  assert.equal(csrf.status(), 403);
  const anonymous = await browser.newContext();
  assert.equal((await anonymous.request.post(origin + "/api/drafts", { headers: { origin }, data: {} })).status(), 401);
  await anonymous.close();
  await page.goto(origin + "/customers/new");
  await name(page).fill("Synthetic draft browser customer");
  await expect(saved(page)).toBeVisible();
  await expect(page).toHaveURL(/draft=/);
  const customerDraft = page.url();
  await page.reload();
  await expect(name(page)).toHaveValue("Synthetic draft browser customer");
  await expect(saved(page)).toBeVisible();
  await shot(page, "01-customer-draft", "1440px, ADMIN, light, acknowledged customer draft after reload");
  await page.getByRole("button", { name: "Reset", exact: true }).click();
  await page.getByRole("button", { name: "Reset Form", exact: true }).click();
  await expect(name(page)).toHaveValue("");
  await expect(page).not.toHaveURL(/draft=/);
  await page.goto(customerDraft);
  await expect(name(page)).toHaveValue("Synthetic draft browser customer");

  const second = await context.newPage();
  watch(second);
  await second.goto(customerDraft);
  await expect(name(second)).toHaveValue("Synthetic draft browser customer");
  await page.bringToFront();
  await name(page).fill("Synthetic customer newer revision");
  await expect(saved(page)).toBeVisible();
  await second.bringToFront();
  await name(second).fill("Synthetic customer stale revision");
  await expect(second.getByRole("status").filter({ hasText: "Draft conflict" })).toBeVisible();
  await shot(second, "02-draft-conflict", "1440px, ADMIN, light, stale editor receives a conflict");
  await second.getByRole("button", { name: "Save as Separate Draft" }).click();
  await expect(saved(second)).toBeVisible();
  const separate = new URL(second.url()).searchParams.get("draft");
  const original = new URL(customerDraft).searchParams.get("draft");
  assert.ok(separate && separate !== original);
  const copies = await application.userDraft.findMany({ where: { userId: "admin", id: { in: [separate, original] } } });
  assert.deepEqual(new Set(copies.map(draft => draft.payload.fullName)),
    new Set(["Synthetic customer newer revision", "Synthetic customer stale revision"]));
  await menu(second).click();
  await myDrafts(second).click();
  const copiedRow = second.getByRole("alertdialog").getByRole("button", { name: "Discard", exact: true }).first();
  await copiedRow.click();
  await second.getByRole("button", { name: "Discard draft", exact: true }).click();
  await expect.poll(() => application.userDraft.count({ where: { id: separate, closedAt: null } })).toBe(0);
  await second.close();

  await page.goto(origin + "/sales/new");
  await name(page).fill("Synthetic Draft Sale");
  await expect(saved(page)).toBeVisible();
  await shot(page, "03-sale-draft", "1440px, ADMIN, light, acknowledged New Sale draft");
  await menu(page).click();
  await myDrafts(page).click();
  await expect(page.getByRole("button", { name: "Resume", exact: true })).toHaveCount(2);
  await shot(page, "04-my-drafts", "1440px, ADMIN, light, two drafts in account menu");
  await page.getByRole("button", { name: "Done", exact: true }).click();
  await expect(saved(page)).toBeVisible();
  await menu(page).click();
  await page.getByRole("menuitem", { name: "Sign out", exact: true }).click();
  await expect(page).toHaveURL(/\/login/);
  await login(page, "Administrator");
  await expect(page.getByRole("alertdialog")).toContainText("Resume unfinished work");
  await shot(page, "05-signin-recovery", "1440px, ADMIN, light, recovery after sign-out");
  await page.getByRole("button", { name: "Continue to Dashboard", exact: true }).click();
  await expect(page.getByRole("alertdialog")).toHaveCount(0);
  await page.reload();
  await expect(page.getByRole("alertdialog")).toHaveCount(0);

  const syntheticCustomer = await application.customer.create({
    data: { fullName: "Synthetic Collection Customer", nic: "200000000029", mobile: "0771000029", address: "Synthetic address" },
  });
  const syntheticSale = await application.sale.create({
    data: { billNumber: "988811", customerId: syntheticCustomer.id, totalAmount: 1000,
      saleDate: new Date("2025-01-01"), installments: { create: { installmentNumber: 1,
        dueDate: new Date("2025-02-01"), scheduledAmount: 1000 } } },
  });
  const chooseBill = async () => {
    await page.getByRole("combobox", { name: "Find a bill" }).fill(syntheticSale.billNumber);
    await page.getByRole("option", { name: /Bill 988811/ }).click();
  };
  const collector = async () => {
    await visible("#collection-employee").click();
    await page.getByRole("option", { name: "Synthetic staff", exact: true }).click();
  };
  const amount = page.getByLabel("Actual amount (LKR)").filter({ visible: true });
  await page.goto(origin + "/collections?mode=record");
  await chooseBill();
  await collector();
  await amount.fill("10");
  await expect(saved(page)).toBeVisible();
  await page.reload();
  await expect(amount).toHaveValue("10");
  await expect(saved(page)).toBeVisible();
  await shot(page, "07-single-collection", "1440px, ADMIN, light, recovered Individual Collection");

  await page.getByRole("button", { name: "Review Collection", exact: true }).click();
  await page.getByRole("alertdialog", { name: "Review collection" }).getByRole("button", { name: "Confirm & Save Collection" }).click();
  await expect.poll(() => application.payment.count()).toBe(1);
  await expect(page.getByRole("alertdialog", { name: "Review collection" })).toHaveCount(0);
  await expect(page).not.toHaveURL(/draft=/);
  assert.equal(await application.userDraft.count({ where: { userId: "admin", workflow: "COLLECTION", closedAt: null } }), 0);

  await page.goto(origin + "/collections?mode=record");
  await page.getByRole("button", { name: "Multiple Payments for One Bill" }).click();
  await chooseBill();
  await collector();
  await amount.fill("15");
  await page.getByText("Notes or reference", { exact: true }).click();
  await page.getByLabel("Notes or reference").fill("Synthetic first receipt");
  await page.getByRole("button", { name: "Add Payment", exact: true }).click();
  await amount.fill("20");
  await page.getByText("Notes or reference", { exact: true }).click();
  await page.getByLabel("Notes or reference").fill("Synthetic second receipt");
  await page.getByRole("button", { name: "Add Payment", exact: true }).click();
  await expect(saved(page)).toBeVisible();
  const multiDraft = new URL(page.url()).searchParams.get("draft");
  await age(page, "midnight", 7_000);
  await page.evaluate(() => window.dispatchEvent(new Event("focus")));
  await expect(page.getByRole("alertdialog", { name: "Daily session ending" })).toBeVisible();
  await expect(page).toHaveURL(/\/login/, { timeout: 25_000 });
  await login(page, "Administrator");
  await page.getByText(/Individual Collection .*Multiple Payments/).locator("..").getByRole("button", { name: "Resume" }).click();
  await expect(page).toHaveURL(new RegExp(multiDraft));
  await expect(saved(page)).toBeVisible();
  await expect(page.getByRole("button", { name: "Multiple Payments for One Bill" })).toHaveAttribute("aria-pressed", "true");
  await shot(page, "08-multiple-payments", "1440px, ADMIN, light, restored two distinct payment entries");
  const { postCollections, readCollectionSale } = await import("../src/lib/collections.ts");
  const { collectionDay } = await import("../src/lib/collection-money.ts");
  const day = collectionDay();
  const bill = await readCollectionSale(syntheticSale.id, day);
  const outsidePayment = await postCollections("admin", {
    requestKey: randomUUID(), kind: "INDIVIDUAL", day, employeeId: "staff-employee",
    entries: [{ saleId: bill.id, amount: "5.00", revision: bill.revision, method: "CASH", notes: "" }],
  });
  assert.equal(outsidePayment.success, true);
  await page.reload();
  await expect(page.getByText(/Review current balances or eligibility before posting bills/)).toBeVisible();
  await shot(page, "13-financial-revalidation", "1440px, ADMIN, light, recovered payments flagged after the outstanding balance changed");
  await page.getByRole("button", { name: "Refresh bill 988811", exact: true }).click();
  await expect(saved(page)).toBeVisible();
  await page.getByRole("button", { name: "Review Payments", exact: true }).click();
  await page.getByRole("button", { name: "Confirm & Save Payments", exact: true }).click();
  await expect.poll(() => application.payment.count()).toBe(4);
  const postedMultiple = await application.payment.findMany({
    where: { notes: { in: ["Synthetic first receipt", "Synthetic second receipt"] } },
    select: { notes: true, amount: true },
  });
  assert.deepEqual(new Map(postedMultiple.map(row => [row.notes, row.amount.toFixed(2)])),
    new Map([["Synthetic first receipt", "15.00"], ["Synthetic second receipt", "20.00"]]));
  await expect.poll(() => application.userDraft.count({ where: { id: multiDraft, closedAt: null } })).toBe(0);

  await page.goto(origin + "/collections/batch");
  await collector();
  await chooseBill();
  await amount.fill("25");
  await page.getByRole("button", { name: "Add to Batch", exact: true }).click();
  await expect(saved(page)).toBeVisible();
  await page.getByText("Shared batch expense", { exact: true }).click();
  await page.getByLabel("Shared batch expense (LKR)").fill("5");
  await page.getByLabel("Expense description", { exact: true }).filter({ visible: true }).fill("Synthetic transport");
  await expect(saved(page)).toBeVisible();
  await page.reload();
  await expect(page.getByLabel("Shared batch expense (LKR)")).toHaveValue("5");
  await shot(page, "09-batch-collection", "1440px, ADMIN, light, recovered batch with shared expense");

  const revokedContext = await browser.newContext();
  const revokedPage = await revokedContext.newPage();
  await login(revokedPage, "Staff");
  await revokedPage.goto(origin + "/customers/new");
  await name(revokedPage).fill("Synthetic Revoked Staff Draft");
  await expect(saved(revokedPage)).toBeVisible();
  const revokedId = new URL(revokedPage.url()).searchParams.get("draft");
  const adminTools = await context.newPage();
  await adminTools.goto(origin + "/users?q=Staff");
  await adminTools.getByRole("cell", { name: "Synthetic staff", exact: true }).click();
  await adminTools.getByRole("button", { name: "Revoke all sessions", exact: true }).click();
  const revokeDialog = adminTools.getByRole("alertdialog", { name: "Revoke all sessions" });
  await revokeDialog.getByLabel("Administrative reason").click();
  await adminTools.getByRole("option", { name: "Security response", exact: true }).click();
  await revokeDialog.getByRole("button", { name: "Revoke all sessions", exact: true }).click();
  await expect(revokeDialog).toHaveCount(0);
  await expect.poll(() => application.auditLog.count({ where: {
    entityId: "staff", action: "USER_SESSIONS_REVOKED", reason: "Security response",
  } })).toBe(1);
  await adminTools.close();
  const rejected = await revokedPage.request.post(origin + "/api/drafts", { headers: { origin }, data: {
    id: revokedId, version: 1, workflow: "CUSTOMER", schemaVersion: 1, payload: {},
  } });
  assert.equal(rejected.status(), 401);
  await login(revokedPage, "Staff");
  await revokedPage.getByRole("button", { name: "Resume", exact: true }).click();
  await expect(name(revokedPage)).toHaveValue("Synthetic Revoked Staff Draft");
  await menu(revokedPage).click();
  await myDrafts(revokedPage).click();
  await revokedPage.getByRole("button", { name: "Discard", exact: true }).click();
  await revokedPage.getByRole("button", { name: "Discard draft", exact: true }).click();
  await expect(revokedPage.getByText("You have no saved drafts.")).toBeVisible();
  await revokedContext.close();

  await page.goto(customerDraft);
  await expect(saved(page)).toBeVisible();
  await age(page, "idle", 90_000);
  await page.reload();
  const idle = page.getByRole("alertdialog", { name: "Your session is about to expire" });
  await expect(idle).toContainText("Your draft has been saved.");
  await shot(page, "10-session-warning-saved", "1440px, ADMIN, light, inactivity warning with acknowledged draft");
  await idle.getByRole("button", { name: "Continue Session" }).click();
  await expect(idle).toHaveCount(0);
  await age(page, "midnight", 7_000);
  await page.evaluate(() => window.dispatchEvent(new Event("focus")));
  await expect(page.getByRole("alertdialog", { name: "Daily session ending" })).toBeVisible();
  await expect(page).toHaveURL(/\/login/, { timeout: 25_000 });
  await login(page, "Administrator");
  await expect(page.getByRole("alertdialog")).toContainText("Resume unfinished work");
  await page.getByRole("button", { name: "Continue to Dashboard", exact: true }).click();

  await page.goto(customerDraft);
  await expect(saved(page)).toBeVisible();
  await page.route("**/api/drafts", route => route.abort());
  await visible("#address").fill("Synthetic address after network interruption");
  await expect(page.getByRole("status").filter({ hasText: "Changes not saved" })).toBeVisible();
  await age(page, "idle", 90_000);
  await page.evaluate(() => window.dispatchEvent(new Event("focus")));
  await expect(idle).toContainText("Some recent changes have not been saved");
  await shot(page, "12-session-warning-unsaved", "1440px, ADMIN, light, inactivity warning during interrupted draft save");
  await idle.getByRole("button", { name: "Continue Session" }).click();
  await expect(idle).toHaveCount(0);
  await page.unroute("**/api/drafts");
  await page.getByRole("button", { name: "Retry Save" }).click();
  await expect(saved(page)).toBeVisible();
  await age(page, "idle", 6_000);
  await page.evaluate(() => window.dispatchEvent(new Event("focus")));
  await expect(page).toHaveURL(/\/login/, { timeout: 25_000 });
  await login(page, "Administrator");
  await expect(page.getByRole("alertdialog")).toContainText("Resume unfinished work");
  await page.getByRole("button", { name: "Continue to Dashboard", exact: true }).focus();
  await page.keyboard.press("Enter");
  await expect(page.getByRole("alertdialog")).toHaveCount(0);

  for (const width of [360, 390, 430]) {
    const touch = await browser.newContext({ viewport: { width, height: 820 }, isMobile: true, hasTouch: true });
    const target = await touch.newPage();
    watch(target);
    await login(target, "Staff", true);
    await target.goto(customerDraft);
    await expect(target.getByRole("status").filter({ hasText: "no longer available" })).toBeVisible();
    await target.goto(origin + "/customers/new");
    if (width === 430) {
      await target.evaluate(() => { localStorage.setItem("theme", "dark"); });
      await target.reload();
      await expect(target.locator("html")).toHaveClass(/dark/);
    }
    await name(target).fill(`Synthetic STAFF draft at ${width}`);
    await expect(saved(target)).toBeVisible();
    await target.goto(origin + "/dashboard");
    await menu(target).tap();
    await myDrafts(target).tap();
    await expect(target.getByText("Customer Registration", { exact: true })).toBeVisible();
    assert.equal(await target.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth), true);
    if (width === 390) {
      await shot(target, "06-mobile-my-drafts", "390px touch, STAFF, light, draft recovery list");
    }
    if (width === 430) {
      await shot(target, "11-mobile-dark-my-drafts", "430px touch, STAFF, dark, draft recovery list");
    }
    await target.getByRole("button", { name: "Resume", exact: true }).tap();
    await expect(name(target)).toHaveValue(`Synthetic STAFF draft at ${width}`);
    await target.locator("#notes").filter({ visible: true }).tap();
    await expect(target.locator("#notes").filter({ visible: true })).toBeFocused();
    await menu(target).tap();
    await myDrafts(target).tap();
    await target.getByRole("button", { name: "Discard", exact: true }).tap();
    await target.getByRole("button", { name: "Discard draft", exact: true }).tap();
    await expect(target.getByText("You have no saved drafts.")).toBeVisible();
    await target.getByRole("button", { name: "Done", exact: true }).tap();
    await expect(target.getByRole("alertdialog")).toHaveCount(0);
    const storage = await target.evaluate(() => JSON.stringify({ localStorage, sessionStorage }));
    assert.ok(!storage.includes("Synthetic STAFF draft"));
    await touch.close();
  }
  await page.goto(customerDraft);
  await expect(saved(page)).toBeVisible();
  await name(page).fill("Synthetic Standalone Registration");
  await visible("#nic").fill("200000000029");
  await visible("#mobile").fill("0771000099");
  await visible("#address").fill("Synthetic registration address");
  await expect(saved(page)).toBeVisible();
  await page.getByRole("button", { name: "Register Customer", exact: true }).click();
  await expect(page.getByText("This NIC number is already registered.", { exact: true })).toBeVisible();
  assert.equal(await application.userDraft.count({ where: { userId: "admin", workflow: "CUSTOMER", closedAt: null } }), 1);
  await visible("#nic").fill("200000000099");
  await expect(saved(page)).toBeVisible();
  await page.getByRole("button", { name: "Register Customer", exact: true }).click();
  await expect(page).toHaveURL(/\/customers(?:\?created=1)?$/);
  assert.equal(await application.userDraft.count({ where: { userId: "admin", workflow: "CUSTOMER", closedAt: null } }), 0);

  const product = await application.product.create({ data: { name: "Synthetic Draft Product", price: 1200, stockQuantity: 3 } });
  const vehicle = await application.vehicle.create({ data: {
    name: "Synthetic Draft Vehicle", registrationNumber: "DRAFT 1122", registrationNormalized: "DRAFT1122",
  } });
  await page.goto(origin + "/sales/new");
  for (const [id, value] of Object.entries({
    billNumber: "8899", fullName: "Synthetic Sale Registration", address: "Synthetic sale address",
    nic: "200000000199", mobile: "0771000199",
  })) await visible(`#${id}`).fill(value);
  const verifySaleCustomer = async () => {
    await page.getByRole("button", { name: "Check Record", exact: true }).click();
    await expect(page.getByText("No matching customer records found. You may proceed with the new sale registration.", { exact: true })).toBeVisible();
  };
  await verifySaleCustomer();
  await visible("#draftProductId").click();
  await page.getByRole("option", { name: "Synthetic Draft Product", exact: true }).click();
  await visible("#draftUnitPrice").fill("1250");
  await expect(saved(page)).toBeVisible();
  await page.reload();
  await expect(visible("#draftUnitPrice")).toHaveValue("1250");
  await verifySaleCustomer();
  await page.getByRole("button", { name: "Add product", exact: true }).click();
  await visible("#saleDate").click();
  await page.locator('[data-slot="popover-content"][data-open]').getByPlaceholder("YYYY-MM-DD").fill("2025-01-01");
  await page.getByRole("button", { name: "Set date", exact: true }).click();
  await visible("#advancePayment").fill("1250");
  await visible("#salesEmployeeId").click();
  await page.getByRole("option", { name: "Synthetic staff", exact: true }).click();
  await page.getByRole("checkbox", { name: /Also assign Driver duty/ }).check();
  await visible("#driver-vehicle").click();
  await page.getByRole("option", { name: /Synthetic Draft Vehicle/ }).click();
  await expect(saved(page)).toBeVisible();
  assert.equal((await application.product.findUnique({ where: { id: product.id } })).stockQuantity, 3);
  const saleDraftId = new URL(page.url()).searchParams.get("draft");
  await age(page, "idle", 7_000);
  await page.evaluate(() => window.dispatchEvent(new Event("focus")));
  await expect(page).toHaveURL(/\/login/, { timeout: 25_000 });
  await login(page, "Administrator");
  await page.getByText(/New Sale Registration .*Bill 8899/).locator("..").getByRole("button", { name: "Resume" }).click();
  await expect(page).toHaveURL(new RegExp(saleDraftId));
  await expect(saved(page)).toBeVisible();
  const savedSale = await application.userDraft.findUniqueOrThrow({ where: { userId_id: { userId: "admin", id: saleDraftId } } });
  const saveSaleFixture = async (payload, version) => {
    const response = await page.request.post(origin + "/api/drafts", { headers: { origin }, data: {
      id: saleDraftId, version, workflow: "SALE", schemaVersion: 1, payload,
    } });
    const result = await response.json();
    assert.equal(result.ok, true, result.reason);
    return result.draft.version;
  };
  const conflictingVersion = await saveSaleFixture({ ...savedSale.payload,
    selectedItems: savedSale.payload.selectedItems.map(item => ({ ...item, quantity: 4 })),
  }, savedSale.version);
  await application.sale.update({ where: { id: syntheticSale.id }, data: { billNumber: "8899" } });
  await page.reload();
  await expect(page.getByText(/The saved bill number is already registered/)).toBeVisible();
  await expect(page.getByText(/Review availability or stock for Synthetic Draft Product/)).toBeVisible();
  await expect(visible('[id^="price-"]').first()).toHaveValue("1250.00");
  await expect(page.getByRole("button", { name: "Register sale", exact: true })).toBeDisabled();
  await shot(page, "14-sale-revalidation", "1440px, ADMIN, light, recovered Sale flags the bill and stock conflicts without changing the saved entered price");
  await saveSaleFixture(savedSale.payload, conflictingVersion);
  await application.sale.update({ where: { id: syntheticSale.id }, data: { billNumber: syntheticSale.billNumber } });
  await application.employeeCommissionSettings.update({ where: { id: 1 },
    data: { driverDailyAmount: "2750.00", version: { increment: 1 } } });
  await page.reload();
  await expect(visible('[id^="price-"]').first()).toHaveValue("1250.00");
  await expect(page.getByRole("button", { name: "Register sale", exact: true })).toBeDisabled();
  await verifySaleCustomer();
  await expect(page.getByRole("checkbox", { name: /Also assign Driver duty/ })).toBeChecked();
  await expect(visible("#driver-vehicle")).toContainText("Synthetic Draft Vehicle");
  await page.getByRole("button", { name: "Register sale", exact: true }).click();
  const driverReview = page.getByRole("alertdialog", { name: "Review daily Driver commission" });
  await expect(driverReview).toContainText("LKR 2750.00");
  await expect(driverReview).toContainText(`LKR ${savedSale.payload.driverRate}`);
  await shot(page, "15-stale-driver-rate", "1440px, ADMIN, light, recovered Sale requires explicit Driver rate review");
  assert.equal(await application.sale.count({ where: { billNumber: "8899" } }), 0);
  assert.equal(await application.userDraft.count({ where: { id: saleDraftId, closedAt: null } }), 1);
  await driverReview.getByRole("button", { name: "Use Current Rate" }).click();
  await expect(driverReview).toHaveCount(0);
  await expect(visible('[id^="price-"]').first()).toHaveValue("1250.00");
  await page.getByRole("button", { name: "Register sale", exact: true }).click();
  await expect.poll(() => application.sale.count({ where: { billNumber: "8899" } })).toBe(1);
  assert.equal((await application.product.findUnique({ where: { id: product.id } })).stockQuantity, 2);
  assert.equal(await application.vehicleDriverDay.count({ where: { vehicleId: vehicle.id, employeeId: "staff-employee" } }), 1);
  const driverEarning = await application.employeeDriverDay.findFirstOrThrow({ where: { employeeId: "staff-employee", assigned: true } });
  assert.equal(driverEarning.amount.toFixed(2), "2750.00");
  assert.equal(await application.userDraft.count({ where: { userId: "admin", workflow: "SALE", closedAt: null } }), 1);
  assert.deepEqual(errors, []);
  assert.equal(await application.customer.count(), 3);
  assert.equal(await application.sale.count(), 2);
  await context.close();
  writeFileSync(join(images, "INDEX.md"), ["# Phase 3E synthetic draft browser evidence", "", ...entries, ""].join("\n"));
}
