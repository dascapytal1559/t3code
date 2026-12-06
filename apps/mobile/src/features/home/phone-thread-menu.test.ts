import { describe, expect, it } from "vite-plus/test";

import type { AppBarMenuItem } from "../../components/ui/AppBar.types";
import {
  bottomNavSelectedSeat,
  bottomNavShowsWorkersSeat,
  phoneThreadMenuItems,
} from "./phone-thread-menu";

const noop = () => undefined;

function ids(items: ReadonlyArray<AppBarMenuItem>): string[] {
  return items.flatMap((item) => ("items" in item ? [item.id, ...ids(item.items)] : [item.id]));
}

describe("bottomNavSelectedSeat", () => {
  it("selects Settings, Usage and Workers by their own seats", () => {
    expect(bottomNavSelectedSeat("settings", ["a"])).toBe("settings");
    expect(bottomNavSelectedSeat("usage", ["a"])).toBe("usage");
    expect(bottomNavSelectedSeat("workers", [])).toBe("workers");
  });

  it("selects a seated agent's thread and nothing for any other page", () => {
    expect(bottomNavSelectedSeat({ threadKey: "a" }, ["a", "b"])).toEqual({ threadKey: "a" });
    // The nav has no More seat any longer, so a thread without a seat selects none.
    expect(bottomNavSelectedSeat({ threadKey: "c" }, ["a", "b"])).toBeNull();
    expect(bottomNavSelectedSeat(null, ["a"])).toBeNull();
  });
});

describe("bottomNavShowsWorkersSeat", () => {
  it("fills an empty agent seat with Workers, so Workers stays reachable without pinned agents", () => {
    expect(bottomNavShowsWorkersSeat(0)).toBe(true);
    expect(bottomNavShowsWorkersSeat(1)).toBe(true);
  });

  it("leaves Workers to the thread's options menu once both agent seats are taken", () => {
    expect(bottomNavShowsWorkersSeat(2)).toBe(false);
    expect(bottomNavShowsWorkersSeat(5)).toBe(false);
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
      phoneAlert: { title: "Alert my phone", on: true, onPress: noop },
      workers: { title: "Workers", onPress: noop },
      agents: [{ key: "env:third", title: "Third", selected: true, onPress: noop }],
    });

    expect(ids(items)).toEqual([
      "end-voice-mode",
      "thread",
      "files",
      "terminal",
      "phone-alert",
      "unpin",
      "places",
      "workers",
      "agent:env:third",
    ]);
  });

  it("offers Workers on a thread with no tools", () => {
    const items = phoneThreadMenuItems({
      endVoiceMode: null,
      tools: [],
      unpin: null,
      phoneAlert: null,
      workers: { title: "Workers", onPress: noop },
      agents: [],
    });

    expect(ids(items)).toEqual(["places", "workers"]);
  });

  it("leaves Workers out of a coordinator's menu, whose bar mini-map opens them", () => {
    const items = phoneThreadMenuItems({
      endVoiceMode: null,
      tools: [{ id: "files", title: "Files", onPress: noop }],
      unpin: { title: "Unpin", onPress: noop },
      phoneAlert: null,
      workers: null,
      agents: [{ key: "env:third", title: "Third", selected: false, onPress: noop }],
    });

    expect(ids(items)).toEqual(["thread", "files", "unpin", "places", "agent:env:third"]);
  });

  it("drops the places group when it has nothing in it", () => {
    const items = phoneThreadMenuItems({
      endVoiceMode: null,
      tools: [{ id: "files", title: "Files", onPress: noop }],
      unpin: null,
      phoneAlert: null,
      workers: null,
      agents: [],
    });

    expect(ids(items)).toEqual(["thread", "files"]);
  });
});
