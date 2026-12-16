ALTER TABLE public."User"
    ADD COLUMN "sessionVersion" INTEGER NOT NULL DEFAULT 0,
    ADD COLUMN "mustChangePassword" BOOLEAN NOT NULL DEFAULT false;
