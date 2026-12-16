import { validateDisposableDatabaseTarget } from "./database-target-safety.mjs";

async function main() {
  validateDisposableDatabaseTarget(process.env.DATABASE_URL);
  const { ADMIN_USERNAME: username, ADMIN_PASSWORD: password, ADMIN_PASSWORD_CONFIRMATION: confirmation } = process.env;
  if (!username || !password || !confirmation) throw new Error("Set the local bootstrap username, password and confirmation.");

  const { prisma } = await import("../src/lib/prisma");
  const { bootstrapFirstAdministrator } = await import("../src/lib/account-management");
  try {
    await bootstrapFirstAdministrator({ username, password, confirmation });
    console.log("Local administrator created. Change the temporary password at first sign-in.");
  } finally {
    await prisma.$disconnect();
  }
}

main().catch(() => {
  console.error("Local administrator bootstrap was rejected or could not be confirmed.");
  process.exitCode = 1;
});
