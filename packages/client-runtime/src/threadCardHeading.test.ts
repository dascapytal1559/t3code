import { describe, expect, it } from "vite-plus/test";

import { resolveThreadCardHeading } from "./threadCardHeading.ts";

describe("resolveThreadCardHeading", () => {
  it("heads the card with the agent name, keeps the thread title for screen readers, and drops the project line", () => {
    expect(
      resolveThreadCardHeading({
        title: "Log today's run",
        agentName: "Life log",
        projectDisplayName: "rituals-agent",
      }),
    ).toEqual({
      heading: "Life log",
      accessibleTitle: "Life log, Log today's run",
      projectDisplayName: null,
      projectLabel: null,
      isAgent: true,
    });
  });

  it.each([null, undefined])("keeps title and project when the agent name is %s", (agentName) => {
    expect(
      resolveThreadCardHeading({
        title: "Fix login",
        agentName,
        projectDisplayName: "acme-app",
      }),
    ).toEqual({
      heading: "Fix login",
      accessibleTitle: "Fix login",
      projectDisplayName: "acme-app",
      projectLabel: "acme-app",
      isAgent: false,
    });
  });

  it.each([
    ["equal", "Logger", "Logger", null],
    ["case-different", "Firstmate", "firstmate", null],
    ["whitespace", " Inspirations ", "Inspirations", null],
    ["different", "Ahoy!", "firstmate", "firstmate"],
    ["no project", "Logger", null, null],
  ] as const)(
    "drops the line-one project label only when it repeats the title (%s)",
    (_case, title, projectDisplayName, projectLabel) => {
      const resolved = resolveThreadCardHeading({ title, agentName: null, projectDisplayName });
      expect(resolved.projectLabel).toBe(projectLabel);
      expect(resolved.projectDisplayName).toBe(projectDisplayName);
    },
  );
});
