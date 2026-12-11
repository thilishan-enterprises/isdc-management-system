const LOOPBACK = new Set(["127.0.0.1", "localhost", "::1", "[::1]"]);

export function validateDisposableDatabaseTarget(value, { expectedDatabase, expectedPort } = {}) {
  if (typeof value !== "string" || !value.trim()) throw new Error("Disposable database URL is required.");
  let url;
  try { url = new URL(value); } catch { throw new Error("Disposable database URL is invalid."); }
  if (!new Set(["postgres:", "postgresql:"]).has(url.protocol) || !LOOPBACK.has(url.hostname.toLowerCase())) {
    throw new Error("Database target must use a loopback PostgreSQL host.");
  }
  if (!url.username || !url.password || !url.pathname || url.pathname === "/" || url.search || url.hash) {
    throw new Error("Database target is ambiguous or incomplete.");
  }
  if (expectedDatabase && decodeURIComponent(url.pathname.slice(1)) !== expectedDatabase) throw new Error("Database target name is not the expected disposable database.");
  if (expectedPort !== undefined && url.port !== String(expectedPort)) throw new Error("Database target port is not the expected disposable port.");
  return Object.freeze({ hostname: url.hostname, port: url.port || "5432", database: decodeURIComponent(url.pathname.slice(1)) });
}

export function isolatedDatabaseEnvironment(target, base = process.env) {
  validateDisposableDatabaseTarget(target);
  const allowed = ["PATH", "Path", "SYSTEMROOT", "SystemRoot", "WINDIR", "windir", "TEMP", "TMP", "TMPDIR", "HOME", "USERPROFILE", "APPDATA", "LOCALAPPDATA", "ComSpec", "PATHEXT", "PROCESSOR_ARCHITECTURE", "OS", "CI", "NODE_ENV", "AUTH_SECRET", "AUTH_TRUST_HOST", "IMPORT_SIGNING_SECRET", "TEST_DATABASE_INSTANCE_NAME", "PHASE4B_TEST_PORT"];
  const env = Object.fromEntries(allowed.filter(key => base[key] !== undefined).map(key => [key, base[key]]));
  env.DATABASE_URL = target;
  env.TEST_DATABASE_URL = target;
  return env;
}

export function verifyEnvironmentDatabaseTarget(env) {
  if (env.TEST_DATABASE_URL !== env.DATABASE_URL) throw new Error("TEST_DATABASE_URL and DATABASE_URL must be the same verified disposable target.");
  return validateDisposableDatabaseTarget(env.DATABASE_URL);
}
