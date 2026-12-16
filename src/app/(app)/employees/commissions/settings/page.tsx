import { Suspense } from "react";
import { connection } from "next/server";
import { redirect } from "next/navigation";
import { requireAdmin } from "@/lib/auth-guards";

async function CommissionSettingsRedirect() {
  await connection();
  await requireAdmin();
  return redirect("/settings?category=commission");
}

export default function LegacyCommissionSettingsPage() {
  return <Suspense fallback={null}><CommissionSettingsRedirect /></Suspense>;
}
