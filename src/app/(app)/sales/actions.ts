"use server";

import { changeCost, costPoolSelect } from "@/lib/inventory-cost";

import { createHmac, randomUUID, timingSafeEqual } from "node:crypto";
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { Prisma } from "@/generated/prisma/client";
import { prisma } from "@/lib/prisma";
import { requireUser } from "@/lib/auth-guards";
import { DraftPostingError, formDraftDigest, lockDraftForPosting, matchDraftForm, parseDraftRef, retireUserDraft } from "@/lib/user-drafts";
import { dateText } from "@/lib/employee-dates";
import { employedOnSql } from "@/lib/employee-employment";
import { DriverRateChanged, recordDriverDecision, type DriverRateChange } from "@/lib/employee-driver";
import { lockCommissionRates, parseCommissionRate } from "@/lib/commission-settings";
import { lockVehicleDriverDays, recordVehicleDriverDay } from "@/lib/vehicle-management";
import { isVehicleEligibleForDate, prepareInitialSaleVehicleAssociation, readSaleVehicleAssociation, saleVehicleSourceId } from "@/lib/sale-vehicle-management";
import { beginSaleRegistrationAttempt, finalizeSaleRegistrationAttempt, isSaleRegistrationReceiptConflictDetails, parseSaleDriverIntent, runSaleRegistrationTransactionWithRetry, runSaleVehicleRegistrationEffects, saleRegistrationPayloadDigest, saleRegistrationPayloadVersion, saleVehicleWritesEnabled, validateSaleRegistrationRequestKey } from "@/lib/sale-registration-idempotency";
import { parseSaleRegistrationContext, singleFormValue, type SaleRegistrationContext } from "@/lib/sale-registration-context";
import { lockEmployeeCommission } from "@/lib/employee-commission-adjustment";
import { salesCommissionAmount } from "@/lib/employee-commission-money";
import { lockInventoryProducts } from "@/lib/inventory-lock";
import { normalizeNic, validateCustomerContact } from "@/lib/customer-contact";
import { collectionAreaIdentity, normalizeCollectionArea, uniqueCollectionAreas } from "@/lib/collection-area";
import { customerPhoneOwnershipWhere } from "@/lib/customer-ownership";
import { authorizeCustomerMutation } from "@/lib/customer-admin-approval";
import {
  getUniqueCustomerField,
  hasPrismaCode,
} from "@/lib/customer-prisma-errors";
import {
  calculateLineTotalCents,
  calculateSaleTotalCents,
  createInstallmentPlan,
  formatCents,
  parseIsoDate,
  parseMoneyToCents,
} from "./_lib/calculations";
import { isValidSaleBillNumber } from "./_lib/record-check-validation";
import {
  analyzeIdentifierMatches,
  rankCustomerMatches,
} from "./_lib/customer-match";
export type SaleRegistrationState = {
  error?: string;
  driverRateChange?: DriverRateChange;
};

async function persistInitialSaleVehicle(tx: Prisma.TransactionClient, input: {
  associationId: string;
  sale: { id: string; salesEmployeeId: string | null; saleDate: Date; status: string };
  vehicle: { id: string; name: string; registrationNumber: string; isActive: boolean; deactivatedAt: Date | null };
  actorId: string;
  driverDuty: Parameters<typeof prepareInitialSaleVehicleAssociation>[0]["driverDuty"];
  linkedSource?: { vehicleDriverDayId: string; vehicleDriverDayCreated: boolean; sourceId: string; employeeId: string; vehicleId: string; day: Date };
  eventId?: string;
}) {
  const eventId = input.eventId ?? randomUUID();
  const prepared = prepareInitialSaleVehicleAssociation({
    sale: input.sale, vehicle: input.vehicle, actorId: input.actorId, driverDuty: input.driverDuty,
    associationId: input.associationId, eventId, linkedSource: input.linkedSource,
  });
  const event = prepared.event;
  await tx.$executeRaw`
    INSERT INTO "SaleVehicleEvent" (
      id, "saleVehicleId", sequence, "eventType", "previousVehicleId", "newVehicleId", "previousVehicleLabel", "newVehicleLabel",
      "previousActive", "newActive", "saleDateAtEvent", "previousDriverLinkageState", "newDriverLinkageState",
      "driverLinkageOriginEventId", "currentDriverSourceEventId", "previousDriverSourceEventId", "deactivatedDriverSourceEventId",
      "vehicleDriverDayId", "vehicleDriverDayCreated", "driverSourceType", "driverSourceId", "actorId", reason,
      "operationKey", "operationDigest", "cancellationId", "saleCorrectionId"
    ) VALUES (
      ${event.id}, ${event.saleVehicleId}, ${event.sequence}, ${event.eventType}::"SaleVehicleEventType", ${event.previousVehicleId},
      ${event.newVehicleId}, ${event.previousVehicleLabel}, ${event.newVehicleLabel}, ${event.previousActive}, ${event.newActive},
      ${event.saleDateAtEvent}::date, ${event.previousDriverLinkageState}::"SaleVehicleDriverLinkageState",
      ${event.newDriverLinkageState}::"SaleVehicleDriverLinkageState", ${event.driverLinkageOriginEventId},
      ${event.currentDriverSourceEventId}, ${event.previousDriverSourceEventId}, ${event.deactivatedDriverSourceEventId},
      ${event.vehicleDriverDayId}, ${event.vehicleDriverDayCreated}, ${event.driverSourceType}, ${event.driverSourceId},
      ${event.actorId}, ${event.reason}, ${event.operationKey}, ${event.operationDigest}, ${event.cancellationId}, ${event.saleCorrectionId}
    )
  `;
  await tx.auditLog.create({ data: {
    userId: input.actorId, entityType: "SaleVehicleEvent", entityId: event.id,
    action: "SALE_VEHICLE_ASSOCIATION_ASSOCIATED",
    afterData: { saleId: input.sale.id, saleVehicleId: prepared.aggregate.id, eventId: event.id,
      driverLinkageState: event.newDriverLinkageState, driverSourceId: event.driverSourceId },
  } });
}

async function createInitialSaleVehicleAggregate(tx: Prisma.TransactionClient, saleId: string, vehicleId: string, actorId: string) {
  const associationId = randomUUID();
  await tx.$executeRaw`
    INSERT INTO "SaleVehicle" (id, "saleId", "vehicleId", active, "createdById", "updatedById", "createdAt", "updatedAt", version)
    VALUES (${associationId}, ${saleId}, ${vehicleId}, TRUE, ${actorId}, ${actorId}, now(), now(), 1)
  `;
  return associationId;
}

