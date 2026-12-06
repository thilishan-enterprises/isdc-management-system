# Deferred inventory initialization

## Product registration and imports

Use the Product Registration Excel template and retain all seven headers. Product Name and a positive Selling Price are the only required values. Brand and Category are optional. A supplied Buying Price must be positive and is recorded as the configured buying reference. Leave it blank when unavailable. Leave Opening Stock blank if uncounted, or enter 0 for confirmed empty stock. A blank Low Stock Threshold uses zero. Branded rows for the same product must have distinct brands and a consistent category.

Products with uninitialized stock can be sold through the existing verified customer and salesman workflow. Each sale item records whether it deducted stock. A deferred item has no inventory issue or allocated cost. Existing recorded stock continues to use stock sufficiency checks and atomic weighted-average accounting.

## Physical counts and returns

An ADMIN opens Product Details, chooses the stock item's action menu, and selects Initialize Stock. Enter the actual on-hand amount, the date and a reason. Unit cost and reference are optional. Stock with an unknown cost can use the existing later cost-initialization workflow. Lifecycle History shows the initialization audit, including confirmed zero counts. Positive counts also appear in Stock Movements as an opening balance from Not recorded. Earlier sales stay unchanged.

Returns can record physical receipt and inspection. Restockable goods from a deferred sale cannot go through inverse restoration because the sale never deducted stock. Review whether the goods were already included in a later physical count before entering any separate approved inventory adjustment. The automatic restoration and applicable completion guards remain in effect. A policy for resolving a restockable no-deduction outcome in Cancellation without a sale-issue record is still required.

## Owner rollout

Use a verified recovery point and confirm the deployment target independently. Apply the additive migration before serving this version of the application.

```powershell
npm.cmd exec prisma -- migrate status --config prisma7.config.ts
npm.cmd exec prisma -- migrate deploy --config prisma7.config.ts
npm.cmd exec prisma -- generate --config prisma7.config.ts
npm.cmd exec prisma -- migrate status --config prisma7.config.ts
```

Restart or rebuild the application through the usual approved process. Download a fresh Product Registration template from Products Import and preview the real workbook before confirming. The one-time operational cleanup was completed separately and is not part of this rollout.
