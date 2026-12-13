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

/** Each file in scope at `commit`, by path, as git stores it: its mode and blob. */
function treeAt(root: string, commit: string) {
  const tree = new Map<string, { readonly mode: string; readonly blob: string }>();
  for (const line of git(root, ["ls-tree", "-r", "-z", commit, "--", ...SCOPE]).split("\0")) {
    const match = /^(\d+) blob ([0-9a-f]+)\t(.+)$/s.exec(line);
    if (match) tree.set(match[3]!, { mode: match[1]!, blob: match[2]! });
  }
  return tree;
}

const present = (path: string) => NodeFS.lstatSync(path, { throwIfNoEntry: false }) !== undefined;
/** A file or symlink is at `path`; a folder, or a file where one of its folders would be, is not. */
function holdsFile(path: string) {
  try {
    return NodeFS.lstatSync(path, { throwIfNoEntry: false })?.isDirectory() === false;
  } catch (error) {
    if (error instanceof Error && "code" in error && error.code === "ENOTDIR") return false;
    throw error;
  }
}

/**
 * Replaces whatever is at `target` (never writing through a symlink there) with a symlink when
 * `link` is given, else a file of `contents` and `mode`.
 */
function put(target: string, entry: { link: string } | { contents: Buffer; mode: number }) {
  NodeFS.rmSync(target, { force: true });
  NodeFS.mkdirSync(NodePath.dirname(target), { recursive: true });
  if ("link" in entry) {
    NodeFS.symlinkSync(entry.link, target);
  } else {
    NodeFS.writeFileSync(target, entry.contents);
    NodeFS.chmodSync(target, entry.mode);
  }
}

/** Copies a file with its mode, or a symlink as a symlink. */
function copyEntry(from: string, to: string) {
  const stat = NodeFS.lstatSync(from);
  put(
    to,
    stat.isSymbolicLink()
      ? { link: NodeFS.readlinkSync(from) }
      : { contents: NodeFS.readFileSync(from), mode: stat.mode & 0o7777 },
  );
}

/** Removes a file and then each parent folder it leaves empty, up to the scope's root. */
function removeFile(root: string, path: string) {
  NodeFS.rmSync(NodePath.join(root, path), { force: true });
  for (let dir = NodePath.dirname(path); !SCOPE.includes(dir) && dir !== ".";) {
    const absolute = NodePath.join(root, dir);
    if (!present(absolute) || NodeFS.readdirSync(absolute).length > 0) break;
    NodeFS.rmdirSync(absolute);
    dir = NodePath.dirname(dir);
  }
}

/** A file at a path one side has as a folder must go before the other side's is written. */
const removalsFirst = (
  entries: ReadonlyArray<SwapEntry>,
  removed: (entry: SwapEntry) => boolean,
) => [...entries.filter(removed), ...entries.filter((entry) => !removed(entry))];

/** Puts the checkout back from the backup a swap left; a no-op when none is pending. */
export function restore(root: string) {
  const file = manifestPath(root);
  if (!NodeFS.existsSync(file)) return false;
  const manifest = JSON.parse(NodeFS.readFileSync(file, "utf8")) as Manifest;
  for (const entry of removalsFirst(manifest.entries, (entry) => !entry.existed)) {
    const target = NodePath.join(root, entry.path);
    if (entry.existed) {
      copyEntry(NodePath.join(swapDir(root), "files", entry.path), target);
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
  const entries = paths.map((path) => ({ path, existed: holdsFile(NodePath.join(root, path)) }));
  NodeFS.mkdirSync(NodePath.join(swapDir(root), "files"), { recursive: true });
  for (const entry of entries) {
    if (entry.existed) {
      copyEntry(NodePath.join(root, entry.path), NodePath.join(swapDir(root), "files", entry.path));
    }
  }
  // Written only once every backup exists, so `restore` never deletes an unsaved file.
  NodeFS.writeFileSync(manifestPath(root), JSON.stringify({ ref: commit, entries }, null, 2));
  const tree = treeAt(root, commit);
  for (const entry of removalsFirst(entries, (entry) => !tree.has(entry.path))) {
    const stored = tree.get(entry.path);
    if (!stored) {
      removeFile(root, entry.path);
      continue;
    }
    const contents = NodeChildProcess.execFileSync(
      "git",
      ["-C", root, "cat-file", "blob", stored.blob],
      { maxBuffer: 256 * 1024 * 1024 },
    );
    put(
      NodePath.join(root, entry.path),
      stored.mode === "120000"
        ? { link: contents.toString("utf8") }
        : { contents, mode: stored.mode === "100755" ? 0o755 : 0o644 },
    );
  }
  return { paths, dependencies };
}