export async function createSaleRegistration(
  _previousState: SaleRegistrationState,
  formData: FormData,
): Promise<SaleRegistrationState> {
  const session = await requireUser();
  const scalarNames = ["draftId", "draftVersion", "driverDecision", "registrationRequestKey", "reviewedDriverRate", "vehicleId",
    "billNumber", "fullName", "nic", "mobile", "additionalMobile", "address", "area", "guarantorDetails", "salesEmployeeId",
    "notes", "items", "advancePayment", "monthlyInstallmentAmount", "saleDate", "firstInstallmentDate", "verificationToken",
    "selectedCustomerId", "updateCustomerProfile"] as const;
  const scalarValues = new Map<string, FormDataEntryValue | null>();
  try {
    for (const name of scalarNames) scalarValues.set(name, singleFormValue(formData, name));
  } catch {
    return { error: "invalid" };
  }
  const get = (name: typeof scalarNames[number]) => scalarValues.get(name) ?? null;
  const submittedDraftRef = parseDraftRef(formData);
  let registrationContext: SaleRegistrationContext;
  try {
    registrationContext = parseSaleRegistrationContext(get("draftId"), get("draftVersion"));
    if ((submittedDraftRef?.id.toLowerCase() ?? null) !== registrationContext.draftId ||
      (submittedDraftRef?.version ?? null) !== registrationContext.draftVersion) return { error: "invalid" };
  } catch {
    return { error: "invalid" };
  }
  const draftRef = registrationContext.draftId
    ? { id: registrationContext.draftId, version: registrationContext.draftVersion as number } : null;
  const draftFields = {
    billNumber: "billNumber", customerName: "fullName", customerAddress: "address", customerNic: "nic",
    customerMobile: "mobile", customerAdditionalMobile: "additionalMobile", selectedCustomerId: "selectedCustomerId",
    customerArea: "area", customerGuarantor: "guarantorDetails", salesEmployeeId: "salesEmployeeId",
    driverDecision: "driverDecision", requestKey: "registrationRequestKey", vehicleId: "vehicleId", saleDate: "saleDate", firstInstallmentDate: "firstInstallmentDate",
    advancePayment: "advancePayment", monthlyInstallmentAmount: "monthlyInstallmentAmount", notes: "notes",
  };
  const submissionDigest = draftRef ? formDraftDigest(formData, { ...draftFields, items: "items", profile: "updateCustomerProfile" }) : "";
  const legacyDraftSubmissionDigest = draftRef ? formDraftDigest(formData, {
    ...Object.fromEntries(Object.entries(draftFields).filter(([key]) => key !== "requestKey")),
    items: "items", profile: "updateCustomerProfile",
  }) : "";
  const driverDecisionRaw = get("driverDecision");
  const parsedDriverIntent = parseSaleDriverIntent(driverDecisionRaw);
  if (!parsedDriverIntent.valid) return { error: "invalid" };
  const driverDecision = parsedDriverIntent.decision ?? undefined;
  const requestKeyInput = get("registrationRequestKey");
  if (!validateSaleRegistrationRequestKey(requestKeyInput)) return { error: "registration-key" };
  const registrationRequestKey = requestKeyInput.toLowerCase();
  const reviewedDriverRateRaw = get("reviewedDriverRate");
  if (reviewedDriverRateRaw !== null && typeof reviewedDriverRateRaw !== "string") return { error: "invalid" };
  const reviewedDriverRate = typeof reviewedDriverRateRaw === "string" ? reviewedDriverRateRaw.trim() : null;
  const reviewedDriverRateCanonical = driverDecision === "assign" || driverDecision === "suggested"
    ? parseCommissionRate("driverDailyAmount", reviewedDriverRate ?? "")?.toFixed(2) ?? null : null;
  if ((driverDecision === "assign" || driverDecision === "suggested") && !reviewedDriverRateCanonical) return { error: "invalid" };
  const vehicleRaw = get("vehicleId");
  if (vehicleRaw !== null && typeof vehicleRaw !== "string") return { error: "invalid" };
  const vehicleId = typeof vehicleRaw === "string" ? vehicleRaw.trim() : "";
  const billNumber = String(get("billNumber") ?? "").trim();
  const fullName = String(get("fullName") ?? "").trim();
  const contactValidation = validateCustomerContact({
    nic: String(get("nic") ?? ""),
    mobile: String(get("mobile") ?? ""),
    additionalMobile: String(get("additionalMobile") ?? ""),
  });
  const { nic, mobile, additionalMobile } = contactValidation.normalized;
  const address = String(get("address") ?? "").trim();
  const area = normalizeCollectionArea(String(get("area") ?? ""));
  const guarantorDetails = String(
    get("guarantorDetails") ?? "",
  ).trim();
  const employeeInput = get("salesEmployeeId");
  if (employeeInput === null || employeeInput === "") return { error: "employee-required" };
  if (typeof employeeInput !== "string" || !/^[A-Za-z0-9_-]{1,128}$/.test(employeeInput)) return { error: "employee" };
  const salesEmployeeId = employeeInput;
  const notes = String(get("notes") ?? "").trim();
  // Read multiple sale items from the form.
  const itemsText = String(get("items") ?? "");
  let parsedItems: unknown;
  try {
    parsedItems = JSON.parse(itemsText);
  } catch {
    return { error: "invalid" };
  }
  if (
    !Array.isArray(parsedItems) ||
    parsedItems.length === 0 ||
    parsedItems.length > 100
  ) {
    return { error: "invalid" };
  }
  // Normalize and validate each submitted item.
  const items: {
    productId: string;
    productBrandId: string | null;
    quantity: number;
    unitPriceCents: number;
    lineTotalCents: number;
  }[] = [];
  const itemKeys = new Set<string>();
  let totalCents = 0;
  for (const rawItem of parsedItems) {
    if (
      typeof rawItem !== "object" ||
      rawItem === null ||
      Array.isArray(rawItem)
    ) {
      return { error: "invalid" };
    }
    const item = rawItem as Record<string, unknown>;
    const productId =
      typeof item.productId === "string" ? item.productId.trim() : "";
    const productBrandId =
      item.productBrandId === null ||
      item.productBrandId === undefined ||
      item.productBrandId === ""
        ? null
        : typeof item.productBrandId === "string"
          ? item.productBrandId.trim()
          : null;
    const quantity = Number(item.quantity);
    const unitPriceCents = parseMoneyToCents(String(item.unitPrice ?? ""));
    if (
      !productId ||
      (item.productBrandId !== null &&
        item.productBrandId !== undefined &&
        item.productBrandId !== "" &&
        (typeof item.productBrandId !== "string" || !productBrandId)) ||
      !Number.isInteger(quantity) ||
      quantity < 1 ||
      quantity > 10000 ||
      unitPriceCents === null ||
      unitPriceCents <= 0
    ) {
      return { error: "invalid" };
    }
    const itemKey = `${productId}:${productBrandId ?? "base"}`;
    // The same product and brand combination must appear only once.
    if (itemKeys.has(itemKey)) {
      return { error: "invalid" };
    }
    itemKeys.add(itemKey);
    const lineTotalCents = calculateLineTotalCents(unitPriceCents, quantity);
    if (lineTotalCents === null) {
      return { error: "amount" };
    }
    const nextTotalCents = calculateSaleTotalCents([
      totalCents,
      lineTotalCents,
    ]);
    if (nextTotalCents === null) {
      return { error: "amount" };
    }
    totalCents = nextTotalCents;
    items.push({
      productId,
      productBrandId,
      quantity,
      unitPriceCents,
      lineTotalCents,
    });
  }
  const advanceInput = String(get("advancePayment") ?? "").trim();
  const advanceCents =
    advanceInput === "" ? 0 : parseMoneyToCents(advanceInput);
  const monthlyInput = String(
    get("monthlyInstallmentAmount") ?? "",
  ).trim();
  const monthlyCents = advanceCents === totalCents ? 0 : parseMoneyToCents(
    monthlyInput,
  );
  const saleDate = parseIsoDate(String(get("saleDate") ?? ""));
  const firstInstallmentDate = advanceCents === totalCents ? saleDate : parseIsoDate(
    String(get("firstInstallmentDate") ?? ""),
  );
  const valid =
    isValidSaleBillNumber(billNumber) &&
    fullName.length >= 2 &&
    fullName.length <= 150 &&
    !contactValidation.nicError &&
    !contactValidation.mobileError &&
    address.length >= 3 &&
    address.length <= 500 &&
    area.length <= 150 &&
    !contactValidation.additionalMobileError &&
    guarantorDetails.length <= 2000 &&
    notes.length <= 2000 &&
    advanceCents !== null &&
    monthlyCents !== null &&
    advanceCents >= 0 &&
    monthlyCents >= 0 &&
    saleDate !== null &&
    firstInstallmentDate !== null;
  if (!valid) {
    return { error: "invalid" };
  }
  const verificationToken = String(get("verificationToken") ?? "");
  const selectedCustomerId = String(get("selectedCustomerId") ?? "");
  const updateCustomerProfile =
    String(get("updateCustomerProfile") ?? "") === "1";
  const verifiedRecord = verifyRecordToken(verificationToken, {
    userId: session.user.id,
    billNumber,
    fullName,
    address,
    nic,
    mobile,
    additionalMobile,
    area,
    guarantorDetails,
    selectedCustomerId,
    updateCustomerProfile,
  });

  const installmentPlan = createInstallmentPlan({
    totalCents,
    advanceCents,
    monthlyCents,
    saleDate,
    firstInstallmentDate,
  });
  if (!installmentPlan.success) return { error: installmentPlan.error };

  const { balanceCents, installments } = installmentPlan.plan;
  const registrationDigest = saleRegistrationPayloadDigest({
    billNumber, customer: { selectedCustomerId: selectedCustomerId || null, fullName, address, nic, mobile,
      additionalMobile: additionalMobile || null, area: area || null, guarantorDetails: guarantorDetails || null,
      notes: notes || null, updateCustomerProfile,
      profileApprovalActorId: updateCustomerProfile ? signedRecordApprovalActorId(verificationToken) : null },
    salespersonId: salesEmployeeId, saleDate: dateText(saleDate),
    items: items.map(item => ({ productId: item.productId, productBrandId: item.productBrandId,
      quantity: item.quantity, unitPriceCents: item.unitPriceCents, lineTotalCents: item.lineTotalCents })),
    totalCents, advanceCents, monthlyCents, firstInstallmentDate: dateText(firstInstallmentDate),
    installments: installments.map(item => ({ number: item.installmentNumber, dueDate: dateText(item.dueDate), amountCents: item.amountCents })),
    vehicleId: vehicleId || null,
    driverDecision: { supplied: parsedDriverIntent.supplied, value: driverDecisionRaw },
    reviewedDriverRate: reviewedDriverRateCanonical,
    submittedDraft: registrationContext,
  });
  let deletedRegistrationReplay = false;
  try {
    await runSaleRegistrationTransactionWithRetry(() => prisma.$transaction(async (tx) => {
      const start = await beginSaleRegistrationAttempt({
        lockRequest: async () => { await tx.$queryRaw`SELECT 1 FROM pg_advisory_xact_lock(hashtext('sale-registration-request'), hashtext(${session.user.id + ":" + registrationRequestKey}))`; },
        readReceipt: async () => {
          const rows = await tx.$queryRaw<{ payloadVersion: number; payloadDigest: string; originalSaleId: string; saleId: string | null }[]>`
            SELECT "payloadVersion", "payloadDigest", "originalSaleId", "saleId"
            FROM "SaleRegistrationSubmission" WHERE "actorId"=${session.user.id} AND "requestKey"=${registrationRequestKey}::uuid
          `;
          return rows[0] ?? null;
        },
        digest: registrationDigest, vehicleSelected: Boolean(vehicleId), driverDecision: driverDecision ?? null,
        vehicleWritesEnabled: saleVehicleWritesEnabled(process.env.SALE_VEHICLE_WRITES_ENABLED),
      });
      if (start === "DELETED") { deletedRegistrationReplay = true; return; }
      if (start === "COMPLETED") return;
      const draft = draftRef && await lockDraftForPosting(tx, session.user, "SALE", draftRef);
      if (draft?.receipt) {
        if (draft.receipt !== submissionDigest && draft.receipt !== legacyDraftSubmissionDigest) throw new DraftPostingError();
        return;
      }
      if (draft) {
        const payload = matchDraftForm(draft.payload, formData, draftFields);
        const savedItems = payload.selectedItems;
        if (!Array.isArray(savedItems) || payload.profileUpdateRequested !== (get("updateCustomerProfile") === "1") ||
          JSON.stringify(savedItems.map(item => {
            if (!item || typeof item !== "object" || Array.isArray(item)) throw new DraftPostingError();
            return { productId: item.productId, productBrandId: item.productBrandId, quantity: item.quantity, unitPrice: item.unitPrice };
          })) !== JSON.stringify(parsedItems)) throw new DraftPostingError();
      }
      if (!verifiedRecord) throw new Error("CUSTOMER_UNAVAILABLE");
      // Hold the employee active through the sale commit, including concurrent deactivation.
      const [employee] = await tx.$queryRaw<{ id: string }[]>`
        SELECT e.id FROM "Employee" e WHERE e.id=${salesEmployeeId} AND e."isActive"
          AND ${employedOnSql(dateText(saleDate))}
        FOR SHARE OF e
      `;
      if (!employee) throw new Error("EMPLOYEE_UNAVAILABLE");
      if (vehicleId || driverDecision === "assign" || driverDecision === "suggested") await lockCommissionRates(tx);
      await lockEmployeeCommission(tx, salesEmployeeId);
      const productIds = [...new Set(items.map(item => item.productId))].sort();
      await lockInventoryProducts(tx, productIds);
      // Row locks reject a Serializable snapshot taken before a competing stock initialization committed.
      await tx.$queryRaw`SELECT id FROM "Product" WHERE id IN (${Prisma.join(productIds)}) ORDER BY id FOR SHARE`;
      const variantIds = [...new Set(items.flatMap(item => item.productBrandId ? [item.productBrandId] : []))].sort();
      if (variantIds.length) {
        await tx.$queryRaw`SELECT id FROM "ProductBrand" WHERE id IN (${Prisma.join(variantIds)}) ORDER BY id FOR SHARE`;
      }

      const saleItems: {
        productId: string;
        productBrandId: string | null;
        productName: string;
        brandName: string | null;
        quantity: number;
        unitPrice: ReturnType<typeof formatCents>;
        lineTotal: ReturnType<typeof formatCents>;
        issue: { previousStock: number; evidence: ReturnType<typeof changeCost>["evidence"] } | null;
      }[] = [];
      // Validate and deduct stock for every selected item.
      for (const item of items) {
        const product = await tx.product.findFirst({
          where: {
            id: item.productId,
            isActive: true,
          },
          select: {
            id: true,
            name: true,
            stockInitialized: true,
            ...costPoolSelect,
            productBrands: {
              select: {
                id: true,
                isActive: true,
                brandId: true,
                stockInitialized: true,
                ...costPoolSelect,
                brand: { select: { name: true } },
              },
            },
          },
        });
        if (!product) {
          throw new Error("PRODUCT_UNAVAILABLE");
        }
        let selectedProductBrandId: string | null = null;
        let pool: typeof product | (typeof product.productBrands)[number] = product;
        if (product.productBrands.length > 0) {
          if (!item.productBrandId) {
            throw new Error("PRODUCT_BRAND_REQUIRED");
          }
          const productBrand = product.productBrands.find(
            (option) => option.id === item.productBrandId,
          );
          if (!productBrand?.isActive) {
            throw new Error("PRODUCT_BRAND_UNAVAILABLE");
          }
          const [activeBrand] = await tx.$queryRaw<{ id: string }[]>`
            SELECT id FROM "Brand" WHERE id=${productBrand.brandId} AND "isActive" FOR SHARE
          `;
          if (!activeBrand) throw new Error("PRODUCT_BRAND_UNAVAILABLE");
          pool = productBrand;
          selectedProductBrandId = productBrand.id;
        } else if (item.productBrandId) {
          throw new Error("PRODUCT_BRAND_UNAVAILABLE");
        }
        let issue: (typeof saleItems)[number]["issue"] = null;
        if (pool.stockInitialized) {
          const previousStock = pool.stockQuantity;
          if (previousStock < item.quantity) throw new Error("INSUFFICIENT_STOCK");
          const cost = changeCost(pool, -item.quantity, null, "AVERAGE");
          const where = { id: pool.id, isActive: true, stockInitialized: true, stockQuantity: { gte: item.quantity } };
          const stockUpdate = selectedProductBrandId
            ? await tx.productBrand.updateMany({ where: { ...where, productId: product.id }, data: cost.balance })
            : await tx.product.updateMany({ where, data: cost.balance });
          if (stockUpdate.count !== 1) {
            throw new Error("INSUFFICIENT_STOCK");
          }
          issue = { previousStock, evidence: cost.evidence };
        }
        saleItems.push({
          issue,
          productId: product.id,
          productBrandId: selectedProductBrandId,
          productName: product.name,
            brandName:
              product.productBrands.find(
                (option) => option.id === selectedProductBrandId,
              )?.brand.name ?? null,
          quantity: item.quantity,
          unitPrice: formatCents(item.unitPriceCents),
          lineTotal: formatCents(item.lineTotalCents),
        });
      }
      // The verified identity is authoritative; do not infer a customer from
      // a changed NIC/mobile. Existing customer master data stays unchanged.
      if (area) {
        await tx.collectionArea.upsert({
          where: { normalizedName: collectionAreaIdentity(area) },
          create: { name: area, normalizedName: collectionAreaIdentity(area) },
          update: {},
        });
      }

      let customerId: string;
      if (selectedCustomerId) {
        const selected = await tx.customer.findUnique({
          where: { id: selectedCustomerId },
        });
        if (!selected) throw new Error("CUSTOMER_UNAVAILABLE");
        customerId = selected.id;

        if (updateCustomerProfile) {
          const approver = await tx.user.findFirst({
            where: {
              id: verifiedRecord.profileUpdateApprovedById,
              role: "ADMIN",
              isActive: true,
              OR: [{ employeeId: null }, { employee: { isActive: true } }],
            },
            select: { id: true },
          });
          if (!approver) throw new Error("ADMIN_APPROVAL_EXPIRED");

          const nextProfile = {
            fullName,
            nic,
            mobile,
            additionalMobile:
              additionalMobile || selected.additionalMobile || null,
            address,
            area: verifiedRecord.area || selected.area || null,
            guarantorDetails:
              verifiedRecord.guarantorDetails ||
              selected.guarantorDetails ||
              null,
          };
          const [nicOwner, phoneOwner] = await Promise.all([
            tx.customer.findFirst({
              where: { id: { not: selected.id }, nic: nextProfile.nic },
              select: { id: true },
            }),
            tx.customerPhone.findFirst({
              where: customerPhoneOwnershipWhere(
                [nextProfile.mobile, nextProfile.additionalMobile ?? ""],
                selected.id,
              ),
              select: { id: true },
            }),
          ]);
          if (nicOwner || phoneOwner) throw new Error("CUSTOMER_CONFLICT");

          const profileChanged =
            selected.fullName !== nextProfile.fullName ||
            selected.nic !== nextProfile.nic ||
            selected.mobile !== nextProfile.mobile ||
            selected.additionalMobile !== nextProfile.additionalMobile ||
            selected.address !== nextProfile.address ||
            selected.area !== nextProfile.area ||
            selected.guarantorDetails !== nextProfile.guarantorDetails;

          if (profileChanged) {
            const updated = await tx.customer.update({
              where: { id: selected.id },
              data: nextProfile,
            });
            await tx.auditLog.create({
              data: {
                userId: session.user.id,
                action: "CUSTOMER_UPDATED_DURING_SALE",
                entityType: "Customer",
                entityId: selected.id,
                reason:
                  session.user.id === approver.id
                    ? "Updated during sale registration by administrator"
                    : "Updated during sale registration with administrator authorization",
                beforeData: {
                  fullName: selected.fullName,
                  nic: selected.nic,
                  mobile: selected.mobile,
                  additionalMobile: selected.additionalMobile,
                  address: selected.address,
                  area: selected.area,
                  guarantorDetails: selected.guarantorDetails,
                },
                afterData: {
                  fullName: updated.fullName,
                  nic: updated.nic,
                  mobile: updated.mobile,
                  additionalMobile: updated.additionalMobile,
                  address: updated.address,
                  area: updated.area,
                  guarantorDetails: updated.guarantorDetails,
                  approvedByUserId: approver.id,
                },
              },
            });
          }
        }
      } else {
        // Never create a second master record with an already-owned unique
        // identifier. Staff must select the existing identity or resolve it.
        const [nicOwner, phoneOwner] = await Promise.all([
          tx.customer.findUnique({ where: { nic }, select: { id: true } }),
          tx.customerPhone.findFirst({
            where: customerPhoneOwnershipWhere([mobile, additionalMobile]),
            select: { id: true },
          }),
        ]);
        if (nicOwner || phoneOwner) throw new Error("CUSTOMER_CONFLICT");
        const customer = await tx.customer.create({
          data: {
            fullName,
            nic,
            mobile,
            additionalMobile: additionalMobile || null,
            address,
            area: area || null,
            guarantorDetails: guarantorDetails || null,
            notes: notes || null,
          },
          select: { id: true },
        });
        customerId = customer.id;
      }

      const existingBill = await tx.sale.findFirst({
        where: { billNumber: { equals: billNumber, mode: "insensitive" } },
        select: { id: true },
      });
      if (existingBill) throw new Error("DUPLICATE_BILL");

      // Create one sale containing all selected products.
      const createdSale = await tx.sale.create({
        data: {
          billNumber,
          customerId,
          salesEmployeeId,
          saleDate,
          totalAmount: formatCents(totalCents),
          advancePayment: formatCents(advanceCents),
          notes: notes || null,
          status: balanceCents === 0 ? "PAID" : "ACTIVE",
          customerSnapshot: {
            create: {
              fullName,
              nic,
              mobile,
              additionalMobile: additionalMobile || null,
              address,
              area: area || null,
              guarantorDetails: guarantorDetails || null,
            },
          },
          items: {
            create: saleItems.map((item) => ({
              productId: item.productId,
              productBrandId: item.productBrandId,
              productName: item.productName,
              quantity: item.quantity,
              unitPrice: item.unitPrice,
              lineTotal: item.lineTotal,
              stockDeducted: item.issue !== null,
            })),
          },
          installments: {
            create: installments.map((installment) => ({
              installmentNumber: installment.installmentNumber,
              dueDate: installment.dueDate,
              scheduledAmount: formatCents(installment.amountCents),
            })),
          },
        },
        select: {
          id: true,
          items: {
            select: {
              id: true,
              productId: true,
              productBrandId: true,
              productName: true,
              quantity: true,
              product: { select: { salesCommission: true } },
              productBrand: { select: { salesCommission: true, brand: { select: { name: true } } } },
            },
          },
        },
      });

      await runSaleVehicleRegistrationEffects({
        decision: driverDecision ?? null,
        vehicleSelected: Boolean(vehicleId),
        applyDecision: decision => recordDriverDecision(tx, salesEmployeeId, saleDate, session.user.id, decision, "SALES", reviewedDriverRate),
        readAssignedDuty: async () => {
          const assignedRows = await tx.$queryRaw<{ assigned: boolean }[]>`
            SELECT assigned FROM "EmployeeDriverDay" WHERE "employeeId"=${salesEmployeeId} AND day=${saleDate}::date FOR UPDATE
          `;
          const dutyAssigned = assignedRows[0]?.assigned === true;
          if (dutyAssigned) await lockVehicleDriverDays(tx, [{ employeeId: salesEmployeeId, vehicleId, day: saleDate }]);
          return dutyAssigned;
        },
        persistVehicle: async vehicleOutcome => {
        if (vehicleId.length > 100) throw new Error("VEHICLE_UNAVAILABLE");
        const vehicleRows = await tx.$queryRaw<{ id: string; name: string; registrationNumber: string; isActive: boolean; deactivatedAt: Date | null }[]>`
          SELECT id, name, "registrationNumber", "isActive", "deactivatedAt" FROM "Vehicle"
          WHERE id=${vehicleId} FOR SHARE
        `;
        const vehicle = vehicleRows[0];
        if (!vehicle || !isVehicleEligibleForDate(vehicle, saleDate)) throw new Error("VEHICLE_UNAVAILABLE");
        const associationId = await createInitialSaleVehicleAggregate(tx, createdSale.id, vehicle.id, session.user.id);
        let linkedSource: { vehicleDriverDayId: string; vehicleDriverDayCreated: boolean; sourceId: string; employeeId: string; vehicleId: string; day: Date } | undefined;
        if (vehicleOutcome.linked) {
          const priorDay = await tx.$queryRaw<{ id: string }[]>`
            SELECT id FROM "VehicleDriverDay" WHERE "employeeId"=${salesEmployeeId} AND "vehicleId"=${vehicleId} AND day=${saleDate}::date FOR UPDATE
          `;
          const eventId = randomUUID();
          const sourceId = saleVehicleSourceId(eventId);
          const vehicleDriverDayId = await recordVehicleDriverDay(tx, {
            actorId: session.user.id, employeeId: salesEmployeeId, vehicleId, day: saleDate,
            sourceType: "SALES", sourceId, sourceMustBeNew: true,
          });
          const sourceRows = await tx.$queryRaw<{ vehicleDayId: string; isActive: boolean; employeeId: string; vehicleId: string; day: Date }[]>`
            SELECT source."vehicleDayId", source."isActive", day."employeeId", day."vehicleId", day.day
            FROM "VehicleDriverSource" source JOIN "VehicleDriverDay" day ON day.id=source."vehicleDayId"
            WHERE source."sourceType"='SALES' AND source."sourceId"=${sourceId} FOR UPDATE OF source, day
          `;
          const source = sourceRows[0];
          if (!source || source.vehicleDayId !== vehicleDriverDayId || !source.isActive || source.employeeId !== salesEmployeeId ||
            source.vehicleId !== vehicleId || dateText(source.day) !== dateText(saleDate)) throw new Error("VEHICLE_SOURCE_PROVENANCE_INVALID");
          linkedSource = { vehicleDriverDayId, vehicleDriverDayCreated: priorDay.length === 0, sourceId, employeeId: salesEmployeeId, vehicleId, day: saleDate };
          await persistInitialSaleVehicle(tx, {
            associationId,
            sale: { id: createdSale.id, salesEmployeeId, saleDate, status: balanceCents === 0 ? "PAID" : "ACTIVE" },
            vehicle, actorId: session.user.id, driverDuty: { intent: "AFFIRMATIVE", decision: driverDecision as "assign" | "suggested", employeeId: salesEmployeeId, day: saleDate, decisionApplied: true },
            linkedSource, eventId,
          });
        } else {
          await persistInitialSaleVehicle(tx, {
            associationId,
            sale: { id: createdSale.id, salesEmployeeId, saleDate, status: balanceCents === 0 ? "PAID" : "ACTIVE" },
            vehicle, actorId: session.user.id, driverDuty: { intent: "OFF" },
          });
        }
        },
      });
      await tx.employeeCommissionSource.createMany({
        data: createdSale.items.map((item) => {
          const unitCommission = item.productBrand
            ? item.productBrand.salesCommission
            : item.product.salesCommission;
          return {
            employeeId: salesEmployeeId,
            saleItemId: item.id,
            businessDate: saleDate,
            postedAt: new Date(),
            productName: item.productName,
            brandName: item.productBrand?.brand.name ?? null,
            quantity: item.quantity,
            unitCommission,
            amount: salesCommissionAmount(unitCommission, item.quantity),
          };
        }),
      });

      await tx.inventoryMovement.createMany({
        data: createdSale.items.flatMap((createdItem) => {
          const source = saleItems.find(
            (item) =>
              item.productId === createdItem.productId &&
              item.productBrandId === createdItem.productBrandId,
          );
          if (!source) throw new Error("INVENTORY_IDENTITY_UNAVAILABLE");
          if (!source.issue) return [];
          return [{
            productId: createdItem.productId,
            productBrandId: createdItem.productBrandId,
            productNameSnapshot: source.productName,
            productBrandIdSnapshot: source.productBrandId,
            brandNameSnapshot: source.brandName,
            type: "SALE_ISSUE" as const,
            direction: "OUT" as const,
            quantity: source.quantity,
            previousStock: source.issue.previousStock,
            resultingStock: source.issue.previousStock - source.quantity,
            businessDate: saleDate,
            saleId: createdSale.id,
            saleItemId: createdItem.id,
            actorUserId: session.user.id,
            reason: "Stock issued for sale registration",
            originatingEventKey: `sale-issue:${createdSale.id}:${createdItem.id}`,
            ...source.issue.evidence,
          }];
        }),
      });
      await finalizeSaleRegistrationAttempt({
        insertReceipt: async () => { await tx.$executeRaw`
          INSERT INTO "SaleRegistrationSubmission" (id, "actorId", "requestKey", "payloadVersion", "payloadDigest", "originalSaleId", "saleId")
          VALUES (${randomUUID()}, ${session.user.id}, ${registrationRequestKey}::uuid, ${saleRegistrationPayloadVersion},
            ${registrationDigest}, ${createdSale.id}, ${createdSale.id})
        `; },
        retireDraft: async () => { if (draft) await retireUserDraft(tx, draft, submissionDigest); },
      });
        }, {
          isolationLevel: "Serializable",
          maxWait: 5000,
          timeout: 15000,
        }), error => hasPrismaCode(error, "P2034") || isRawSaleSerializationConflict(error) ||
          isSaleRegistrationReceiptConflict(error) || isConcurrentSaleBillConflict(error));
    if (deletedRegistrationReplay) return { error: "registration-deleted" };
  } catch (error: unknown) {
    if (deletedRegistrationReplay) return { error: "registration-deleted" };
    if (error instanceof DraftPostingError) return { error: "draft-conflict" };
    if (error instanceof DriverRateChanged) return { driverRateChange: error.change };
    if (error instanceof Error) {
      if (error.message === "CUSTOMER_UNAVAILABLE") {
        return { error: "verification" };
      }
      if (error.message === "ADMIN_APPROVAL_EXPIRED") {
        return { error: "verification" };
      }
      if (error.message === "DUPLICATE_BILL") {
        return { error: "duplicate" };
      }
      if (error.message === "CUSTOMER_CONFLICT") {
        return { error: "customer-conflict" };
      }
      if (error.message === "PRODUCT_UNAVAILABLE") {
        return { error: "product" };
      }
      if (error.message === "PRODUCT_BRAND_REQUIRED") {
        return { error: "product-brand-required" };
      }
      if (error.message === "PRODUCT_BRAND_UNAVAILABLE") {
        return { error: "product-brand" };
      }
      if (error.message === "INSUFFICIENT_STOCK") {
        return { error: "stock" };
      }
      if (error.message === "EMPLOYEE_UNAVAILABLE") {
        return { error: "employee" };
      }
      if (error.message === "SALE_VEHICLE_WRITES_DISABLED") return { error: "vehicle-association-disabled" };
      if (error.message === "VEHICLE_REQUIRES_DRIVER") return { error: "vehicle-driver-required" };
      if (error.message === "VEHICLE_UNAVAILABLE") return { error: "vehicle-unavailable" };
      if (error.message === "REGISTRATION_IDEMPOTENCY_CONFLICT") return { error: "registration-conflict" };
      if (getUniqueCustomerField(error)) {
        return { error: "customer-conflict" };
      }
      if ("code" in error && error.code === "P2002" && !isSaleRegistrationReceiptConflict(error)) {
        return { error: "duplicate" };
      }
    }
    console.error("Sale registration failed.");
    return { error: "failed" };
  }
  revalidatePath("/customers");
  revalidatePath("/sales");
  revalidatePath("/sales/new");
  revalidatePath("/vehicles");
  redirect(`/sales/new?created=1&bill=${encodeURIComponent(billNumber)}&reset=${encodeURIComponent(randomUUID())}`);
}

