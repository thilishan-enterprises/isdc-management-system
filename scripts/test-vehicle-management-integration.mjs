import { spawnSync } from "node:child_process";
import process from "node:process";

const browser = process.argv.includes("--browser");
const args = ["scripts/test-returns-browser.mjs", "--vehicle-review", ...(browser ? [] : ["--application-only"])];
const result = spawnSync(process.execPath, args, { stdio: "inherit", windowsHide: true });
if (result.error) throw result.error;
process.exitCode = result.status ?? 1;
