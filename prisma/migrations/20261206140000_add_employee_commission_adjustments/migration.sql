BEGIN;

CREATE TABLE "EmployeeCommissionAdjustment" (
  id TEXT PRIMARY KEY,
  "employeeId" TEXT NOT NULL REFERENCES "Employee"(id) ON DELETE RESTRICT ON UPDATE CASCADE,
  "businessDate" DATE NOT NULL,
  "sourceType" TEXT NOT NULL CHECK ("sourceType" IN ('SALES','COLLECTIONS','DRIVER')),
  "sourceId" TEXT NOT NULL,
  revision INTEGER NOT NULL CHECK (revision > 0),
  "priorAmount" DECIMAL(24,2),
  amount DECIMAL(24,2) NOT NULL CHECK (amount >= 0 AND amount <> 'NaN'::numeric),
  difference DECIMAL(24,2) NOT NULL CHECK (difference = amount - COALESCE("priorAmount", 0)),
  "actorId" TEXT NOT NULL REFERENCES "User"(id) ON DELETE RESTRICT ON UPDATE CASCADE,
  reason TEXT NOT NULL CHECK (length(btrim(reason)) BETWEEN 1 AND 500),
  "requestKey" UUID NOT NULL,
  "postedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE UNIQUE INDEX "EmployeeCommissionAdjustment_requestKey_key" ON "EmployeeCommissionAdjustment" ("requestKey");
CREATE UNIQUE INDEX "EmployeeCommissionAdjustment_sourceType_sourceId_revision_key"
  ON "EmployeeCommissionAdjustment" ("sourceType","sourceId",revision);
CREATE INDEX "EmployeeCommissionAdjustment_employeeId_businessDate_idx" ON "EmployeeCommissionAdjustment" ("employeeId","businessDate");
CREATE TRIGGER "EmployeeCommissionAdjustment_immutable"
BEFORE UPDATE OR DELETE ON "EmployeeCommissionAdjustment"
FOR EACH ROW EXECUTE FUNCTION public.reject_employee_commission_source_mutation();

CREATE TABLE "EmployeeCommissionPayment" (
  id TEXT PRIMARY KEY,
  "employeeId" TEXT NOT NULL REFERENCES "Employee"(id) ON DELETE RESTRICT ON UPDATE CASCADE,
  kind TEXT NOT NULL CHECK (kind IN ('MANUAL','AUTOMATIC','CREDIT','REVERSE_ASSUMPTION')),
  "requestKey" UUID NOT NULL UNIQUE,
  "actualDay" DATE,
  "postedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  amount DECIMAL(24,2) NOT NULL CHECK (amount <> 'NaN'::numeric),
  "actorId" TEXT REFERENCES "User"(id) ON DELETE RESTRICT ON UPDATE CASCADE,
  reason TEXT,
  CHECK ((kind='MANUAL' AND "actualDay" IS NOT NULL AND "actorId" IS NOT NULL AND amount > 0)
    OR (kind='AUTOMATIC' AND "actualDay" IS NULL AND amount > 0)
    OR (kind='CREDIT' AND "actualDay" IS NULL AND amount = 0)
    OR (kind='REVERSE_ASSUMPTION' AND "actualDay" IS NULL AND "actorId" IS NOT NULL AND amount < 0))
);
CREATE INDEX "EmployeeCommissionPayment_employeeId_postedAt_idx" ON "EmployeeCommissionPayment" ("employeeId","postedAt");
CREATE TABLE "EmployeeCommissionPaymentAllocation" (
  "paymentId" TEXT NOT NULL REFERENCES "EmployeeCommissionPayment"(id) ON DELETE RESTRICT ON UPDATE CASCADE,
  "businessDate" DATE NOT NULL,
  amount DECIMAL(24,2) NOT NULL CHECK (amount <> 0 AND amount <> 'NaN'::numeric),
  PRIMARY KEY ("paymentId","businessDate")
);
CREATE TABLE "EmployeeCommissionDayPolicy" (
  "employeeId" TEXT NOT NULL REFERENCES "Employee"(id) ON DELETE RESTRICT ON UPDATE CASCADE,
  "businessDate" DATE NOT NULL,
  state TEXT NOT NULL CHECK (state IN ('ASSUMED','UNPAID','REVIEWED','REVERSED')),
  "automaticPaymentId" TEXT UNIQUE REFERENCES "EmployeeCommissionPayment"(id) ON DELETE RESTRICT ON UPDATE CASCADE,
  "updatedAt" TIMESTAMP(3) NOT NULL,
  PRIMARY KEY ("employeeId","businessDate"),
  CHECK ((state IN ('ASSUMED','REVERSED')) = ("automaticPaymentId" IS NOT NULL))
);
CREATE TRIGGER "EmployeeCommissionPayment_immutable"
BEFORE UPDATE OR DELETE ON "EmployeeCommissionPayment"
FOR EACH ROW EXECUTE FUNCTION public.reject_employee_commission_source_mutation();
CREATE TRIGGER "EmployeeCommissionPaymentAllocation_immutable"
BEFORE UPDATE OR DELETE ON "EmployeeCommissionPaymentAllocation"
FOR EACH ROW EXECUTE FUNCTION public.reject_employee_commission_source_mutation();

CREATE FUNCTION public.verify_employee_commission_payment() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog AS $$
DECLARE parent_id TEXT;
BEGIN
  IF TG_TABLE_NAME = 'EmployeeCommissionPayment' THEN parent_id := NEW.id;
  ELSE parent_id := NEW."paymentId";
  END IF;
  IF EXISTS (
    SELECT 1 FROM public."EmployeeCommissionPayment" p
    LEFT JOIN public."EmployeeCommissionPaymentAllocation" a ON a."paymentId"=p.id
    WHERE p.id=parent_id
    GROUP BY p.id
    HAVING count(a."paymentId") = 0 OR COALESCE(sum(a.amount), 0) <> p.amount
      OR (p.kind IN ('MANUAL','AUTOMATIC') AND min(a.amount) <= 0)
      OR (p.kind='REVERSE_ASSUMPTION' AND max(a.amount) >= 0)
      OR (p.kind='CREDIT' AND (count(a."paymentId") <> 2 OR min(a.amount) >= 0 OR max(a.amount) <= 0))
  ) THEN
    RAISE EXCEPTION 'Commission payment allocations do not reconcile' USING ERRCODE = '23514';
  END IF;
  RETURN NULL;
END;
$$;
CREATE CONSTRAINT TRIGGER "EmployeeCommissionPayment_reconciled"
AFTER INSERT ON "EmployeeCommissionPayment" DEFERRABLE INITIALLY DEFERRED
FOR EACH ROW EXECUTE FUNCTION public.verify_employee_commission_payment();
CREATE CONSTRAINT TRIGGER "EmployeeCommissionPaymentAllocation_reconciled"
AFTER INSERT ON "EmployeeCommissionPaymentAllocation" DEFERRABLE INITIALLY DEFERRED
FOR EACH ROW EXECUTE FUNCTION public.verify_employee_commission_payment();

COMMIT;
