import test from "node:test";
import assert from "node:assert/strict";
import { saleDeletionReviewFailureMessage } from "./sale-deletion-review-error";

test("missing Prisma table or column errors identify migration-gated deletion review", () => {
  for (const code of ["P2021", "P2022"]) {
    assert.match(
      saleDeletionReviewFailureMessage({ code }),
      /required SaleIdentity and deletion migrations are not applied/i,
    );
  }
});

test("PostgreSQL missing-relation adapter errors identify migration-gated deletion review", () => {
  assert.match(
    saleDeletionReviewFailureMessage({ code: "P2010", meta: { code: "42P01" } }),
    /No sale data was changed\.$/,
  );
});

test("unrelated database failures retain the retry message", () => {
  assert.equal(
    saleDeletionReviewFailureMessage({ code: "P1001" }),
    "Unable to review sale deletion. Reload and try again.",
  );
});
