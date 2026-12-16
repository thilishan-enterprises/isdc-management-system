import { Suspense } from "react";
import { connection } from "next/server";
import { redirect } from "next/navigation";
import { getEligibleSession } from "@/lib/auth-guards";
import { listUserDrafts } from "@/lib/user-drafts";

export default function Home() {
  return <Suspense fallback={null}><HomeDestination /></Suspense>;
}

async function HomeDestination() {
  await connection();
  const session = await getEligibleSession();
  if (!session) return redirect("/login");
  if (session.user.mustChangePassword) return redirect("/change-password");
  const drafts = await listUserDrafts(session.user).catch(() => null);
  return redirect(drafts?.length === 0 ? "/dashboard" : "/dashboard?recoverDrafts=1");
}
