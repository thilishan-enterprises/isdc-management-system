import { Suspense } from "react";
import { connection } from "next/server";
import { redirect } from "next/navigation";
import Image from "next/image";
import { ThemeToggle } from "@/components/theme/theme-toggle";
import { getEligibleSession } from "@/lib/auth-guards";
import { loginNotice } from "@/lib/login-policy";
import { LoginForm } from "./login-form";

type Props = { searchParams: Promise<Record<string, string | string[] | undefined>> };

async function LoginContent({ searchParams }: Props) {
  await connection();
  const session = await getEligibleSession();
  if (session) redirect(session.user.mustChangePassword ? "/change-password" : "/dashboard");

  const query = await searchParams;
  const error = query.error === "CredentialsSignin" ? query.error
    : query.error === "SignInUnavailable" || query.error === "Configuration" ? "SignInUnavailable" : undefined;
  return <LoginForm initialError={error} notice={loginNotice(query.notice)} />;
}

export default function LoginPage(props: Props) {
  return (
    <main className="grid min-h-svh place-items-center bg-muted/40 px-4 py-8 sm:py-12">
      <section aria-labelledby="login-heading" className="w-full max-w-md rounded-2xl border bg-card p-5 text-card-foreground shadow-sm sm:p-7">
        <header className="mb-5">
          <div className="mb-5 flex items-center gap-3">
            <Image src="/images/logo.jpeg" alt="" width={44} height={44} className="size-11 rounded-lg object-cover" />
            <p className="flex-1 text-sm font-semibold">ISDC Manager</p>
            <ThemeToggle />
          </div>
          <h1 id="login-heading" className="text-xl font-semibold">Sign in to your account</h1>
        </header>
        <Suspense fallback={<p role="status" className="text-sm text-muted-foreground">Checking your session…</p>}>
          <LoginContent {...props} />
        </Suspense>
      </section>
    </main>
  );
}
