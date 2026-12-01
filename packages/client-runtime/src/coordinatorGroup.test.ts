import { EnvironmentId, ProjectId, ProviderInstanceId, ThreadId } from "@t3tools/contracts";
import { describe, expect, it } from "vite-plus/test";

import {
  coordinatorGroupSlot,
  crewCoordinatorOf,
  crewStatusLabelShowsElapsed,
  crewTree,
  formatCrewLabelElapsed,
  isCrewOf,
  resolveAppCoordinatorGroup,
  resolveCoordinatorGroup,
  resolveCrewStatusLabel,
  resolveLaunchCoordinator,
  showsCoordinatorAge,
} from "./coordinatorGroup.ts";

const environmentId = EnvironmentId.make("environment-local");
const homeId = ProjectId.make("project-home");
const appId = ProjectId.make("project-app");

const thread = (
  title: string,
  overrides: {
    projectId?: ProjectId;
    archivedAt?: string | null;
    /** The coordinator this thread was launched as crew of. */
    crewOf?: string;
    /** Pinned as its project's coordinator. */
    coordinator?: boolean;
    /** A thread with a parent that is not a coordinator link. */
    forkOf?: string;
    status?: "running" | "idle" | "completed" | "cancelled" | "failed" | null;
    updatedAt?: string;
    createdAt?: string;
  } = {},
) => ({
  environmentId,
  id: ThreadId.make(title),
  projectId: overrides.projectId ?? homeId,
  title,
  archivedAt: overrides.archivedAt ?? null,
  ...(overrides.crewOf === undefined ? {} : { crewOf: ThreadId.make(overrides.crewOf) }),
  ...(overrides.coordinator === undefined ? {} : { coordinator: overrides.coordinator }),
  createdAt: overrides.createdAt ?? "2026-10-20T10:00:00.000Z",
  lineage:
    overrides.forkOf !== undefined
      ? {
          parentThreadId: ThreadId.make(overrides.forkOf),
          relationshipToParent: "fork" as const,
          rootThreadId: ThreadId.make(overrides.forkOf),
        }
      : { parentThreadId: null, relationshipToParent: null, rootThreadId: ThreadId.make(title) },
  updatedAt: overrides.updatedAt ?? "2026-10-28T10:00:00.000Z",
  runtime:
    overrides.status === undefined || overrides.status === null
      ? null
      : {
          status: overrides.status,
          activeRunId: null,
          providerInstanceId: ProviderInstanceId.make("claude"),
          providerName: null,
          lastError: null,
          updatedAt: overrides.updatedAt ?? "2026-10-28T10:00:00.000Z",
        },
});

describe("resolveCoordinatorGroup", () => {
  const coordinatorOf = (subject: ReturnType<typeof thread>) =>
    subject.title.startsWith("crew-") ? ThreadId.make("main") : null;

  it("groups the unarchived threads naming a coordinator under it", () => {
    const main = thread("main");
    const crew = thread("crew-a");
    const other = thread("other");
    const group = resolveCoordinatorGroup([main, crew, other], coordinatorOf);
    expect([...group.coordinators]).toEqual([main]);
    expect([...group.crew]).toEqual([crew]);
  });

  it("keeps a coordinator once its only crewmate is archived", () => {
    const main = thread("main");
    const archived = thread("crew-a", { archivedAt: "2026-10-28T11:00:00.000Z" });
    const group = resolveCoordinatorGroup([main, archived], coordinatorOf);
    expect([...group.coordinators]).toEqual([main]);
    expect(group.crew.size).toBe(0);
  });

  it("ignores links to archived or unknown coordinators", () => {
    const archivedMain = thread("main", { archivedAt: "2026-10-28T11:00:00.000Z" });
    const crew = thread("crew-a");
    expect(resolveCoordinatorGroup([archivedMain, crew], coordinatorOf).coordinators.size).toBe(0);
    expect(resolveCoordinatorGroup([crew], coordinatorOf).coordinators.size).toBe(0);
  });

  it("lists a coordinator that is itself crew with the crew", () => {
    const main = thread("main");
    const secondmate = thread("second");
    const crew = thread("crew-of-second");
    const nested = (subject: ReturnType<typeof thread>) =>
      subject === secondmate ? main.id : subject === crew ? secondmate.id : null;
    const group = resolveCoordinatorGroup([main, secondmate, crew], nested);
    expect([...group.coordinators]).toEqual([main]);
    expect([...group.crew]).toEqual([secondmate, crew]);
  });
});

