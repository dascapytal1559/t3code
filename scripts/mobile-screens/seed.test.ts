// oxlint-disable effecttsgo/node-builtin-import -- builds scratch folders on disk.
import * as NodeFS from "node:fs";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";
import { afterEach, describe, expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";

import { resetScreensHome } from "./seed.ts";

const roots: string[] = [];
afterEach(() => {
  for (const root of roots.splice(0)) NodeFS.rmSync(root, { recursive: true, force: true });
});

function scratch() {
  const root = NodeFS.mkdtempSync(NodePath.join(NodeOS.tmpdir(), "screens-home-"));
  roots.push(root);
  return root;
}

describe("resetScreensHome", () => {
  it.effect("refuses a folder it did not make and leaves its files alone", () =>
    Effect.gen(function* () {
      const home = scratch();
      NodeFS.mkdirSync(NodePath.join(home, "userdata"));
      NodeFS.writeFileSync(NodePath.join(home, "userdata", "statev2.sqlite"), "real data");

      const error = yield* Effect.flip(resetScreensHome(home));

      expect(error._tag).toBe("SeedError");
      expect(NodeFS.readFileSync(NodePath.join(home, "userdata", "statev2.sqlite"), "utf8")).toBe(
        "real data",
      );
    }),
  );

  it.effect("refuses a file in place of the folder", () =>
    Effect.gen(function* () {
      const home = NodePath.join(scratch(), "home");
      NodeFS.writeFileSync(home, "not a folder");

      yield* Effect.flip(resetScreensHome(home));

      expect(NodeFS.readFileSync(home, "utf8")).toBe("not a folder");
    }),
  );

  it.effect("makes a new home, then empties it on the next seed", () =>
    Effect.gen(function* () {
      const home = NodePath.join(scratch(), "nested", "home");

      yield* resetScreensHome(home);
      NodeFS.writeFileSync(NodePath.join(home, "server.log"), "last run");
      yield* resetScreensHome(home);

      expect(NodeFS.readdirSync(home)).toEqual([".t3-screens-home"]);
    }),
  );

  it.effect("takes an empty folder", () =>
    Effect.gen(function* () {
      const home = scratch();

      yield* resetScreensHome(home);

      expect(NodeFS.readdirSync(home)).toEqual([".t3-screens-home"]);
    }),
  );
});
