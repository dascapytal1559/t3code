import { describe, expect, it } from "vite-plus/test";

import type { AppBarMenuItem } from "../../components/ui/AppBar.types";
import { bottomNavSelectedSeat, phoneThreadMenuItems } from "./phone-thread-menu";

const noop = () => undefined;

function ids(items: ReadonlyArray<AppBarMenuItem>): string[] {
  return items.flatMap((item) => ("items" in item ? [item.id, ...ids(item.items)] : [item.id]));
}

describe("bottomNavSelectedSeat", () => {
  it("selects Settings and Usage by their own seats", () => {
    expect(bottomNavSelectedSeat("settings", ["a"])).toBe("settings");
    expect(bottomNavSelectedSeat("usage", ["a"])).toBe("usage");
  });

  it("selects a seated agent's thread and nothing for any other page", () => {
    expect(bottomNavSelectedSeat({ threadKey: "a" }, ["a", "b"])).toEqual({ threadKey: "a" });
    // The nav has no More seat any longer, so a thread without a seat selects none.
    expect(bottomNavSelectedSeat({ threadKey: "c" }, ["a", "b"])).toBeNull();
    expect(bottomNavSelectedSeat(null, ["a"])).toBeNull();
  });
});

describe("phoneThreadMenuItems", () => {
  it("keeps everything the nav's More offered", () => {
    const items = phoneThreadMenuItems({
      endVoiceMode: { title: "End voice mode", subtitle: "Albert", onPress: noop },
      tools: [
        { id: "files", title: "Files", onPress: noop },
        { id: "terminal", title: "Terminal", items: [] },
      ],
      unpin: { title: "Unpin", onPress: noop },
      workers: { title: "Workers", onPress: noop },
      agents: [{ key: "env:third", title: "Third", selected: true, onPress: noop }],
    });

    expect(ids(items)).toEqual([
      "end-voice-mode",
      "thread",
      "files",
      "terminal",
      "unpin",
      "places",
      "workers",
      "agent:env:third",
    ]);
  });

  it("always offers Workers, even on a thread with no tools", () => {
    const items = phoneThreadMenuItems({
      endVoiceMode: null,
      tools: [],
      unpin: null,
      workers: { title: "Workers", onPress: noop },
      agents: [],
    });

    expect(ids(items)).toEqual(["places", "workers"]);
  });
});
