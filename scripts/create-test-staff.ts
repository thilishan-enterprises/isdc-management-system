import { validateDisposableDatabaseTarget } from "./database-target-safety.mjs";

async function main() {
  validateDisposableDatabaseTarget(process.env.DATABASE_URL);
  const {
    STAFF_TEST_PASSWORD: password,
    STAFF_TEST_PASSWORD_CONFIRMATION: confirmation,
    STAFF_TEST_EMPLOYEE_ID: employeeId,
    ADMIN_USERNAME: adminUsername,
    ADMIN_PASSWORD: adminPassword,
  } = process.env;
  if (!password || !confirmation || !employeeId || !adminUsername || !adminPassword) {
    throw new Error("Set all local test provisioning inputs.");
  }

  const { prisma } = await import("../src/lib/prisma");
  const { authenticateAccount } = await import("../src/lib/account-credentials");
  const { manageAccount } = await import("../src/lib/account-management");
  const { sessionDeadline } = await import("../src/lib/account-status");
  try {
    const actor = await authenticateAccount(adminUsername, adminPassword);
    if (!actor) throw new Error("Administrator authentication failed.");
    await manageAccount({ ...actor, authenticatedUntil: sessionDeadline() }, {
      kind: "create", username: "staff_test", role: "STAFF", employeeId, password, confirmation,
    });
    console.log("Local test staff account created. Change the temporary password at first sign-in.");
  } finally {
    await prisma.$disconnect();
  }
}

main().catch(() => {
  console.error("Local test staff provisioning was rejected or could not be confirmed.");
  process.exitCode = 1;
});
