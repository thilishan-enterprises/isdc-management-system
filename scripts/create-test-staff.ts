import "dotenv/config";
import bcrypt from "bcryptjs";
import { PrismaPg } from "@prisma/adapter-pg";
import { PrismaClient } from "../src/generated/prisma/client";

const TEST_USERNAME = "staff_test";
const REMOTE_CONFIRMATION = "staff_test@development";

async function main() {
  const password = process.env.STAFF_TEST_PASSWORD;
  const connectionString = process.env.DATABASE_URL;

  if (!password) {
    throw new Error("Set STAFF_TEST_PASSWORD before running this script.");
  }

  if (password.length < 12) {
    throw new Error("Use a test password of at least 12 characters.");
  }

  if (!connectionString) {
    throw new Error("DATABASE_URL is not configured.");
  }

  const databaseUrl = new URL(connectionString);
  const isLoopback = ["localhost", "127.0.0.1", "::1"].includes(
    databaseUrl.hostname.toLowerCase(),
  );

  if (
    !isLoopback &&
    process.env.CONFIRM_REMOTE_DEVELOPMENT_DATABASE !== REMOTE_CONFIRMATION
  ) {
    throw new Error(
      "Remote database provisioning is disabled. Confirm the development target explicitly before retrying.",
    );
  }

  const prisma = new PrismaClient({
    adapter: new PrismaPg({ connectionString }),
  });

  try {
    const existingUser = await prisma.user.findUnique({
      where: { username: TEST_USERNAME },
      select: { id: true },
    });

    if (existingUser) {
      throw new Error(
        `The username "${TEST_USERNAME}" already exists. No changes were made.`,
      );
    }

    const passwordHash = await bcrypt.hash(password, 12);

    await prisma.user.create({
      data: {
        username: TEST_USERNAME,
        passwordHash,
        role: "STAFF",
        isActive: true,
      },
    });

    console.log(`Test staff account "${TEST_USERNAME}" created successfully.`);
  } finally {
    await prisma.$disconnect();
  }
}

main().catch((error: unknown) => {
  const message = error instanceof Error ? error.message : "Unknown error";
  console.error("Test staff setup failed:", message);
  process.exitCode = 1;
});
