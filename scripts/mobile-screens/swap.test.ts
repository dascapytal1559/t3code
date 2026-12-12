// oxlint-disable effecttsgo/node-builtin-import -- builds a scratch git repository on disk.
import * as NodeChildProcess from "node:child_process";
import * as NodeFS from "node:fs";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";
import { afterEach, describe, expect, it } from "@effect/vitest";

import { plan, resolveCommit, restore, swapTo } from "./swap.ts";

const roots: string[] = [];
afterEach(() => {
  for (const root of roots.splice(0)) NodeFS.rmSync(root, { recursive: true, force: true });
});

function repository() {
  const root = NodeFS.mkdtempSync(NodePath.join(NodeOS.tmpdir(), "screens-swap-"));
  roots.push(root);
  const git = (...args: string[]) =>
    NodeChildProcess.execFileSync("git", ["-C", root, ...args], { stdio: "ignore" });
  const write = (path: string, text: string) => {
    NodeFS.mkdirSync(NodePath.dirname(NodePath.join(root, path)), { recursive: true });
    NodeFS.writeFileSync(NodePath.join(root, path), text);
  };
  const read = (path: string) =>
    NodeFS.existsSync(NodePath.join(root, path))
      ? NodeFS.readFileSync(NodePath.join(root, path), "utf8")
      : undefined;
  const commit = (message: string) => {
    git("add", "-A");
    git("-c", "user.name=t", "-c", "user.email=t@example.com", "commit", "-qm", message);
    return resolveCommit(root, "HEAD");
  };
  git("init", "-q");
  return { root, write, read, commit };
}

describe("screen check file swap", () => {
  it("puts a commit's app files in place and restores the checkout, uncommitted edits included", () => {
    const repo = repository();
    repo.write("apps/mobile/src/box.tsx", "old box");
    repo.write("apps/mobile/src/gone.tsx", "only in the old commit");
    repo.write("packages/shared/src/a.ts", "old a");
    repo.write("apps/server/src/s.ts", "server");
    const old = repo.commit("old");
    repo.write("apps/mobile/src/box.tsx", "new box");
    NodeFS.rmSync(NodePath.join(repo.root, "apps/mobile/src/gone.tsx"));
    repo.write("apps/mobile/src/added/new.tsx", "new file");
    repo.write("apps/server/src/s.ts", "server 2");
    repo.commit("new");
    repo.write("apps/mobile/src/box.tsx", "box being edited");
    repo.write("apps/mobile/src/draft.tsx", "untracked draft");

    expect(plan(repo.root, old).paths).toEqual([
      "apps/mobile/src/added/new.tsx",
      "apps/mobile/src/box.tsx",
      "apps/mobile/src/draft.tsx",
      "apps/mobile/src/gone.tsx",
    ]);
    swapTo(repo.root, old);
    expect(repo.read("apps/mobile/src/box.tsx")).toBe("old box");
    expect(repo.read("apps/mobile/src/gone.tsx")).toBe("only in the old commit");
    expect(repo.read("apps/mobile/src/added/new.tsx")).toBeUndefined();
    expect(NodeFS.existsSync(NodePath.join(repo.root, "apps/mobile/src/added"))).toBe(false);
    expect(repo.read("apps/mobile/src/draft.tsx")).toBeUndefined();
    expect(repo.read("apps/server/src/s.ts")).toBe("server 2");

    expect(restore(repo.root)).toBe(true);
    expect(repo.read("apps/mobile/src/box.tsx")).toBe("box being edited");
    expect(repo.read("apps/mobile/src/gone.tsx")).toBeUndefined();
    expect(repo.read("apps/mobile/src/added/new.tsx")).toBe("new file");
    expect(repo.read("apps/mobile/src/draft.tsx")).toBe("untracked draft");
    expect(restore(repo.root)).toBe(false);
  });

  it("names dependency changes node_modules cannot follow", () => {
    const repo = repository();
    repo.write("apps/mobile/package.json", "{}");
    repo.write("apps/mobile/modules/x/ios/X.swift", "old");
    const old = repo.commit("old");
    repo.write("apps/mobile/package.json", '{"a":1}');
    repo.write("apps/mobile/modules/x/ios/X.swift", "new");
    repo.commit("new");
    expect(plan(repo.root, old).dependencies).toEqual(["apps/mobile/package.json"]);
  });
});
