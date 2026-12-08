import {
  AuthSettingsWriteScope,
  EnvironmentId,
  ThreadId,
  type AuthEnvironmentScope,
} from "@t3tools/contracts";
import { expect, it, vi } from "vite-plus/test";

const session = vi.hoisted(() => ({ scopes: [] as AuthEnvironmentScope[] }));

vi.mock("./environments", () => ({
  readEnvironment: () => ({
    serverConfig: { settings: { phoneAlertThreadIds: ["thread-agent"] } },
  }),
}));
vi.mock("./session", () => ({
  readEnvironmentScope: (_environmentId: string, scope: AuthEnvironmentScope) =>
    session.scopes.includes(scope),
}));
vi.mock("./server", () => ({ serverEnvironment: { setPhoneThreadAlert: null } }));
vi.mock("./use-atom-command", () => ({ useAtomCommand: () => null }));

import { readThreadPhoneAlerts } from "./phoneAlerts";

const agent = {
  pinnedAt: "2026-12-01T00:00:00.000Z",
  lineage: {
    parentThreadId: null,
    relationshipToParent: null,
    rootThreadId: ThreadId.make("thread-agent"),
  },
};
const ref = {
  environmentId: EnvironmentId.make("environment-desk"),
  threadId: ThreadId.make("thread-agent"),
};

// The server refuses a settings change without the settings-write scope, so the item must not show.
it("offers phone alerts only to a client that may change the environment's settings", () => {
  expect(readThreadPhoneAlerts(agent, ref)).toBeNull();
  session.scopes = [AuthSettingsWriteScope];
  expect(readThreadPhoneAlerts(agent, ref)).toBe(true);
});
