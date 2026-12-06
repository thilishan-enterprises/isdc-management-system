import { Suspense } from "react";
import { connection } from "next/server";
import { requireAdmin } from "@/lib/auth-guards";
import { EmployeeProfile } from "../profile";
import { employeeReturn } from "../links";
import { EmployeeLoading } from "../loading-state";

type NewEmployeeProps = { searchParams: Promise<{ back?: string }> };

export default function NewEmployee(props: NewEmployeeProps) {
  return (
    <Suspense fallback={<EmployeeLoading label="Loading employee registration" compact />}>
      <NewEmployeeContent {...props} />
    </Suspense>
  );
}

async function NewEmployeeContent({ searchParams }: NewEmployeeProps) {
  await connection();
  await requireAdmin();
  return <EmployeeProfile back={employeeReturn((await searchParams).back)} />;
}
