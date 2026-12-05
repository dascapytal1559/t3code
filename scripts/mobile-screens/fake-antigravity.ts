// @effect-diagnostics nodeBuiltinImport:off globalConsole:off - a stand-in `agy` the seeded server runs as a child process.
/** A stand-in Antigravity CLI that answers only `agy usage --json`; it runs no model. */
import { antigravityUsageResponse } from "./fixture.ts";

if (process.argv.slice(2).join(" ") === "usage --json") {
  console.log(JSON.stringify(antigravityUsageResponse()));
} else {
  console.error("the screens fixture runs no model");
  process.exitCode = 1;
}
