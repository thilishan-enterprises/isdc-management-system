import { Suspense } from "react";
import { connection } from "next/server";
import { notFound } from "next/navigation";
import { requireAdmin } from "@/lib/auth-guards";
import { prisma } from "@/lib/prisma";
import { EmployeeProfile } from "../../profile";
import { employeeReturn } from "../../links";
import { EmployeeLoading } from "../../loading-state";

type EditEmployeeProps = { params: Promise<{ id: string }>; searchParams: Promise<{ back?: string }> };

export default function EditEmployee(props: EditEmployeeProps) {
  return (
    <Suspense fallback={<EmployeeLoading label="Loading employee profile" compact />}>
      <EditEmployeeContent {...props} />
    </Suspense>
  );
}

async function EditEmployeeContent({ params, searchParams }: EditEmployeeProps) {
  await connection();
  await requireAdmin();
  const employee = await prisma.employee.findUnique({ where: { id: (await params).id } });
  if (!employee) notFound();
  return <EmployeeProfile employee={employee} back={employeeReturn((await searchParams).back)} />;
}
