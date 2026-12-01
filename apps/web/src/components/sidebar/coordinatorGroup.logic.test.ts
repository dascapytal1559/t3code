import { describe, expect, it } from "vite-plus/test";

import { crewStatusLabelColorClass } from "./coordinatorGroup.logic";

describe("crewStatusLabelColorClass", () => {
  it("colours only the exact captain label orange", () => {
    expect(crewStatusLabelColorClass("Waiting for captain")).toContain("text-orange-");
  });

  it.each(["Waiting", "Queued", "Testing", "waiting for captain", "Waiting for captain soon"])(
    "keeps %s gray",
    (label) => {
      expect(crewStatusLabelColorClass(label)).toBeNull();
    },
  );
});
