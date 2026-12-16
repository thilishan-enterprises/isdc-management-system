import { Suspense } from "react";
import { redirect } from "next/navigation";
import { connection } from "next/server";
import { getEligibleSession } from "@/lib/auth-guards";
import { exitPasswordChange } from "./actions";
import { PasswordForm } from "./password-form";
import { SessionMonitor } from "@/components/common/session-monitor";

export default function ChangePasswordPage() {
  return (
    <Suspense fallback={<p className="p-4" role="status">Loading password form…</p>}>
      <AuthenticatedPasswordPage />
    </Suspense>
  );
}

async function AuthenticatedPasswordPage() {
  await connection();
  const session = await getEligibleSession();
  if (!session) redirect("/login");

  return (
    <main className="flex min-h-screen items-center justify-center bg-slate-950 p-4 text-white">
      {session.user.timing && <SessionMonitor initial={session.user.timing} />}
      <section className="w-full max-w-md space-y-4 rounded-2xl border border-white/10 bg-slate-900 p-6">
        <h1 className="text-2xl font-semibold">Change password</h1>
        {session.user.mustChangePassword && <p>Choose a new password to continue to the application.</p>}
        <PasswordForm />
        <form action={exitPasswordChange}>
          <button type="submit" className="text-sm underline">Sign out</button>
        </form>
      </section>
    </main>
  );
}
