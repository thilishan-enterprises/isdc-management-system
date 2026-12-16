CREATE TABLE public."UserDraft" (
    "id" UUID NOT NULL,
    "userId" TEXT NOT NULL REFERENCES public."User"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
    "workflow" TEXT NOT NULL CHECK ("workflow" IN ('SALE', 'CUSTOMER', 'COLLECTION', 'BATCH')),
    "schemaVersion" INTEGER NOT NULL DEFAULT 1 CHECK ("schemaVersion" > 0),
    "version" INTEGER NOT NULL DEFAULT 1 CHECK ("version" > 0),
    "payload" JSONB,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "savedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "expiresAt" TIMESTAMP(3) NOT NULL,
    "closedAt" TIMESTAMP(3),
    "receipt" TEXT,
    PRIMARY KEY ("userId", "id"),
    CHECK ("createdAt" <= "savedAt" AND "savedAt" < "expiresAt"),
    CHECK (("closedAt" IS NULL AND "payload" IS NOT NULL AND "receipt" IS NULL)
        OR ("closedAt" IS NOT NULL AND "payload" IS NULL))
);
CREATE INDEX "UserDraft_userId_closedAt_savedAt_idx" ON public."UserDraft"("userId", "closedAt", "savedAt");
CREATE INDEX "UserDraft_closedAt_expiresAt_idx" ON public."UserDraft"("closedAt", "expiresAt");