export async function getSaleVehicleAssociationDetails(
  saleId: string,
): Promise<
  | { success: true; association: SaleVehicleAssociationDetails | null }
  | { success: false; error: string }
> {
  const session = await requireUser();
  if (typeof saleId !== "string" || !saleId) {
    return { success: false, error: "Sale details are unavailable." };
  }

  const saleContext = await prisma.$transaction(async (tx) => {
    const sale = await tx.sale.findUnique({ where: { id: saleId }, select: { status: true } });
    if (!sale) return null;
    return {
      status: sale.status,
      snapshot: await readSaleVehicleAssociation(tx, saleId),
    };
  });
  if (!saleContext) return { success: false, error: "Sale details were not found." };
  const snapshot = saleContext.snapshot;
  if (!snapshot) return { success: true, association: null };

  const includeCost = session.user.role === "ADMIN";
  const writeAvailable = saleVehicleWritesEnabled(process.env.SALE_VEHICLE_WRITES_ENABLED) &&
    includeCost && saleContext.status !== "CANCELLED";
  const [actors, vehicles, currentVehicle] = await Promise.all([
    snapshot.events.length
      ? prisma.user.findMany({
          where: { id: { in: [...new Set(snapshot.events.map((event) => event.actorId))] } },
          select: { id: true, username: true },
        })
      : Promise.resolve([]),
    writeAvailable
      ? prisma.vehicle.findMany({
          where: { isActive: true },
          orderBy: [{ name: "asc" }, { registrationNumber: "asc" }],
          select: { id: true, name: true, registrationNumber: true },
        })
      : Promise.resolve([]),
    snapshot.aggregate.active
      ? prisma.vehicle.findUnique({
          where: { id: snapshot.aggregate.vehicleId },
          select: { name: true, registrationNumber: true },
        })
      : Promise.resolve(null),
  ]);
  const actorNames = new Map(actors.map((actor) => [actor.id, actor.username]));
  return {
    success: true,
    association: {
      id: snapshot.aggregate.id,
      vehicleId: snapshot.aggregate.vehicleId,
      vehicleLabel: currentVehicle ? `${currentVehicle.name} · ${currentVehicle.registrationNumber}` : null,
      active: snapshot.aggregate.active,
      version: snapshot.aggregate.version,
      driverLinkageState: snapshot.latestEvent.newDriverLinkageState,
      writeAvailable,
      vehicles: vehicles.map((vehicle) => ({ id: vehicle.id, label: `${vehicle.name} · ${vehicle.registrationNumber}` })),
      events: snapshot.events.map((event) => ({
        id: event.id,
        sequence: event.sequence,
        eventType: event.eventType,
        vehicleLabel: event.newVehicleLabel ?? event.previousVehicleLabel,
        active: event.newActive,
        driverLinkageState: event.newDriverLinkageState,
        hasDriverVehicleAssignment: Boolean(event.driverSourceType && event.driverSourceId && event.vehicleDriverDayId),
        actor: actorNames.get(event.actorId) ?? "Former user",
        reason: event.reason,
        saleDate: event.saleDateAtEvent.toISOString(),
        createdAt: event.createdAt?.toISOString() ?? event.saleDateAtEvent.toISOString(),
      })),
    },
  };
}