describe("coordinatorGroupSlot", () => {
  const lead = thread("lead");
  const worker = thread("worker");
  const other = thread("other");
  const group = resolveCoordinatorGroup([lead, worker, other], (subject) =>
    subject === other ? null : lead.id,
  );

  it.each([
    ["the coordinator", lead, "active", "coordinator"],
    ["a pinned coordinator", lead, "pinned", "coordinator"],
    // Running threads are "active" here; the sidebar splits Working out of them afterwards.
    ["a crewmate", worker, "active", "crew"],
    ["a pinned crewmate", worker, "pinned", "crew"],
    ["a snoozed coordinator", lead, "snoozed", null],
    ["a snoozed crewmate", worker, "snoozed", null],
    ["any other thread", other, "active", null],
  ] as const)("places %s", (_name, subject, section, slot) => {
    expect(coordinatorGroupSlot(group, subject, section)).toBe(slot);
  });
});

describe("crewCoordinatorOf", () => {
  it("names the parent a thread was launched as crew of, in any project", () => {
    const main = thread("Captain's session");
    const crewInHome = thread("Fix the docs", { crewOf: "Captain's session" });
    const crewElsewhere = thread("Fix the login redirect", {
      crewOf: "Captain's session",
      projectId: appId,
    });
    const userThread = thread("Refactor login", { projectId: appId });
    const group = resolveAppCoordinatorGroup([main, crewInHome, crewElsewhere, userThread]);
    expect([...group.coordinators]).toEqual([main]);
    expect([...group.crew]).toEqual([crewInHome, crewElsewhere]);
  });

  it("does not take a fork or a parentless thread for crew", () => {
    expect(crewCoordinatorOf(thread("Side branch", { forkOf: "Captain's session" }))).toBeNull();
    expect(crewCoordinatorOf(thread("Refactor login"))).toBeNull();
  });

  it("keeps a pinned coordinator a coordinator with or without crew", () => {
    const main = thread("Captain's session", { coordinator: true });
    const crewmate = thread("Fix the docs", { crewOf: "Captain's session" });
    const other = thread("Refactor login");
    const alone = resolveAppCoordinatorGroup([main, other]);
    expect([...alone.coordinators]).toEqual([main]);
    expect(alone.crew.size).toBe(0);
    const withCrew = resolveAppCoordinatorGroup([main, crewmate, other]);
    expect([...withCrew.coordinators]).toEqual([main]);
    expect([...withCrew.crew]).toEqual([crewmate]);
  });

  it("drops an archived pinned coordinator", () => {
    const main = thread("Captain's session", {
      coordinator: true,
      archivedAt: "2026-10-28T11:00:00.000Z",
    });
    expect(resolveAppCoordinatorGroup([main]).coordinators.size).toBe(0);
  });

  it("forms no group when no thread was launched as crew", () => {
    const group = resolveAppCoordinatorGroup([thread("a"), thread("b", { projectId: appId })]);
    expect(group.coordinators.size).toBe(0);
    expect(group.crew.size).toBe(0);
  });
});

