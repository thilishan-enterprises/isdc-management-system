import { createHash, timingSafeEqual } from "node:crypto";
import { settleCompletedCommissionDays } from "@/lib/employee-commission-settlement";

const hash = (value: string) => createHash("sha256").update(value).digest();

export async function POST(request: Request) {
  const secret = process.env.COMMISSION_SETTLEMENT_SECRET;
  if (!secret || secret.length < 32) return Response.json({ error: "Settlement scheduling is unavailable." }, { status: 503 });
  const authorization = request.headers.get("authorization") ?? "";
  if (!timingSafeEqual(hash(authorization), hash("Bearer " + secret))) {
    return Response.json({ error: "Authorization is required." }, { status: 401 });
  }
  try {
    return Response.json(await settleCompletedCommissionDays());
  } catch {
    console.error("Commission settlement catch-up could not finish.");
    return Response.json({ error: "Settlement could not complete. Retry the catch-up." }, { status: 500 });
  }
}
