// oxlint-disable effecttsgo/node-builtin-import, effecttsgo/extends-native-error -- host-side device automation: agent-device calls that throw plain errors.
/**
 * The simulator, driven only through agent-device: the command T3's `device_open` returns, so
 * the run shows in the Device panel and shares its session. Aborting `signal` stops the call
 * in flight, so a stopped run does not wait for the simulator.
 */
import * as NodeChildProcess from "node:child_process";
import * as NodePath from "node:path";

import type { RawSnapshotData } from "../mobile-audit/diff.ts";

export const APP_ID = "com.t3tools.t3code.dev";
const DEFAULT_AGENT_DEVICE = [
  process.execPath,
  NodePath.resolve(import.meta.dirname, "../node_modules/agent-device/bin/agent-device.mjs"),
];

export class DeviceError extends Error {}

export interface Device {
  readonly run: (
    args: ReadonlyArray<string>,
    options?: { readonly timeoutMs?: number },
  ) => Promise<string>;
  /** Like `run`, but a failure resolves false instead of throwing. */
  readonly attempt: (
    args: ReadonlyArray<string>,
    options?: { readonly timeoutMs?: number },
  ) => Promise<boolean>;
  readonly rawSnapshot: () => Promise<{ readonly json: string; readonly data: RawSnapshotData }>;
}

/**
 * `command` and `targetArgs` are `device_open`'s `agentDevice.command` and `targetArgs`; the
 * target arguments follow every command, as the mobile test skill passes them.
 */
export function makeDevice(input: {
  readonly command: string | undefined;
  readonly targetArgs: ReadonlyArray<string>;
  readonly signal: AbortSignal;
}): Device {
  const [program, ...prefix] = input.command ? [input.command] : DEFAULT_AGENT_DEVICE;
  const run = (args: ReadonlyArray<string>, options?: { readonly timeoutMs?: number }) =>
    new Promise<string>((resolve, reject) => {
      NodeChildProcess.execFile(
        program!,
        [...prefix, ...args, ...input.targetArgs],
        {
          encoding: "utf8",
          maxBuffer: 256 * 1024 * 1024,
          timeout: options?.timeoutMs ?? 120_000,
          signal: input.signal,
        },
        (error, stdout, stderr) => {
          if (!error) return resolve(stdout);
          const output = `${stderr}${stdout}`.trim().split("\n").slice(-4).join(" | ");
          reject(new DeviceError(`agent-device ${args.join(" ")} failed: ${output || error}`));
        },
      );
    });
  return {
    run,
    attempt: (args, options) =>
      run(args, options).then(
        () => true,
        () => false,
      ),
    rawSnapshot: async () => {
      const json = await run(["snapshot", "--raw", "--json"]);
      const parsed = JSON.parse(json) as { data?: RawSnapshotData };
      const data = parsed.data ?? (parsed as unknown as RawSnapshotData);
      if (!Array.isArray(data.nodes)) throw new DeviceError("The snapshot had no nodes.");
      return { json, data };
    },
  };
}
