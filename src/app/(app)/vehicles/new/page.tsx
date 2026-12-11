import { Suspense } from "react";
import { connection } from "next/server";
import { requireUser } from "@/lib/auth-guards";
import { Skeleton } from "@/components/ui/skeleton";
import { VehicleRegistrationForm } from "../vehicle-form";

export default async function RegisterVehiclePage() {
  return <Suspense fallback={<RegistrationFallback />}><RegistrationContent /></Suspense>;
}

async function RegistrationContent() {
  await connection(); await requireUser();
  return <VehicleRegistrationForm />;
}

function RegistrationFallback() {
  return <div role="status" aria-label="Loading vehicle registration" aria-busy="true" className="mx-auto w-full max-w-5xl space-y-4 rounded-xl border bg-card p-4 shadow-sm sm:p-5"><Skeleton className="h-5 w-44" /><Skeleton className="h-9 w-full" /><Skeleton className="h-9 w-full" /><Skeleton className="h-32 w-full" /><Skeleton className="h-9 w-36 self-end" /></div>;
}