describe("isCrewOf", () => {
  const crewmatesOf = (threads: readonly ReturnType<typeof thread>[]) =>
    threads
      .filter((subject) =>
        isCrewOf(subject, threads.find((other) => other.id === subject.crewOf) ?? null),
      )
      .map((subject) => subject.title);

  it("takes crewmates in any project for crew, and not the coordinator or other threads", () => {
    const main = thread("Captain's session");
    const crewInHome = thread("Fix the docs", { crewOf: "Captain's session" });
    const crewElsewhere = thread("Login fix", { crewOf: "Captain's session", projectId: appId });
    const userThread = thread("Refactor login", { projectId: appId });
    const secondmate = thread("Secondmate", { crewOf: "Captain's session" });
    const secondmateWorker = thread("Port the API", { crewOf: "Secondmate" });
    const archivedCrew = thread("Old fix", {
      crewOf: "Captain's session",
      archivedAt: "2026-10-28T11:00:00.000Z",
    });
    expect(
      crewmatesOf([
        main,
        crewInHome,
        crewElsewhere,
        userThread,
        secondmate,
        secondmateWorker,
        archivedCrew,
      ]),
    ).toEqual(["Fix the docs", "Login fix", "Secondmate", "Port the API"]);
  });

  it("takes nothing for crew when the coordinator is archived", () => {
    const main = thread("Captain's session", { archivedAt: "2026-10-28T11:00:00.000Z" });
    const crew = thread("Fix the docs", { crewOf: "Captain's session" });
    expect(crewmatesOf([main, crew])).toEqual([]);
  });
});

describe("crewTree", () => {
  const at = (day: number) => `2026-10-${String(day).padStart(2, "0")}T10:00:00.000Z`;
  const titlesOf = (threads: readonly ReturnType<typeof thread>[]) =>
    crewTree(resolveAppCoordinatorGroup(threads)).map((branch) => ({
      coordinator: branch.coordinator.title,
      crew: branch.crew.map((member) => member.title),
    }));

  it("hangs each crewmate under its own coordinator, newest first on both levels", () => {
    expect(
      titlesOf([
        thread("Firstmate", { coordinator: true, createdAt: at(1) }),
        thread("Albert", { coordinator: true, createdAt: at(2) }),
        thread("Docs fix", { crewOf: "Firstmate", createdAt: at(3) }),
        thread("Login fix", { crewOf: "Firstmate", createdAt: at(5), projectId: appId }),
        thread("Diary import", { crewOf: "Albert", createdAt: at(4) }),
        thread("Refactor login", { createdAt: at(6) }),
      ]),
    ).toEqual([
      { coordinator: "Albert", crew: ["Diary import"] },
      { coordinator: "Firstmate", crew: ["Login fix", "Docs fix"] },
    ]);
  });

  it("keeps a coordinator with no crew as a branch of its own", () => {
    expect(titlesOf([thread("Albert", { coordinator: true }), thread("other")])).toEqual([
      { coordinator: "Albert", crew: [] },
    ]);
  });

  it("puts a secondmate's workers beside it under the coordinator it works for", () => {
    expect(
      titlesOf([
        thread("Firstmate", { createdAt: at(1) }),
        thread("Secondmate", { crewOf: "Firstmate", createdAt: at(2) }),
        thread("Port the API", { crewOf: "Secondmate", createdAt: at(3) }),
      ]),
    ).toEqual([{ coordinator: "Firstmate", crew: ["Port the API", "Secondmate"] }]);
  });

  it("drops crew whose links run in a circle", () => {
    expect(
      titlesOf([
        thread("Firstmate", { coordinator: true }),
        thread("a", { crewOf: "b" }),
        thread("b", { crewOf: "a" }),
      ]),
    ).toEqual([{ coordinator: "Firstmate", crew: [] }]);
  });
});

describe("resolveCrewStatusLabel", () => {
  const card = {
    crew: true,
    statusLabel: "Testing",
    status: "ready",
    isWoke: false,
  } as const;

  it.each(["working", "waiting", "ready"] as const)("replaces a %s card's status", (status) => {
    expect(resolveCrewStatusLabel({ ...card, status })).toBe("Testing");
  });

  it("leaves a crew card without a label as it was", () => {
    expect(resolveCrewStatusLabel({ ...card, statusLabel: undefined })).toBeNull();
  });

  it("shows only on crew cards", () => {
    expect(resolveCrewStatusLabel({ ...card, crew: false })).toBeNull();
  });

  it.each(["approval", "input", "request", "limited", "failed"] as const)(
    "never hides a %s card, which needs the user",
    (status) => {
      expect(resolveCrewStatusLabel({ ...card, status })).toBeNull();
    },
  );

  it("never hides a woke card", () => {
    expect(resolveCrewStatusLabel({ ...card, isWoke: true })).toBeNull();
  });
});

