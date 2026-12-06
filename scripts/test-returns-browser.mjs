import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { randomBytes } from "node:crypto";

const tag = randomBytes(6).toString("hex");
const name = `isdc-returns-e2e-${tag}`;
const password = randomBytes(24).toString("hex");
const docker = (...args) => execFileSync("docker", ["--context", "desktop-linux", ...args], {
  encoding: "utf8", timeout: 60_000, windowsHide: true,
});
let container;
try {
  container = docker("run", "--rm", "-d", "--name", name, "-p", "127.0.0.1::5432",
    "-e", "POSTGRES_USER=returns_e2e", "-e", `POSTGRES_PASSWORD=${password}`, "postgres:16").trim();
  assert.match(container, /^[a-f0-9]{64}$/);
  const [identity] = JSON.parse(docker("inspect", container));
  assert.equal(identity.Name, `/${name}`);
  assert.equal(identity.Config.Image, "postgres:16");
  const bindings = identity.NetworkSettings.Ports["5432/tcp"];
  assert.equal(bindings.length, 1);
  assert.equal(bindings[0].HostIp, "127.0.0.1");
  assert.match(bindings[0].HostPort, /^\d+$/);
  const url = `postgresql://returns_e2e:${password}@127.0.0.1:${bindings[0].HostPort}/template1`;
  const { Client } = await import("pg");
  const deadline = Date.now() + 30_000;
  let verified = false;
  while (!verified && Date.now() < deadline) {
    const client = new Client({ connectionString: url, connectionTimeoutMillis: 1500 });
    try {
      await client.connect();
      const { rows: [row] } = await client.query(
        "SELECT current_database() AS db, current_user AS actor, current_setting('server_version_num')::int AS version",
      );
      assert.equal(row.db, "template1");
      assert.equal(row.actor, "returns_e2e");
      assert.ok(row.version >= 160000 && row.version < 170000);
      verified = true;
    } catch (error) {
      if (error.code === "ERR_ASSERTION") throw error;
      await new Promise((resolve) => setTimeout(resolve, 250));
    } finally {
      await client.end();
    }
  }
  assert.ok(verified, "Disposable PostgreSQL 16 failed identity verification.");
  const env = {
    ...process.env,
    CI: "false",
    DATABASE_URL: url.replace("/template1", "/postgres"),
    TEST_DATABASE_URL: url,
    TEST_DATABASE_INSTANCE_NAME: `customers-phase4b-test-${tag}`,
    PHASE4B_TEST_PORT: process.env.RETURNS_E2E_PORT ?? "3428",
  };
  for (const flag of ["PHASE4B_FOCUSED", "PHASE4B_DIAGNOSTIC", "PHASE4B_FULL_DIAGNOSTIC"]) delete env[flag];
  if (process.argv.includes("--fresh-build")) {
    const buildEnv = {
      ...env,
      DATABASE_URL: url,
      AUTH_SECRET: randomBytes(32).toString("hex"),
      IMPORT_SIGNING_SECRET: randomBytes(32).toString("hex"),
      AUTH_TRUST_HOST: "true",
    };
    const prismaChecks = process.argv.includes("--existing-prisma-client") ? [] : [
      ["node_modules/prisma/build/index.js", "validate", "--config", "prisma7.config.ts"],
      ["node_modules/prisma/build/index.js", "generate", "--config", "prisma7.config.ts"],
    ];
    for (const args of [...prismaChecks, ["node_modules/next/dist/bin/next", "build"]]) {
      execFileSync(process.execPath, args, { env: buildEnv, stdio: "inherit", timeout: 180_000 });
    }
  }
  const result = spawnSync(process.execPath, [
    "scripts/test-customers-application-integration.mjs",
    ...(process.argv.includes("--application-only") ? [] : ["--browser"]),
    ...process.argv.slice(2),
  ], { stdio: "inherit", env, windowsHide: true });
  if (result.error) throw result.error;
  process.exitCode = result.status ?? 1;
} finally {
  if (container && /^[a-f0-9]{64}$/.test(container)) docker("stop", container);
}