export async function resolveSaleRegistrationRequest(requestKey: string): Promise<"NOT_FOUND" | "COMPLETED" | "DELETED"> {
  const session = await requireUser();
  if (!validateSaleRegistrationRequestKey(requestKey)) return "NOT_FOUND";
  const rows = await prisma.$queryRaw<{ saleId: string | null }[]>`
    SELECT "saleId" FROM "SaleRegistrationSubmission"
    WHERE "actorId"=${session.user.id} AND "requestKey"=${requestKey}::uuid
  `;
  return !rows[0] ? "NOT_FOUND" : rows[0].saleId ? "COMPLETED" : "DELETED";
}

export type CustomerRecordCheckInput = {
  billNumber: string;
  fullName: string;
  address: string;
  nic: string;
  mobile: string;
  additionalMobile: string;
  area: string;
  guarantorDetails: string;
};

export async function reviewDraftSaleIdentity(bill: string, customerId: string | null) {
  await requireUser();
  const [existingBill, customer] = await Promise.all([
    typeof bill === "string" && isValidSaleBillNumber(bill) ? prisma.sale.findUnique({
      where: { billNumber: bill.trim() }, select: { id: true },
    }) : null,
    typeof customerId === "string" && /^[A-Za-z0-9_-]{1,128}$/.test(customerId) ? prisma.customer.findUnique({
      where: { id: customerId }, select: { id: true },
    }) : null,
  ]);
  return { duplicateBill: !!existingBill, customerMissing: !!customerId && !customer };
}

