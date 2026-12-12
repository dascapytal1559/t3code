// oxlint-disable effecttsgo/node-builtin-import -- builds real folders, git links and session files.
import * as NodeFSP from "node:fs/promises";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";
import * as NodeZlib from "node:zlib";

import { NO_PROJECT_WORK_MEMBER, ProjectId, type UsageWorkGroup } from "@t3tools/contracts";
import { afterEach, beforeEach, describe, expect, it } from "@effect/vitest";

import {
  canonicalFolder,
  encodeClaudeFolder,
  makeUsageWork,
  readCodexSessionFolder,
  type WorkAttribution,
  type WorkFolders,
  type WorkProject,
} from "./usageWork.ts";

let root: string;

const at = (...parts: string[]) => NodePath.join(root, ...parts);
const write = async (relative: string, content: string | Buffer) => {
  const file = at(relative);
  await NodeFSP.mkdir(NodePath.dirname(file), { recursive: true });
  await NodeFSP.writeFile(file, content);
};
/** A repository at `repo` with a linked worktree at `worktree`, as `git worktree add` leaves them. */
const linkWorktree = async (repo: string, worktree: string, name: string) => {
  await NodeFSP.mkdir(at(repo, ".git", "worktrees", name), { recursive: true });
  await write(`${repo}/.git/worktrees/${name}/commondir`, "../..\n");
  await write(`${repo}/.git/worktrees/${name}/gitdir`, `${at(worktree, ".git")}\n`);
  await write(`${worktree}/.git`, `gitdir: ${at(repo, ".git", "worktrees", name)}\n`);
};

const project = (id: string, folder: string): WorkProject => ({
  id: ProjectId.make(id),
  root: at(folder),
});
const groups = (entries: Record<string, readonly string[]>): readonly UsageWorkGroup[] =>
  Object.entries(entries).map(([name, ids]) => ({
    name,
    projectIds: ids.map((id) => ProjectId.make(id)),
  }));
const recordIn = (cwd: string | undefined) => ({ sessionId: "", timestampMs: 0, cwd });
const groupOf = (placed: WorkAttribution, cwd: string | undefined, filePath: string | undefined) =>
  placed.placeOf(recordIn(cwd), filePath)?.group ?? null;
const seen = (
  cwds: readonly string[],
  files: Record<string, { provider: "claude" | "codex"; sourceDir: string }> = {},
): WorkFolders => ({ cwds: new Set(cwds), files: new Map(Object.entries(files)) });

beforeEach(async () => {
  root = await NodeFSP.realpath(
    await NodeFSP.mkdtemp(NodePath.join(NodeOS.tmpdir(), "usage-work-test-")),
  );
  await NodeFSP.mkdir(at("app", ".git"), { recursive: true });
  await NodeFSP.mkdir(at("trader", ".git"), { recursive: true });
});

afterEach(async () => {
  await NodeFSP.rm(root, { recursive: true, force: true });
});

describe("canonicalFolder", () => {
  it("places a linked worktree's folders in its repository's main working tree", async () => {
    await linkWorktree("app", "pool/7/app", "app1");
    await NodeFSP.mkdir(at("pool/7/app/src"), { recursive: true });

    expect(await canonicalFolder(at("pool/7/app/src"))).toBe(at("app", "src"));
    expect(await canonicalFolder(at("app/src"))).toBe(at("app", "src"));
    expect(await canonicalFolder(at("elsewhere"))).toBe(at("elsewhere"));
  });
});

