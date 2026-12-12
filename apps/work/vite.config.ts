import "vite-plus/test/config";
// oxlint-disable-next-line effecttsgo/node-builtin-import -- the build reads its commit before any Effect runtime exists.
import * as NodeChildProcess from "node:child_process";
import { defineConfig, mergeConfig } from "vite-plus";

import baseConfig from "../../vite.config.ts";

const git = (...args: ReadonlyArray<string>) =>
  NodeChildProcess.execFileSync("git", args, { cwd: import.meta.dirname, encoding: "utf8" }).trim();

// Workspace cache and project settings belong to the root config alone.
const { run: _rootRunConfig, test: _rootTestConfig, ...basePackageConfig } = baseConfig;

export default mergeConfig(
  basePackageConfig,
  defineConfig({
    pack: {
      entry: { "t3-work": "src/bin.ts" },
      outDir: "dist",
      minify: true,
      clean: true,
      // `install` copies one file, and one file is what every call of the command loads.
      outputOptions: { charset: "ascii", keepNames: true, codeSplitting: false },
      deps: { alwaysBundle: (id: string) => !id.startsWith("node:"), onlyBundle: false },
      define: {
        __T3_WORK_COMMIT__: JSON.stringify(
          `${git("rev-parse", "--short=12", "HEAD")}${git("status", "--porcelain", "--", "../..") === "" ? "" : "-changed"}`,
        ),
      },
    },
  }),
);
