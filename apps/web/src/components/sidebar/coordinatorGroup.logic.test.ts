import { describe, expect, it } from "vite-plus/test";

import { crewStatusLabelColorClass } from "./coordinatorGroup.logic";

describe("crewStatusLabelColorClass", () => {
  it("colours only the exact captain label orange", () => {
    expect(crewStatusLabelColorClass("Waiting for captain")).toContain("text-orange-");
  });

  it("colours the exact Failed label red, like T3's own Failed", () => {
    expect(crewStatusLabelColorClass("Failed")).toBe("text-red-600 dark:text-red-300/90");
  });

  it.each([
    "Waiting",
    "Queued",
    "Testing",
    "failed",
    "Failed again",
    "waiting for captain",
    "Waiting for captain soon",
  ])("keeps %s gray", (label) => {
    expect(crewStatusLabelColorClass(label)).toBeNull();
  });
});
