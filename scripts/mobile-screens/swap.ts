// oxlint-disable effecttsgo/node-builtin-import -- swaps files in the checkout and must restore them even when the run dies.
/**
 * Puts another commit's app files in this checkout for one screen-check run, then puts the
 * checkout back exactly as it was, uncommitted edits included. Only `apps/mobile` and
 * `packages` change: all Metro bundles, and the native code a matching dev client is built from.
 * A manifest under `.t3/` lets the next run restore a checkout a killed run left swapped.
 */
import * as NodeChildProcess from "node:child_process";
import * as NodeFS from "node:fs";
import * as NodePath from "node:path";

const SCOPE = ["apps/mobile", "packages"];
// node_modules stays the checkout's, so a side's own dependencies cannot follow it.
const DEPENDENCIES = /^(apps\/mobile|packages\/[^/]+)\/package\.json$/;

export interface SwapEntry {
  readonly path: string;
  /** The checkout had this file before the swap, so its copy is in the backup. */
  readonly existed: boolean;
}

interface Manifest {
  readonly ref: string;
  readonly entries: ReadonlyArray<SwapEntry>;
}

const git = (root: string, args: ReadonlyArray<string>) =>
  NodeChildProcess.execFileSync("git", ["-C", root, ...args], {
    encoding: "utf8",
    maxBuffer: 256 * 1024 * 1024,
  });

const lines = (text: string) => text.split("\n").filter((line) => line.length > 0);

const swapDir = (root: string) => NodePath.join(root, ".t3/screens-swap");
const manifestPath = (root: string) => NodePath.join(swapDir(root), "manifest.json");

/** Resolves a ref to a full commit id, or throws with git's message. */
export const resolveCommit = (root: string, ref: string) =>
  git(root, ["rev-parse", "--verify", `${ref}^{commit}`]).trim();

/** Files Metro would bundle differently at `commit`, untracked files in scope included. */
export function plan(root: string, commit: string) {
  const changed = lines(git(root, ["diff", "--name-only", "--no-renames", commit, "--", ...SCOPE]));
  const untracked = lines(
    git(root, ["ls-files", "--others", "--exclude-standard", "--", ...SCOPE]),
  );
  const paths = [...new Set([...changed, ...untracked])].sort();
  return { paths, dependencies: paths.filter((path) => DEPENDENCIES.test(path)) };
}

const existsAt = (root: string, commit: string, path: string) =>
  NodeChildProcess.spawnSync("git", ["-C", root, "cat-file", "-e", `${commit}:${path}`], {
    stdio: "ignore",
  }).status === 0;

/** Removes a file and then each parent folder it leaves empty, up to the scope's root. */
function removeFile(root: string, path: string) {
  NodeFS.rmSync(NodePath.join(root, path), { force: true });
  for (let dir = NodePath.dirname(path); !SCOPE.includes(dir) && dir !== ".";) {
    const absolute = NodePath.join(root, dir);
    if (!NodeFS.existsSync(absolute) || NodeFS.readdirSync(absolute).length > 0) break;
    NodeFS.rmdirSync(absolute);
    dir = NodePath.dirname(dir);
  }
}

/** Puts the checkout back from the backup a swap left; a no-op when none is pending. */
export function restore(root: string) {
  const file = manifestPath(root);
  if (!NodeFS.existsSync(file)) return false;
  const manifest = JSON.parse(NodeFS.readFileSync(file, "utf8")) as Manifest;
  for (const entry of manifest.entries) {
    const target = NodePath.join(root, entry.path);
    if (entry.existed) {
      NodeFS.mkdirSync(NodePath.dirname(target), { recursive: true });
      NodeFS.copyFileSync(NodePath.join(swapDir(root), "files", entry.path), target);
    } else {
      removeFile(root, entry.path);
    }
  }
  NodeFS.rmSync(swapDir(root), { recursive: true, force: true });
  return true;
}

/**
 * Makes the checkout's app files match `commit`. Returns the paths that changed and the
 * dependency changes node_modules cannot follow, which the caller should warn about.
 */
export function swapTo(root: string, commit: string) {
  restore(root);
  const { paths, dependencies } = plan(root, commit);
  const entries = paths.map((path) => ({
    path,
    existed: NodeFS.existsSync(NodePath.join(root, path)),
  }));
  NodeFS.mkdirSync(NodePath.join(swapDir(root), "files"), { recursive: true });
  for (const entry of entries) {
    if (!entry.existed) continue;
    const backup = NodePath.join(swapDir(root), "files", entry.path);
    NodeFS.mkdirSync(NodePath.dirname(backup), { recursive: true });
    NodeFS.copyFileSync(NodePath.join(root, entry.path), backup);
  }
  // Written only once every backup exists, so `restore` never deletes an unsaved file.
  NodeFS.writeFileSync(manifestPath(root), JSON.stringify({ ref: commit, entries }, null, 2));
  for (const entry of entries) {
    const target = NodePath.join(root, entry.path);
    if (existsAt(root, commit, entry.path)) {
      NodeFS.mkdirSync(NodePath.dirname(target), { recursive: true });
      NodeFS.writeFileSync(
        target,
        NodeChildProcess.execFileSync("git", ["-C", root, "show", `${commit}:${entry.path}`], {
          maxBuffer: 256 * 1024 * 1024,
        }),
      );
    } else {
      removeFile(root, entry.path);
    }
  }
  return { paths, dependencies };
}