export async function searchSaleCollectionAreas(rawQuery: string): Promise<Array<{ value: string; label: string }>> {
  await requireUser();
  if (typeof rawQuery !== "string" || rawQuery.length > 100) return [];
  const query = rawQuery.trim().replace(/\s+/g, " ");
  const areaWhere = query
    ? { contains: query, mode: "insensitive" as const }
    : { not: null };
  const exactAreaWhere = query ? { equals: query, mode: "insensitive" as const } : undefined;
  const [exactRegisteredAreas, registeredAreas, exactCustomerAreas, customerAreas, exactHistoricalAreas, historicalAreas] = await Promise.all([
    exactAreaWhere ? prisma.collectionArea.findMany({ where: { name: exactAreaWhere }, select: { name: true }, take: 25 }) : Promise.resolve([]),
    prisma.collectionArea.findMany({
      where: query ? { name: { contains: query, mode: "insensitive" } } : {},
      select: { name: true },
      orderBy: { name: "asc" },
      take: 100,
    }),
    exactAreaWhere ? prisma.customer.findMany({ where: { area: exactAreaWhere }, select: { area: true }, take: 25 }) : Promise.resolve([]),
    prisma.customer.findMany({
      where: { area: areaWhere },
      select: { area: true },
      orderBy: { area: "asc" },
      take: 100,
    }),
    exactAreaWhere ? prisma.saleCustomerSnapshot.findMany({ where: { area: exactAreaWhere }, select: { area: true }, take: 25 }) : Promise.resolve([]),
    prisma.saleCustomerSnapshot.findMany({
      where: { area: areaWhere },
      select: { area: true },
      orderBy: { area: "asc" },
      take: 100,
    }),
  ]);
  const exact = uniqueCollectionAreas([
    ...exactRegisteredAreas.map((row) => row.name),
    ...exactCustomerAreas.map((row) => row.area ?? ""),
    ...exactHistoricalAreas.map((row) => row.area ?? ""),
  ]);
  const areas = uniqueCollectionAreas([
    ...registeredAreas.map((row) => row.name),
    ...customerAreas.map((row) => row.area ?? ""),
    ...historicalAreas.map((row) => row.area ?? ""),
  ]);
  const exactKeys = new Set(exact.map(collectionAreaIdentity));
  return [...exact, ...areas.filter((area) => !exactKeys.has(collectionAreaIdentity(area)))].slice(0, 25)
    .map((area) => ({ value: area, label: area }));
}

export type CustomerRecordDetails = {
  fullName: string;
  nic: string;
  mobile: string;
  additionalMobile: string | null;
  address: string;
  area: string | null;
  guarantorDetails: string | null;
};

export type SaleCustomerSearchOption = {
  value: string;
  label: string;
  description: string;
  fullName: string;
  nic: string;
  mobile: string;
  billNumbers: string[];
  bills: Array<{ id: string; billNumber: string }>;
  billCount: number;
};

export async function searchSaleCustomers(rawQuery: string): Promise<SaleCustomerSearchOption[]> {
  await requireUser();
  if (typeof rawQuery !== "string" || rawQuery.length > 100) return [];
  const query = rawQuery.trim().replace(/\s+/g, " ");
  if (query.length < 2) return [];
  const digits = /^\d+$/.test(query) ? query : "";
  const [matches, exactBillMatches] = await Promise.all([
    prisma.customer.findMany({
      where: {
        OR: [
          { fullName: { contains: query, mode: "insensitive" } },
          { address: { contains: query, mode: "insensitive" } },
          ...(digits.length >= 2 ? [
            { nic: { contains: digits } },
            { mobile: { contains: digits } },
            { additionalMobile: { contains: digits } },
            { phones: { some: { normalizedPhone: { contains: digits } } } },
          ] : []),
          { sales: { some: { billNumber: { contains: query, mode: "insensitive" } } } },
        ],
      },
      select: {
        id: true, fullName: true, nic: true, mobile: true, additionalMobile: true, address: true,
        _count: { select: { sales: true } },
        sales: { orderBy: [{ saleDate: "desc" }, { createdAt: "desc" }], select: { id: true, billNumber: true }, take: 5 },
      },
      orderBy: [{ fullName: "asc" }, { createdAt: "desc" }],
      take: 60,
    }),
    query
      ? prisma.sale.findMany({
          where: { billNumber: { equals: query, mode: "insensitive" } },
          select: { id: true, customerId: true, billNumber: true },
        })
      : Promise.resolve([]),
  ]);
  const exactBillCustomerIds = new Set(exactBillMatches.map((sale) => sale.customerId));
  const ranked = matches.map((customer) => {
    const exactIdentifier = Boolean(digits) &&
      (customer.nic === digits || customer.mobile === digits || customer.additionalMobile === digits);
    const exactBillMatch = exactBillCustomerIds.has(customer.id);
    const name = customer.fullName.toLocaleLowerCase();
    const exactName = name === query.toLocaleLowerCase();
    const startsName = name.startsWith(query.toLocaleLowerCase());
    return { customer, score: exactIdentifier ? 0 : exactBillMatch ? 1 : exactName ? 2 : startsName ? 3 : 4 };
  }).sort((a, b) => a.score - b.score || a.customer.fullName.localeCompare(b.customer.fullName));
  return ranked.slice(0, 20).map(({ customer }) => {
    const bills = [...new Map([
      ...customer.sales,
      ...exactBillMatches.filter((sale) => sale.customerId === customer.id),
    ].map((sale) => [sale.id, { id: sale.id, billNumber: sale.billNumber }])).values()].slice(0, 5);
    const billNumbers = bills.map((sale) => sale.billNumber);
    return {
      value: customer.id,
      label: customer.fullName,
      description: `NIC: ${customer.nic} · Mobile: ${customer.mobile} · Bills: ${billNumbers.join(", ") || "No previous bills"}${customer._count.sales > billNumbers.length ? ` (+${customer._count.sales - billNumbers.length} more)` : ""}`,
      fullName: customer.fullName,
      nic: customer.nic,
      mobile: customer.mobile,
      billNumbers,
      bills,
      billCount: customer._count.sales,
    };
  });
}

