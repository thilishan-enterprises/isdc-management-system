BEGIN;
CREATE SEQUENCE "product_registration_order_seq" AS BIGINT;
ALTER TABLE "Product" ADD COLUMN "registrationOrder" BIGINT;
ALTER TABLE "Product" ALTER COLUMN "registrationOrder" SET DEFAULT nextval('"product_registration_order_seq"'::regclass);
ALTER SEQUENCE "product_registration_order_seq" OWNED BY "Product"."registrationOrder";
CREATE UNIQUE INDEX "Product_registrationOrder_key" ON "Product"("registrationOrder");
COMMIT;