describe("crewStatusLabelShowsElapsed", () => {
  it.each(["Waiting for captain", "Testing", "Failed", "Waiting", "Queued"])(
    "times %s",
    (label) => {
      expect(crewStatusLabelShowsElapsed(label)).toBe(true);
    },
  );

  it.each([
    "Waiting · 2 Dec",
    "☾︎ Scheduled",
    "Scheduled · 2 Dec",
    "Scheduled",
    "Snoozed",
    "Snoozed · 2 Dec",
    "queued",
    "Reviewing PR",
  ])("leaves %s, which says when or is not FirstMate's, untimed", (label) => {
    expect(crewStatusLabelShowsElapsed(label)).toBe(false);
  });
});

describe("formatCrewLabelElapsed", () => {
  const second = 1000;
  const minute = 60 * second;
  const hour = 60 * minute;
  const day = 24 * hour;

  it.each([
    [-5 * second, "0s"],
    [45 * second, "45s"],
    [12 * minute + 30 * second, "12m"],
    [4 * hour + 12 * minute, "4h"],
    [23 * hour + 59 * minute, "23h"],
    [2 * day + 3 * hour, "2d"],
    [Number.NaN, "0s"],
  ])("reads %d ms as %s", (elapsedMs, expected) => {
    expect(formatCrewLabelElapsed(elapsedMs)).toBe(expected);
  });
});

describe("showsCoordinatorAge", () => {
  const card = { coordinator: true, status: "ready", isWoke: false } as const;

  it("shows the age on an idle coordinator card", () => {
    expect(showsCoordinatorAge(card)).toBe(true);
  });

  it.each(["working", "preparing", "waiting", "approval", "input", "failed"] as const)(
    "keeps a %s card's status",
    (status) => {
      expect(showsCoordinatorAge({ ...card, status })).toBe(false);
    },
  );

  it("keeps a woke card's status", () => {
    expect(showsCoordinatorAge({ ...card, isWoke: true })).toBe(false);
  });

  it("shows only on coordinator cards", () => {
    expect(showsCoordinatorAge({ ...card, coordinator: false })).toBe(false);
  });
});

describe("resolveLaunchCoordinator", () => {
  const launchOf = (threads: readonly ReturnType<typeof thread>[]) =>
    resolveLaunchCoordinator(resolveAppCoordinatorGroup(threads));

  it.each([
    ["working", "running"],
    ["waiting on its background work", "idle"],
    ["finished its turn", "completed"],
    ["cancelled by a restart", "cancelled"],
    ["failed", "failed"],
    ["never run", null],
  ] as const)("opens a coordinator that is %s", (_name, status) => {
    const main = thread("Captain's session", { status });
    const crewmate = thread("Docs fix", { crewOf: "Captain's session" });
    expect(launchOf([main, crewmate])).toBe(main);
  });

  it("opens nothing when the coordinator is archived", () => {
    const main = thread("Captain's session", {
      status: "idle",
      archivedAt: "2026-10-28T11:00:00.000Z",
    });
    const crewmate = thread("Docs fix", { crewOf: "Captain's session" });
    expect(launchOf([main, crewmate])).toBeNull();
  });

  it("opens nothing without a coordinator, however busy other threads are", () => {
    const busy = thread("Refactor login", { projectId: appId, status: "running" });
    expect(launchOf([busy])).toBeNull();
  });

  it("opens the most recently updated of several coordinators", () => {
    const older = thread("older", { status: "running", updatedAt: "2026-10-28T09:00:00.000Z" });
    const recent = thread("recent", { status: "idle", updatedAt: "2026-10-28T12:00:00.000Z" });
    const group = resolveCoordinatorGroup([older, recent], (subject) => subject.id);
    expect(resolveLaunchCoordinator(group)).toBe(recent);
  });
});
