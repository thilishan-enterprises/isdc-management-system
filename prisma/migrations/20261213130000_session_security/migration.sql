CREATE TABLE public."AuthSession" (
    "id" CHAR(64) PRIMARY KEY,
    "userId" TEXT NOT NULL REFERENCES public."User"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
    "accountVersion" INTEGER NOT NULL CHECK ("accountVersion" >= 0),
    "authenticatedAt" TIMESTAMP(3) NOT NULL,
    "lastActivityAt" TIMESTAMP(3) NOT NULL,
    "idleUntil" TIMESTAMP(3) NOT NULL,
    "midnightAt" TIMESTAMP(3) NOT NULL,
    "absoluteUntil" TIMESTAMP(3) NOT NULL,
    "endedAt" TIMESTAMP(3),
    CHECK ("authenticatedAt" <= "lastActivityAt" AND "lastActivityAt" < "idleUntil"
        AND "authenticatedAt" < "midnightAt" AND "authenticatedAt" < "absoluteUntil"
        AND ("endedAt" IS NULL OR "endedAt" >= "authenticatedAt"))
);
CREATE INDEX "AuthSession_userId_idx" ON public."AuthSession"("userId");
CREATE INDEX "AuthSession_endedAt_idx" ON public."AuthSession"("endedAt");
CREATE INDEX "AuthSession_idleUntil_idx" ON public."AuthSession"("idleUntil");

CREATE TABLE public."SignInThrottle" (
    "key" CHAR(64) PRIMARY KEY,
    "failures" INTEGER NOT NULL CHECK ("failures" >= 0),
    "escalation" INTEGER NOT NULL CHECK ("escalation" BETWEEN 0 AND 3),
    "windowUntil" TIMESTAMP(3) NOT NULL,
    "blockedUntil" TIMESTAMP(3),
    "lastThrottleEvent" TIMESTAMP(3),
    "purgeAfter" TIMESTAMP(3) NOT NULL,
    CHECK ("windowUntil" <= "purgeAfter" AND ("blockedUntil" IS NULL OR "blockedUntil" <= "purgeAfter"))
);
CREATE INDEX "SignInThrottle_purgeAfter_idx" ON public."SignInThrottle"("purgeAfter");

CREATE TABLE public."AuthSecurityEvent" (
    "id" TEXT PRIMARY KEY,
    "kind" VARCHAR(32) NOT NULL,
    "userId" TEXT,
    "recordedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "effectiveAt" TIMESTAMP(3)
);
CREATE INDEX "AuthSecurityEvent_recordedAt_idx" ON public."AuthSecurityEvent"("recordedAt");
