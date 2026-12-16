import { Suspense } from "react";
import { connection } from "next/server";
import { accountReasons } from "@/lib/account-management";
import { UserDirectory } from "./user-directory";
import { auditActions, readUserDirectory } from "./data";

type Props = { searchParams: Promise<Record<string, string | string[] | undefined>> };

async function Directory({ searchParams }: Props) {
  await connection();
  const data = await readUserDirectory(await searchParams);
  return <UserDirectory data={data} reasons={accountReasons} auditActions={auditActions} />;
}

export default function UsersPage(props: Props) {
  return (
    <Suspense fallback={<p role="status" className="p-4 text-sm text-muted-foreground">Loading users…</p>}>
      <Directory {...props} />
    </Suspense>
  );
}