export async function getSaleCustomerForSelection(customerId: string): Promise<CustomerRecordDetails | null> {
  await requireUser();
  if (typeof customerId !== "string" || !/^[A-Za-z0-9_-]{1,128}$/.test(customerId)) return null;
  const customer = await prisma.customer.findUnique({
    where: { id: customerId },
    select: { fullName: true, nic: true, mobile: true, additionalMobile: true, address: true, area: true, guarantorDetails: true },
  });
  return customer;
}

export type CustomerRecordMatch = {
  customerId: string;
  currentDetails: CustomerRecordDetails;
  matchedBy: string[];
  totalSales: number;
  hasMoreSales: boolean;
  sales: {
    id: string;
    billNumber: string;
    saleDate: string;
    totalAmount: string;
    status: string;
    details: CustomerRecordDetails;
    detailsSource: "snapshot" | "legacy";
  }[];
};
export type CustomerRecordCheckResult = {
  success: boolean;
  error?: string;
  actorRole: "ADMIN" | "STAFF";
  billNumberTaken: boolean;
  hasMoreMatches: boolean;
  hasIdentifierConflict: boolean;
  newCustomerAllowed: boolean;
  matches: CustomerRecordMatch[];
};
export async function checkSaleCustomerRecords(
  rawInput: CustomerRecordCheckInput,
): Promise<CustomerRecordCheckResult> {
  const session = await requireUser();
  const emptyResult: CustomerRecordCheckResult = {
    success: false,
    actorRole: session.user.role === "ADMIN" ? "ADMIN" : "STAFF",
    billNumberTaken: false,
    hasMoreMatches: false,
    hasIdentifierConflict: false,
    newCustomerAllowed: false,
    matches: [],
  };
  const billNumber = String(rawInput.billNumber ?? "").trim();
  const fullName = String(rawInput.fullName ?? "").trim();
  const address = String(rawInput.address ?? "").trim();
  const area = String(rawInput.area ?? "").trim();
  const guarantorDetails = String(rawInput.guarantorDetails ?? "").trim();
  const contactValidation = validateCustomerContact({
    nic: String(rawInput.nic ?? ""),
    mobile: String(rawInput.mobile ?? ""),
    additionalMobile: String(rawInput.additionalMobile ?? ""),
  });
  const { nic, mobile, additionalMobile } = contactValidation.normalized;
  if (
    !isValidSaleBillNumber(billNumber) ||
    fullName.length < 2 ||
    fullName.length > 150 ||
    address.length < 3 ||
    address.length > 500 ||
    area.length > 150 ||
    guarantorDetails.length > 2000 ||
    Boolean(contactValidation.nicError) ||
    Boolean(contactValidation.mobileError) ||
    Boolean(contactValidation.additionalMobileError)
  ) {
    return {
      ...emptyResult,
      error: "Complete the customer details with valid information.",
    };
  }
  const phoneNumbers = Array.from(
    new Set([mobile, additionalMobile].filter(Boolean)),
  );
  const SCAN_LIMIT = 101;
  const CUSTOMER_LIMIT = 20;
  const SALES_LIMIT = 30;
  // Prioritize exact identifiers over name/address matches.
  const [
    billMatch,
    currentIdentifierMatches,
    historicalIdentifierMatches,
    currentTextMatches,
    historicalTextMatches,
  ] = await Promise.all([
    prisma.sale.findFirst({
      where: {
        billNumber: {
          equals: billNumber,
          mode: "insensitive",
        },
      },
      select: {
        customerId: true,
      },
    }),
    prisma.customer.findMany({
      where: {
        OR: [
          { nic },
          { mobile: { in: phoneNumbers } },
          { additionalMobile: { in: phoneNumbers } },
        ],
      },
      select: {
        id: true,
        fullName: true,
        nic: true,
        mobile: true,
        additionalMobile: true,
        address: true,
      },
      orderBy: { createdAt: "desc" },
      take: SCAN_LIMIT,
    }),
    prisma.saleCustomerSnapshot.findMany({
      where: {
        saleId: { not: null },
        OR: [
          { nic },
          { mobile: { in: phoneNumbers } },
          { additionalMobile: { in: phoneNumbers } },
        ],
      },
      select: {
        fullName: true,
        nic: true,
        mobile: true,
        additionalMobile: true,
        address: true,
        sale: {
          select: {
            customerId: true,
          },
        },
      },
      orderBy: { createdAt: "desc" },
      take: SCAN_LIMIT,
    }),
    prisma.customer.findMany({
      where: {
        OR: [
          {
            fullName: {
              contains: fullName,
              mode: "insensitive",
            },
          },
          {
            address: {
              contains: address,
              mode: "insensitive",
            },
          },
        ],
      },
      select: {
        id: true,
        fullName: true,
        nic: true,
        mobile: true,
        additionalMobile: true,
        address: true,
      },
      orderBy: { createdAt: "desc" },
      take: SCAN_LIMIT,
    }),
    prisma.saleCustomerSnapshot.findMany({
      where: {
        saleId: { not: null },
        OR: [
          {
            fullName: {
              contains: fullName,
              mode: "insensitive",
            },
          },
          {
            address: {
              contains: address,
              mode: "insensitive",
            },
          },
        ],
      },
      select: {
        fullName: true,
        nic: true,
        mobile: true,
        additionalMobile: true,
        address: true,
        sale: {
          select: {
            customerId: true,
          },
        },
      },
      orderBy: { createdAt: "desc" },
      take: SCAN_LIMIT,
    }),
  ]);
  // Collect customer identities, not duplicate sale rows.
  const candidateIds = Array.from(
    new Set([
      ...(billMatch ? [billMatch.customerId] : []),
      ...currentIdentifierMatches.map((item) => item.id),
      ...historicalIdentifierMatches.flatMap((item) => item.sale ? [item.sale.customerId] : []),
      ...currentTextMatches.map((item) => item.id),
      ...historicalTextMatches.flatMap((item) => item.sale ? [item.sale.customerId] : []),
    ]),
  );
  const hasMoreMatches =
    candidateIds.length > CUSTOMER_LIMIT ||
    currentIdentifierMatches.length === SCAN_LIMIT ||
    historicalIdentifierMatches.length === SCAN_LIMIT ||
    currentTextMatches.length === SCAN_LIMIT ||
    historicalTextMatches.length === SCAN_LIMIT;
  const selectedIds = candidateIds.slice(0, CUSTOMER_LIMIT);
  if (selectedIds.length === 0) {
    return {
      success: true,
      actorRole: emptyResult.actorRole,
      billNumberTaken: false,
      hasMoreMatches: false,
      hasIdentifierConflict: false,
      newCustomerAllowed: true,
      matches: [],
    };
  }
  // Record exactly why each customer appeared in the results.
  const reasons = new Map<string, Set<string>>();
  function addReason(customerId: string, reason: string) {
    const existing = reasons.get(customerId) ?? new Set<string>();
    existing.add(reason);
    reasons.set(customerId, existing);
  }
  type SearchableDetails = Pick<
    CustomerRecordDetails,
    "fullName" | "nic" | "mobile" | "additionalMobile" | "address"
  >;
  function collectReasons(
    customerId: string,
    details: SearchableDetails,
    historical: boolean,
  ) {
    const prefix = historical ? "Historical" : "Current";
    if (details.nic.toUpperCase() === nic) {
      addReason(customerId, `${prefix} NIC`);
    }
    if (phoneNumbers.includes(details.mobile)) {
      addReason(customerId, `${prefix} primary mobile`);
    }
    if (
      details.additionalMobile &&
      phoneNumbers.includes(details.additionalMobile)
    ) {
      addReason(customerId, `${prefix} additional mobile`);
    }
    if (details.fullName.toLowerCase().includes(fullName.toLowerCase())) {
      addReason(customerId, `${prefix} customer name`);
    }
    if (details.address.toLowerCase().includes(address.toLowerCase())) {
      addReason(customerId, `${prefix} address`);
    }
  }
  for (const record of [...currentIdentifierMatches, ...currentTextMatches]) {
    collectReasons(record.id, record, false);
  }
  for (const record of [
    ...historicalIdentifierMatches,
    ...historicalTextMatches,
  ]) {
    if (record.sale) collectReasons(record.sale.customerId, record, true);
  }
  if (billMatch) {
    addReason(billMatch.customerId, "Existing bill number");
  }
  const customers = await prisma.customer.findMany({
    where: {
      id: { in: selectedIds },
    },
    select: {
      id: true,
      fullName: true,
      nic: true,
      mobile: true,
      additionalMobile: true,
      address: true,
      area: true,
      guarantorDetails: true,
      _count: {
        select: {
          sales: true,
        },
      },
      sales: {
        orderBy: [{ saleDate: "desc" }, { createdAt: "desc" }],
        take: SALES_LIMIT,
        select: {
          id: true,
          billNumber: true,
          saleDate: true,
          totalAmount: true,
          status: true,
          customerSnapshot: {
            select: {
              fullName: true,
              nic: true,
              mobile: true,
              additionalMobile: true,
              address: true,
              area: true,
              guarantorDetails: true,
            },
          },
        },
      },
    },
  });
  function serializeDetails(
    details: CustomerRecordDetails,
  ): CustomerRecordDetails {
    return {
      fullName: details.fullName,
      nic: details.nic,
      mobile: details.mobile,
      additionalMobile: details.additionalMobile,
      address: details.address,
      area: details.area,
      guarantorDetails: details.guarantorDetails,
    };
  }
  const matches = rankCustomerMatches<CustomerRecordMatch>(customers
    .map((customer) => ({
      customerId: customer.id,
      currentDetails: serializeDetails(customer),
      matchedBy: Array.from(reasons.get(customer.id) ?? []),
      totalSales: customer._count.sales,
      hasMoreSales: customer._count.sales > SALES_LIMIT,
      sales: customer.sales.map((sale) => ({
        id: sale.id,
        billNumber: sale.billNumber,
        saleDate: sale.saleDate.toISOString().slice(0, 10),
        totalAmount: String(sale.totalAmount),
        status: sale.status,
        details: serializeDetails(sale.customerSnapshot ?? customer),
        detailsSource: sale.customerSnapshot
          ? ("snapshot" as const)
          : ("legacy" as const),
      })),
    }))
    .sort(
      (a, b) =>
        selectedIds.indexOf(a.customerId) - selectedIds.indexOf(b.customerId),
    ));
  const identifierAnalysis = analyzeIdentifierMatches(matches);
  return {
    success: true,
    actorRole: emptyResult.actorRole,
    billNumberTaken: Boolean(billMatch),
    hasMoreMatches,
    hasIdentifierConflict: identifierAnalysis.hasIdentifierConflict,
    newCustomerAllowed: !identifierAnalysis.hasIdentifierMatch,
    matches,
  };
}

