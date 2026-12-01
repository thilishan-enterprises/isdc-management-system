BEGIN;

-- Close the command write path before the new enum values become visible.
ALTER TABLE "SaleSettlementCommand"
  ADD CONSTRAINT "SettlementCommand_new_operations_dormant"
  CHECK (operation IN ('INITIALIZE', 'PROPOSE', 'APPROVE'));

ALTER TYPE "SaleRefundStatus" ADD VALUE 'WITHDRAWN';
ALTER TYPE "SaleRefundStatus" ADD VALUE 'SUPERSEDED';
ALTER TYPE "SaleSettlementCommandType" ADD VALUE 'AUTHORIZE_REFUND_RECIPIENT';
ALTER TYPE "SaleSettlementCommandType" ADD VALUE 'CREATE_REFUND_PLAN';
ALTER TYPE "SaleSettlementCommandType" ADD VALUE 'WITHDRAW_REFUND_PLAN';
ALTER TYPE "SaleSettlementCommandType" ADD VALUE 'REPLACE_REFUND_PLAN';
ALTER TYPE "SaleSettlementCommandType" ADD VALUE 'OPEN_AMENDMENT';
ALTER TYPE "SaleSettlementCommandType" ADD VALUE 'APPROVE_AMENDMENT';
ALTER TYPE "SaleSettlementCommandType" ADD VALUE 'DISCARD_AMENDMENT';
CREATE TYPE "SaleRefundRecipientBasis" AS ENUM ('SALE_CUSTOMER_SNAPSHOT', 'LINKED_CUSTOMER_CURRENT', 'AUTHORIZED_ALTERNATIVE');

COMMIT;
