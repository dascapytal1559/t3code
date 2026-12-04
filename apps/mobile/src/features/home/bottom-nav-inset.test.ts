import { describe, expect, it } from "vite-plus/test";

import { seatSlabClearance } from "./bottom-nav-inset";

describe("seatSlabClearance", () => {
  // The slab is 6 pt of padding, the 60 pt seat row, and at least 32 pt under it.
  it.each([
    ["an iPhone with a Home button", 0, 98],
    ["an iPhone with Face ID", 34, 100],
  ])("keeps a page's last row clear of the slab on %s", (_name, safeArea, slabHeight) => {
    expect(seatSlabClearance(safeArea, 0)).toBeGreaterThan(slabHeight);
  });

  it("clears the keyboard when it stands taller than the slab", () => {
    expect(seatSlabClearance(0, 300)).toBeGreaterThan(300);
  });
});