// A confirmation is bound to the logged-in user, the five required fields,
// the optional additional phone, and the explicitly chosen customer identity.
// Configure AUTH_SECRET (or NEXTAUTH_SECRET) consistently on all app instances.
type VerifiedRecord = CustomerRecordCheckInput & {
  userId: string;
  selectedCustomerId: string;
  updateCustomerProfile: boolean;
  profileUpdateApprovedById: string;
};

type VerificationInput = Omit<VerifiedRecord, "profileUpdateApprovedById">;

function isRawSaleSerializationConflict(error: unknown) {
  // Raw row locks can report a PostgreSQL serialization failure through P2010.
  if (!(error instanceof Prisma.PrismaClientKnownRequestError) || error.code !== "P2010") return false;
  const adapter = error.meta?.driverAdapterError as { cause?: { originalCode?: string } } | undefined;
  return error.meta?.code === "40001" || adapter?.cause?.originalCode === "40001";
}

function isSaleRegistrationReceiptConflict(error: unknown) {
  if (!(error instanceof Prisma.PrismaClientKnownRequestError)) return false;
  return isSaleRegistrationReceiptConflictDetails({ code: error.code, target: error.meta?.target,
    constraint: error.meta?.constraint, meta: error.meta });
}

function isConcurrentSaleBillConflict(error: unknown) {
  if (!(error instanceof Prisma.PrismaClientKnownRequestError) || error.code !== "P2002") return false;
  const target = error.meta?.target;
  return (Array.isArray(target) && target.length === 1 && target[0] === "billNumber") ||
    (typeof target === "string" && target.includes("Sale_billNumber_key"));
}

function recordSecret(): string {
  const secret = process.env.AUTH_SECRET ?? process.env.NEXTAUTH_SECRET;
  if (!secret || secret.length < 32) {
    throw new Error("A secure AUTH_SECRET (32+ characters) is required.");
  }
  return secret;
}

function normalizeVerifiedRecord(input: VerifiedRecord): VerifiedRecord {
  return {
    userId: input.userId,
    selectedCustomerId: input.selectedCustomerId,
    billNumber: input.billNumber.trim(),
    fullName: input.fullName.trim(),
    address: input.address.trim(),
    nic: normalizeNic(input.nic),
    mobile: input.mobile.trim(),
    additionalMobile: input.additionalMobile.trim(),
    area: input.area.trim(),
    guarantorDetails: input.guarantorDetails.trim(),
    updateCustomerProfile: Boolean(input.updateCustomerProfile),
    profileUpdateApprovedById: input.profileUpdateApprovedById,
  };
}

function signRecord(payload: string): string {
  return createHmac("sha256", recordSecret()).update(payload).digest("hex");
}

function verifyRecordToken(
  token: string,
  input: VerificationInput,
): VerifiedRecord | null {
  try {
    const parts = token.split(".");
    if (parts.length !== 2 || !/^[a-f0-9]{64}$/.test(parts[1])) return null;
    const expected = Buffer.from(signRecord(parts[0]), "hex");
    const actual = Buffer.from(parts[1], "hex");
    if (!timingSafeEqual(expected, actual)) return null;
    const payload = JSON.parse(
      Buffer.from(parts[0], "base64url").toString("utf8"),
    );
    if (
      payload.expiresAt < Date.now() ||
      payload.expiresAt > Date.now() + 10 * 60_000
    )
      return null;
    const record = normalizeVerifiedRecord(payload.record as VerifiedRecord);
    const expectedInput = normalizeVerifiedRecord({
      ...input,
      // Collection Area is sale-specific once record checking completes. Keep
      // the signed value for any authorized profile update, but allow the sale
      // snapshot to use the separately submitted area.
      area: record.area,
      // Guarantor details are sale-specific after Check Record. Keep any
      // authorized profile update bound to the value that was signed.
      guarantorDetails: record.guarantorDetails,
      profileUpdateApprovedById: record.profileUpdateApprovedById,
    });
    return JSON.stringify(record) === JSON.stringify(expectedInput)
      ? record
      : null;
  } catch {
    return null;
  }
}

function signedRecordApprovalActorId(token: string) {
  try {
    const parts = token.split(".");
    if (parts.length !== 2 || !/^[a-f0-9]{64}$/.test(parts[1])) return null;
    const expected = Buffer.from(signRecord(parts[0]), "hex");
    const actual = Buffer.from(parts[1], "hex");
    if (!timingSafeEqual(expected, actual)) return null;
    const payload = JSON.parse(Buffer.from(parts[0], "base64url").toString("utf8"));
    const record = normalizeVerifiedRecord(payload.record as VerifiedRecord);
    return record.profileUpdateApprovedById;
  } catch {
    return null;
  }
}

export type ConfirmRecordChoiceInput = {
  entered: CustomerRecordCheckInput;
  selectedCustomerId: string | null;
  details: CustomerRecordDetails | null;
  updateCustomerProfile: boolean;
  adminPassword?: string;
};

export async function confirmSaleCustomerRecord(
  input: ConfirmRecordChoiceInput,
): Promise<{ success: boolean; token?: string; error?: string }> {
  const session = await requireUser();
  const lookup = await checkSaleCustomerRecords(input.entered);
  if (
    !lookup.success ||
    lookup.billNumberTaken ||
    lookup.hasMoreMatches ||
    lookup.hasIdentifierConflict
  ) {
    return {
      success: false,
      error:
        lookup.error ??
        (lookup.hasIdentifierConflict
          ? "The entered identifiers belong to different customers. Correct the customer details before continuing."
          : "Record check must be completed again."),
    };
  }
  const selectedCustomerId = input.selectedCustomerId ?? "";
  const selected = lookup.matches.find(
    (match) => match.customerId === selectedCustomerId,
  );
  if (selectedCustomerId && !selected) {
    return {
      success: false,
      error: "Selected customer is not in the verified results.",
    };
  }
  if (!selectedCustomerId && !lookup.newCustomerAllowed) {
    return {
      success: false,
      error:
        "An entered NIC or mobile number belongs to an existing customer. Select that customer or correct the details.",
    };
  }
  if (input.details && !selected) {
    return {
      success: false,
      error: "Choose an existing customer before copying details.",
    };
  }
  if (
    input.details &&
    selected &&
    JSON.stringify(selected.currentDetails) !== JSON.stringify(input.details)
  ) {
      return {
        success: false,
        error: "The selected customer details changed. Check the record again.",
      };
  }
  if (input.updateCustomerProfile && (!selected || input.details)) {
    return {
      success: false,
      error: "Profile updates require entered details and an existing customer.",
    };
  }

  let profileUpdateApprovedById = "";
  if (input.updateCustomerProfile) {
    const authorization = await authorizeCustomerMutation(
      session.user.id,
      input.adminPassword,
    );
    if (!authorization) {
      return { success: false, error: "Administrator authorization failed." };
    }
    profileUpdateApprovedById = authorization.approvedById;
  }
  const effective = input.details ?? input.entered;
  const record = normalizeVerifiedRecord({
    userId: session.user.id,
    selectedCustomerId,
    billNumber: input.entered.billNumber,
    fullName: effective.fullName,
    address: effective.address,
    nic: effective.nic,
    mobile: effective.mobile,
    additionalMobile: effective.additionalMobile ?? "",
    area: effective.area ?? "",
    guarantorDetails: effective.guarantorDetails ?? "",
    updateCustomerProfile: Boolean(input.updateCustomerProfile),
    profileUpdateApprovedById,
  });
  // Validate the effective details too, not only the originally entered values.
  const contactValidation = validateCustomerContact({
    nic: record.nic,
    mobile: record.mobile,
    additionalMobile: record.additionalMobile,
  });
  if (
    !isValidSaleBillNumber(record.billNumber) ||
    record.fullName.length < 2 ||
    record.fullName.length > 150 ||
    record.address.length < 3 ||
    record.address.length > 500 ||
    record.area.length > 150 ||
    record.guarantorDetails.length > 2000 ||
    Boolean(contactValidation.nicError) ||
    Boolean(contactValidation.mobileError) ||
    Boolean(contactValidation.additionalMobileError)
  )
    return {
      success: false,
      error: "Selected customer details do not pass validation.",
    };

  const payload = Buffer.from(
    JSON.stringify({
      record,
      expiresAt: Date.now() + 10 * 60_000,
    }),
  ).toString("base64url");
  return { success: true, token: `${payload}.${signRecord(payload)}` };
}