describe("makeUsageWork", () => {
  const make = (
    options: { repos?: Record<string, string>; codex?: Record<string, string | undefined> } = {},
  ) => {
    const codexReads: string[] = [];
    const work = makeUsageWork({
      homeDir: at("home"),
      foldersCachePath: at("state", "usage-session-folders.json"),
      readNoMistakesRepos: () => new Map(Object.entries(options.repos ?? {})),
      readCodexSessionFolder: async (filePath) => {
        codexReads.push(filePath);
        return options.codex !== undefined && filePath in options.codex
          ? options.codex[filePath]
          : null;
      },
    });
    return { work, codexReads };
  };
  const projects = () => [
    { ...project("app", "app"), title: "App" },
    project("app-docs", "app/docs"),
    project("trader", "trader"),
    project("home", "home"),
  ];
  const assigned = groups({ Tooling: ["app"], Docs: ["app-docs"], Trading: ["trader"] });

  it("counts a folder to the group of the deepest project holding it, worktrees by their repository", async () => {
    await linkWorktree("app", "pool/7/app", "app1");
    await NodeFSP.mkdir(at("pool/7/app/docs/guide"), { recursive: true });
    const { work } = make();
    const folders = [
      at("app"),
      at("app/docs/guide"),
      at("pool/7/app"),
      at("pool/7/app/docs/guide"),
      at("trader/bin"),
      at("home/notes"),
      at("tmp/scratch"),
      // A removed worktree places by the thread that ran in it.
      at("pool/9/gone/src"),
    ];
    const removed = [{ path: at("pool/9/gone"), projectId: ProjectId.make("trader") }];

    const placed = await work.attribution({
      groups: assigned,
      memberLabel: "project",
      projects: projects(),
      worktrees: removed,
      seen: seen(folders),
      readAtMs: 0,
    });

    expect(folders.map((cwd) => groupOf(placed, cwd, undefined))).toEqual([
      "Tooling",
      "Docs",
      "Tooling",
      "Docs",
      "Trading",
      // A project in no group, and a folder in no project, count as Other.
      null,
      null,
      "Trading",
    ]);
    expect(placed.groups).toEqual(["Tooling", "Docs", "Trading"]);
  });

  it("counts a pipeline review to the repository no-mistakes reviewed, even once its worktree is gone", async () => {
    const { work } = make({ repos: { abc123: at("trader") } });
    const review = at("home", ".no-mistakes", "worktrees", "abc123", "run-9", "src");
    const bare = at("home", ".no-mistakes", "repos", "abc123.git");
    const unknown = at("home", ".no-mistakes", "worktrees", "fff000", "run-1");

    const placed = await work.attribution({
      groups: assigned,
      memberLabel: "project",
      projects: projects(),
      worktrees: [],
      seen: seen([review, bare, unknown]),
      readAtMs: 0,
    });

    expect(groupOf(placed, review, undefined)).toBe("Trading");
    expect(groupOf(placed, bare, undefined)).toBe("Trading");
    expect(groupOf(placed, unknown, undefined)).toBeNull();
  });

  it("places a Claude transcript with no folder by its encoded folder name, worktrees included", async () => {
    await linkWorktree("app", "pool/7/app", "app1");
    await NodeFSP.mkdir(at("app-web"), { recursive: true });
    const { work } = make({ repos: { abc123: at("trader") } });
    const claudeDir = at("home", ".claude", "projects");
    const transcript = (folder: string) =>
      NodePath.join(claudeDir, encodeClaudeFolder(folder), "session.jsonl");
    const files = {
      [transcript(at("app/docs"))]: { provider: "claude" as const, sourceDir: claudeDir },
      [transcript(at("pool/7/app/src"))]: { provider: "claude" as const, sourceDir: claudeDir },
      [transcript(at("home/.no-mistakes/worktrees/abc123/run-2"))]: {
        provider: "claude" as const,
        sourceDir: claudeDir,
      },
      [transcript(at("tmp/x"))]: { provider: "claude" as const, sourceDir: claudeDir },
      // A sibling folder, which encodes like a folder inside `app`.
      [transcript(at("app-web"))]: { provider: "claude" as const, sourceDir: claudeDir },
      // A folder gone from disk, sibling or not, still counts to the folder it may be inside.
      [transcript(at("app/.t3/scratch"))]: { provider: "claude" as const, sourceDir: claudeDir },
      [transcript(at("pool/9/gone"))]: { provider: "claude" as const, sourceDir: claudeDir },
      [NodePath.join(claudeDir, encodeClaudeFolder(at("trader")), "s1", "subagents", "a.jsonl")]: {
        provider: "claude" as const,
        sourceDir: claudeDir,
      },
    };

    const removed = [{ path: at("pool/9/gone"), projectId: ProjectId.make("app") }];
    const placed = await work.attribution({
      groups: assigned,
      memberLabel: "project",
      projects: projects(),
      worktrees: removed,
      seen: seen([], files),
      readAtMs: 0,
    });

    expect(Object.keys(files).map((filePath) => groupOf(placed, undefined, filePath))).toEqual([
      "Docs",
      "Tooling",
      "Trading",
      null,
      null,
      "Tooling",
      "Tooling",
      "Trading",
    ]);
  });

  it("reads each Codex session's first-line folder once, keeping it on disk for later servers", async () => {
    const session = at("home", ".codex", "sessions", "rollout-1.jsonl.zst");
    // A session that could not be read this time is read again, not remembered as folderless.
    const unreadable = at("home", ".codex", "sessions", "rollout-2.jsonl");
    const options = { codex: { [session]: at("trader"), [unreadable]: undefined } };
    const files = {
      [session]: { provider: "codex" as const, sourceDir: at("home/.codex") },
      [unreadable]: { provider: "codex" as const, sourceDir: at("home/.codex") },
    };
    const first = make(options);

    const placed = await first.work.attribution({
      groups: assigned,
      memberLabel: "project",
      projects: projects(),
      worktrees: [],
      seen: seen([], files),
      readAtMs: 0,
    });
    await first.work.attribution({
      groups: assigned,
      memberLabel: "project",
      projects: projects(),
      worktrees: [],
      seen: seen([], files),
      readAtMs: 0,
    });
    const restarted = make(options);
    const again = await restarted.work.attribution({
      groups: assigned,
      memberLabel: "project",
      projects: projects(),
      worktrees: [],
      seen: seen([], files),
      readAtMs: 0,
    });

    expect(groupOf(placed, undefined, session)).toBe("Trading");
    expect(groupOf(again, undefined, session)).toBe("Trading");
    expect(groupOf(placed, undefined, unreadable)).toBeNull();
    expect(first.codexReads.toSorted()).toEqual([session, unreadable, unreadable]);
    expect(restarted.codexReads).toEqual([unreadable]);
  });

  it("counts a folder entry's own folder and subfolders, not its repository's worktrees; the closest entry wins", async () => {
    await linkWorktree("app", "pool/7/app", "app1");
    await NodeFSP.mkdir(at("pool/7/app/src"), { recursive: true });
    const { work } = make({ repos: { abc123: at("app") } });
    const withFolders: readonly UsageWorkGroup[] = [
      ...groups({ Bones: ["app"], Docs: ["app-docs"] }),
      { name: "Coordination", projectIds: [], folders: [at("app")], shared: true },
      { name: "Drafts", projectIds: [], folders: [at("app/docs/guide/drafts/")] },
      { name: "Notes", projectIds: [], folders: ["~/notes"] },
    ];
    const review = at("home", ".no-mistakes", "worktrees", "abc123", "run-1");
    const folders = [
      // A folder entry and a project on the same folder: the folder entry.
      at("app"),
      at("app/src"),
      // The repository's worktrees, live, removed or under review, stay with its project.
      at("pool/7/app"),
      at("pool/7/app/src"),
      at("pool/9/gone/src"),
      review,
      // A deeper project beats a folder entry above it, and a deeper folder entry beats a project.
      at("app/docs/guide"),
      at("app/docs/guide/drafts/x"),
      // `~` is the server's home; the home project is in no group but the folder entry is closer.
      at("home/notes/today"),
    ];
    const removed = [{ path: at("pool/9/gone"), projectId: ProjectId.make("app") }];
    const claudeDir = at("home", ".claude", "projects");
    const transcript = (folder: string) =>
      NodePath.join(claudeDir, encodeClaudeFolder(folder), "session.jsonl");
    const files = {
      [transcript(at("app"))]: { provider: "claude" as const, sourceDir: claudeDir },
      [transcript(review)]: { provider: "claude" as const, sourceDir: claudeDir },
    };

    const placed = await work.attribution({
      groups: withFolders,
      memberLabel: "project",
      projects: projects(),
      worktrees: removed,
      seen: seen(folders, files),
      readAtMs: 0,
    });

    expect(folders.map((cwd) => groupOf(placed, cwd, undefined))).toEqual([
      "Coordination",
      "Coordination",
      "Bones",
      "Bones",
      "Bones",
      "Bones",
      "Docs",
      "Drafts",
      "Notes",
    ]);
    expect(Object.keys(files).map((filePath) => groupOf(placed, undefined, filePath))).toEqual([
      "Coordination",
      "Bones",
    ]);

    // A group that opens into members names the project or folder entry; a shared one does not.
    expect(placed.placeOf(recordIn(at("pool/7/app/src")), undefined)).toEqual({
      group: "Bones",
      member: "app",
    });
    expect(placed.placeOf(recordIn(at("app")), undefined)).toEqual({
      group: "Coordination",
      member: null,
    });
    expect(placed.placeOf(recordIn(at("app/docs/guide/drafts/x")), undefined)).toEqual({
      group: "Drafts",
      member: `folder:${at("app/docs/guide/drafts/")}`,
    });
    expect(placed.members).toEqual([
      { key: "app", group: "Bones", name: "App" },
      { key: "app-docs", group: "Docs", name: "docs" },
      { key: `folder:${at("app/docs/guide/drafts/")}`, group: "Drafts", name: "drafts" },
      { key: "folder:~/notes", group: "Notes", name: "notes" },
    ]);
    const closed = await work.attribution({
      groups: withFolders.map((group) =>
        group.name === "Bones" ? { ...group, opensIntoMembers: false } : group,
      ),
      memberLabel: "project",
      projects: projects(),
      worktrees: removed,
      seen: seen(folders, files),
      readAtMs: 0,
    });
    expect(closed.placeOf(recordIn(at("pool/7/app/src")), undefined)).toEqual({
      group: "Bones",
      member: null,
    });
    expect(closed.members.map((member) => member.key)).not.toContain("app");
    // Named by repository folder instead, a hidden member keeps its place but says so; a member
    // takes a colour only from the group that holds it.
    const byRepository = await work.attribution({
      groups: withFolders.map((group) =>
        group.name === "Docs"
          ? { ...group, hiddenMembers: ["app-docs"] }
          : group.name === "Bones"
            ? { ...group, memberColors: { app: "#2b5fd9", "app-docs": "#d9a747" } }
            : group,
      ),
      memberLabel: "repository",
      projects: projects(),
      worktrees: removed,
      seen: seen(folders, files),
      readAtMs: 0,
    });
    expect(byRepository.members.slice(0, 2)).toEqual([
      { key: "app", group: "Bones", name: "app", color: "#2b5fd9" },
      { key: "app-docs", group: "Docs", name: "docs", hidden: true },
    ]);

    // A show list names the members with rows; the rest are hidden, and the hide list is unread.
    const showList = await work.attribution({
      groups: withFolders.map((group) =>
        group.name === "Docs"
          ? { ...group, shownMembers: [] }
          : group.name === "Bones"
            ? { ...group, shownMembers: ["app"], hiddenMembers: ["app"] }
            : group,
      ),
      memberLabel: "repository",
      projects: projects(),
      worktrees: removed,
      seen: seen(folders, files),
      readAtMs: 0,
    });
    expect(showList.members.slice(0, 2)).toEqual([
      { key: "app", group: "Bones", name: "app" },
      { key: "app-docs", group: "Docs", name: "docs", hidden: true },
    ]);

    // Folder entries alone are enough to place usage.
    const foldersOnly = await work.attribution({
      groups: withFolders.filter((group) => group.name === "Notes"),
      memberLabel: "project",
      projects: projects(),
      worktrees: [],
      seen: seen([at("home/notes")]),
      readAtMs: 0,
    });
    expect(groupOf(foldersOnly, at("home/notes"), undefined)).toBe("Notes");
  });

  it("counts what no other group places to the default group: projects in none, then usage in no project", async () => {
    const { work } = make();
    const withDefault: readonly UsageWorkGroup[] = [
      ...groups({ Tooling: ["app"], Trading: ["trader"] }),
      { name: "Notes", projectIds: [], folders: ["~/notes"] },
      { name: "Projects", projectIds: [], default: true },
    ];

    const placed = await work.attribution({
      groups: withDefault,
      memberLabel: "project",
      projects: projects(),
      worktrees: [],
      seen: seen([at("app/docs"), at("home/notes"), at("home/x"), at("tmp/scratch")]),
      readAtMs: 0,
    });

    expect(placed.placeOf(recordIn(at("app/docs")), undefined)).toEqual({
      group: "Projects",
      member: "app-docs",
    });
    expect(groupOf(placed, at("home/notes"), undefined)).toBe("Notes");
    expect(groupOf(placed, at("home/x"), undefined)).toBe("Projects");
    expect(placed.placeOf(recordIn(at("tmp/scratch")), undefined)).toEqual({
      group: "Projects",
      member: NO_PROJECT_WORK_MEMBER,
    });
    expect(placed.placeOf(recordIn(undefined), undefined)).toEqual({
      group: "Projects",
      member: NO_PROJECT_WORK_MEMBER,
    });
    expect(placed.members.filter((member) => member.group === "Projects")).toEqual([
      { key: "app-docs", group: "Projects", name: "docs" },
      { key: "home", group: "Projects", name: "home" },
      { key: NO_PROJECT_WORK_MEMBER, group: "Projects", name: "No project" },
    ]);

    // A default group alone places everything.
    const alone = await work.attribution({
      groups: [{ name: "Projects", projectIds: [], default: true }],
      memberLabel: "project",
      projects: projects(),
      worktrees: [],
      seen: seen([at("trader")]),
      readAtMs: 0,
    });
    expect(groupOf(alone, at("trader"), undefined)).toBe("Projects");
  });

  it("places a T3 thread's sessions by its project, and a claimed coordinator turn by its work thread", async () => {
    await linkWorktree("app", "pool/7/app", "app1");
    const { work } = make();
    const withCoordinator: readonly UsageWorkGroup[] = [
      ...groups({ Bones: ["app"], Docs: ["app-docs"], Trading: ["trader"] }),
      { name: "Coordination", projectIds: [], folders: [at("app")], shared: true },
    ];
    const id = (value: string) => ProjectId.make(value);
    const sessions = [
      { sessionId: "coordinator", projectId: id("app") },
      { sessionId: "scout", projectId: id("trader") },
      { sessionId: "docs", projectId: id("app-docs") },
      { sessionId: "removed", projectId: id("gone") },
    ];
    const claimedTurns = [
      {
        sessionId: "coordinator",
        startedAtMs: 100,
        completedAtMs: 200,
        thread: { projectId: id("trader"), worktreePath: null },
      },
      {
        sessionId: "coordinator",
        startedAtMs: 300,
        completedAtMs: null,
        thread: { projectId: id("app"), worktreePath: at("pool/7/app") },
      },
      {
        sessionId: "scout",
        startedAtMs: 100,
        completedAtMs: 200,
        thread: { projectId: id("gone"), worktreePath: at("pool/3/gone") },
      },
    ];

    const placed = await work.attribution({
      groups: withCoordinator,
      memberLabel: "project",
      projects: projects(),
      worktrees: [],
      sessions,
      claimedTurns,
      seen: seen([at("app"), at("app/docs"), at("pool/7/app")]),
      readAtMs: 0,
    });
    const groupAt = (sessionId: string, cwd: string | undefined, timestampMs = 0) =>
      placed.placeOf({ sessionId, timestampMs, cwd }, undefined)?.group ?? null;

    // A folder entry still wins its own folder from the thread's project on a tie.
    expect(groupAt("coordinator", at("app"))).toBe("Coordination");
    // A thread's project wins where it does not hold the folder, even under a folder entry.
    expect(groupAt("scout", at("pool/7/app"))).toBe("Trading");
    expect(groupAt("scout", at("app"))).toBe("Trading");
    expect(groupAt("scout", undefined)).toBe("Trading");
    expect(groupAt("docs", at("app/docs"))).toBe("Docs");
    // A session no thread ran, or whose thread's project is deleted, keeps the folder rule.
    expect(groupAt("other", at("pool/7/app"))).toBe("Bones");
    expect(groupAt("removed", at("app"))).toBe("Coordination");
    expect(groupAt("removed", at("pool/7/app"))).toBe("Bones");
    // While a claimed turn runs, the coordinator's usage counts as its work thread's own folder.
    expect(groupAt("coordinator", at("app"), 150)).toBe("Trading");
    expect(groupAt("coordinator", at("app"), 250)).toBe("Coordination");
    expect(groupAt("coordinator", at("app"), 400)).toBe("Bones");
    // A turn claimed with a deleted project's thread leaves the session where it was.
    expect(groupAt("scout", at("app"), 150)).toBe("Trading");
  });

  it("prefers a record's own folder over its transcript's", async () => {
    const session = at("home", ".codex", "sessions", "rollout-2.jsonl");
    const { work } = make({ codex: { [session]: at("trader") } });
    const files = { [session]: { provider: "codex" as const, sourceDir: at("home/.codex") } };

    const placed = await work.attribution({
      groups: assigned,
      memberLabel: "project",
      projects: projects(),
      worktrees: [],
      seen: seen([at("app")], files),
      readAtMs: 0,
    });

    expect(groupOf(placed, at("app"), session)).toBe("Tooling");
    expect(groupOf(placed, undefined, session)).toBe("Trading");
  });
});

describe("readCodexSessionFolder", () => {
  it("reads the working folder from a session's first line, compressed or not", async () => {
    const meta = `${JSON.stringify({ type: "session_meta", payload: { cwd: "/work/app" } })}\n`;
    const turn = `${JSON.stringify({ type: "turn_context", payload: { cwd: "/elsewhere" } })}\n`;
    await write("plain.jsonl", meta + turn);
    await write("packed.jsonl.zst", NodeZlib.zstdCompressSync(Buffer.from(meta + turn)));
    await write("bare.jsonl", `${JSON.stringify({ type: "session_meta", payload: {} })}\n`);

    expect(await readCodexSessionFolder(at("plain.jsonl"))).toBe("/work/app");
    expect(await readCodexSessionFolder(at("packed.jsonl.zst"))).toBe("/work/app");
    expect(await readCodexSessionFolder(at("bare.jsonl"))).toBeNull();
    expect(await readCodexSessionFolder(at("missing.jsonl"))).toBeUndefined();
    expect(await readCodexSessionFolder(at("missing.jsonl.zst"))).toBeUndefined();
  });
});
