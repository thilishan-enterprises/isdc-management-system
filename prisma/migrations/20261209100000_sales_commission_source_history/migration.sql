-- Preserve the existing immutable commission source ledger while allowing each
-- immutable SaleItem to have multiple historical salesperson attributions.
DROP INDEX "EmployeeCommissionSource_saleItemId_key";
CREATE INDEX "EmployeeCommissionSource_saleItemId_idx" ON "EmployeeCommissionSource"("saleItemId");