export type RecentSaleDetails = {
  id: string;
  billNumber: string;
  saleDate: string;
  totalAmount: string;
  advancePayment: string;
  status: string;
  suspended?: boolean;
  notes: string | null;
  customer: CustomerRecordDetails;
  salesEmployee: { fullName: string; mobile: string | null } | null;
  items: Array<{
    id: string;
    productName: string;
    brandName: string | null;
    quantity: number;
    unitPrice: string;
    lineTotal: string;
    recordedCost?: string | null;
    originalGrossProfit?: string | null;
  }>;
  installments: Array<{
    installmentNumber: number;
    dueDate: string;
    scheduledAmount: string;
  }>;
  payments: Array<{
    id: string;
    amount: string;
    paymentDate: string;
    notes: string | null;
    collectedBy: string;
    allocations: Array<{
      installmentNumber: number;
      amount: string;
    }>;
  }>;
  cancellation: {
    id: string;
    status: string;
    reason: string;
    createdAt: string;
  } | null;
  corrections: Array<{
    id: string;
    sequence: number;
    createdAt: string;
    reason: string | null;
    administrator: string;
    beforeData: unknown;
    afterData: unknown;
    inventoryMovementIds: string[];
    commissionAdjustmentIds: string[];
    commissionCreditIds: string[];
    commissionSourceIds: string[];
    scheduleRevisionId: string | null;
    scheduleBefore: unknown;
    scheduleAfter: unknown;
  }>;
};

export type SaleVehicleAssociationDetails = {
  id: string;
  vehicleId: string;
  vehicleLabel: string | null;
  active: boolean;
  version: number;
  driverLinkageState: string;
  writeAvailable: boolean;
  vehicles: Array<{ id: string; label: string }>;
  events: Array<{
    id: string;
    sequence: number;
    eventType: string;
    vehicleLabel: string | null;
    active: boolean;
    driverLinkageState: string;
    hasDriverVehicleAssignment: boolean;
    actor: string;
    reason: string | null;
    saleDate: string;
    createdAt: string;
  }>;
};

export async function getRecentSaleDetails(
  saleId: string,
  expectedCustomerId?: string,
): Promise<
  | { success: true; sale: RecentSaleDetails }
  | { success: false; error: string }
> {
  const session = await requireUser();
  const includeCost = session.user.role === "ADMIN";

  if (!saleId || (expectedCustomerId !== undefined && !expectedCustomerId)) return { success: false, error: "Sale details are unavailable." };

  const sale = await prisma.sale.findUnique({
    where: { id: saleId, ...(expectedCustomerId ? { customerId: expectedCustomerId } : {}) },
    select: {
      id: true,
      billNumber: true,
      saleDate: true,
      totalAmount: true,
      advancePayment: true,
      status: true,
      collectionSuspendedAt: true,
      notes: true,
      customer: {
        select: {
          fullName: true,
          nic: true,
          mobile: true,
          additionalMobile: true,
          address: true,
          area: true,
          guarantorDetails: true,
        },
      },
      customerSnapshot: {
        select: {
          fullName: true,
          nic: true,
          mobile: true,
          additionalMobile: true,
          address: true,
          area: true,
          guarantorDetails: true,
        },
      },
      salesEmployee: { select: { fullName: true, mobile: true } },
      items: {
        where: { effective: true },
        orderBy: { createdAt: "asc" },
        select: {
          id: true,
          productName: true,
          quantity: true,
          unitPrice: true,
          lineTotal: true,
          productBrand: {
            select: { brand: { select: { name: true } } },
          },
        },
      },
      installments: {
        where: { scheduleCurrent: true },
        orderBy: { installmentNumber: "asc" },
        select: {
          installmentNumber: true,
          dueDate: true,
          scheduledAmount: true,
        },
      },
      payments: {
        where: { status: "POSTED" },
        orderBy: [{ paymentDate: "asc" }, { createdAt: "asc" }],
        select: {
          id: true,
          amount: true,
          paymentDate: true,
          notes: true,
          collectedBy: { select: { fullName: true } },
          allocations: {
            orderBy: { installment: { installmentNumber: "asc" } },
            select: {
              amount: true,
              installment: { select: { installmentNumber: true } },
            },
          },
        },
      },
      cancellations: {
        where: { status: { in: ["REQUESTED", "APPROVED", "SETTLEMENT_PENDING"] } },
        orderBy: [{ createdAt: "desc" }, { id: "desc" }],
        take: 1,
        select: { id: true, status: true, reason: true, createdAt: true },
      },
    },
  });

  if (!sale) return { success: false, error: "Sale details were not found." };

  const [correctionRows, issueCosts] = await Promise.all([
    includeCost ? prisma.saleCorrection.findMany({
      where: { saleId },
      orderBy: [{ sequence: "desc" }],
      select: {
        id: true, sequence: true, createdAt: true, reason: true,
        actor: { select: { username: true, employee: { select: { fullName: true } } } },
        beforeData: true, afterData: true,
        inventoryMovements: { orderBy: { createdAt: "asc" }, select: { id: true } },
        commissionAdjustments: { orderBy: { postedAt: "asc" }, select: { id: true } },
        scheduleRevision: { select: { id: true, beforeData: true, afterData: true } },
      },
    }) : Promise.resolve([]),
    includeCost ? prisma.inventoryMovement.findMany({
      where: { saleId, type: "SALE_ISSUE", costBasis: { not: null } },
      select: { saleItemId: true, movementCost: true },
    }) : Promise.resolve([]),
  ]);
  const correctionAudits = correctionRows.length ? await prisma.auditLog.findMany({
    where: { entityType: "SaleCorrection", entityId: { in: correctionRows.map((row) => row.id) }, action: "SALE_FINANCIAL_CORRECTED" },
    select: { entityId: true, afterData: true },
  }) : [];
  const creditsByCorrection = new Map(correctionAudits.map((row) => {
    const data = row.afterData && typeof row.afterData === "object" ? row.afterData as Record<string, unknown> : {};
    return [row.entityId, Array.isArray(data.commissionCreditIds) ? data.commissionCreditIds.filter((id): id is string => typeof id === "string") : []];
  }));
  const commissionSourcesByCorrection = new Map(correctionAudits.map((row) => {
    const data = row.afterData && typeof row.afterData === "object" ? row.afterData as Record<string, unknown> : {};
    return [row.entityId, Array.isArray(data.addedCommissionSourceIds) ? data.addedCommissionSourceIds.filter((id): id is string => typeof id === "string") : []];
  }));

  const costsByItem = new Map(issueCosts.map(row => [row.saleItemId, row.movementCost]));
  const customer = sale.customerSnapshot ?? sale.customer;

  return {
    success: true,
    sale: {
      id: sale.id,
      billNumber: sale.billNumber,
      saleDate: sale.saleDate.toISOString(),
      totalAmount: String(sale.totalAmount),
      advancePayment: String(sale.advancePayment),
      status: sale.status,
      suspended: sale.status === "ACTIVE" && sale.collectionSuspendedAt !== null,
      notes: sale.notes,
      customer,
      salesEmployee: sale.salesEmployee,
      items: sale.items.map((item) => ({
        id: item.id,
        productName: item.productName,
        brandName: item.productBrand?.brand.name ?? null,
        quantity: item.quantity,
        unitPrice: String(item.unitPrice),
        lineTotal: String(item.lineTotal),
        ...(includeCost && {
          recordedCost: costsByItem.get(item.id)?.toFixed(2) ?? null,
          originalGrossProfit: costsByItem.get(item.id) == null ? null : item.lineTotal.minus(costsByItem.get(item.id)!).toFixed(2),
        }),
      })),
      installments: sale.installments.map((installment) => ({
        installmentNumber: installment.installmentNumber,
        dueDate: installment.dueDate.toISOString(),
        scheduledAmount: String(installment.scheduledAmount),
      })),
      payments: sale.payments.map((payment) => ({
        id: payment.id,
        amount: String(payment.amount),
        paymentDate: payment.paymentDate.toISOString(),
        notes: payment.notes,
        collectedBy: payment.collectedBy.fullName,
        allocations: payment.allocations.map((allocation) => ({
          installmentNumber: allocation.installment.installmentNumber,
          amount: String(allocation.amount),
        })),
      })),
      cancellation: sale.cancellations[0]
        ? {
            ...sale.cancellations[0],
            createdAt: sale.cancellations[0].createdAt.toISOString(),
          }
        : null,
      corrections: correctionRows.map((correction) => ({
        id: correction.id,
        sequence: correction.sequence,
        createdAt: correction.createdAt.toISOString(),
        reason: correction.reason,
        administrator: correction.actor.employee?.fullName ?? correction.actor.username,
        beforeData: correction.beforeData,
        afterData: correction.afterData,
        inventoryMovementIds: correction.inventoryMovements.map((movement) => movement.id),
        commissionAdjustmentIds: correction.commissionAdjustments.map((adjustment) => adjustment.id),
        commissionCreditIds: creditsByCorrection.get(correction.id) ?? [],
        commissionSourceIds: commissionSourcesByCorrection.get(correction.id) ?? [],
        scheduleRevisionId: correction.scheduleRevision?.id ?? null,
        scheduleBefore: correction.scheduleRevision?.beforeData ?? null,
        scheduleAfter: correction.scheduleRevision?.afterData ?? null,
      })),
    },
  };
}

