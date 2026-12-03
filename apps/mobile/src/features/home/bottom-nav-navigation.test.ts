import { describe, expect, it } from "vite-plus/test";

import { bottomNavThreadState } from "./bottom-nav-navigation";

const albert = { environmentId: "env", threadId: "albert" };
const home = { key: "Home-1", name: "Home" };
const firstMate = {
  key: "Thread-1",
  name: "Thread",
  params: { environmentId: "env", threadId: "first-mate" },
};

function open(
  routes: ReadonlyArray<{ readonly key: string; readonly name: string; readonly params?: object }>,
  rememberedKey?: string,
) {
  return bottomNavThreadState({ key: "root", index: routes.length - 1, routes }, albert, {
    rememberedKey,
    newKey: () => "Thread-new",
  });
}

describe("bottomNavThreadState", () => {
  it("shows the thread in place of the open one, under its key", () => {
    const next = open([home, firstMate], "Thread-old");

    expect(next.threadKey).toBe("Thread-1");
    expect(next.state).toEqual({
      key: "root",
      index: 1,
      routes: [home, { key: "Thread-1", name: "Thread", params: albert }],
    });
  });

  it("opens over a list or Settings under the key of the thread shown last", () => {
    expect(open([home], "Thread-old").state.routes).toEqual([
      home,
      { key: "Thread-old", name: "Thread", params: albert },
    ]);
    expect(
      open([home, { key: "Settings-1", name: "Settings" }], "Thread-old").state.routes,
    ).toEqual([home, { key: "Thread-old", name: "Thread", params: albert }]);
  });

  it("makes a key when no thread was shown yet", () => {
    const next = open([home]);

    expect(next.threadKey).toBe("Thread-new");
    expect(next.state.routes.at(-1)).toEqual({ key: "Thread-new", name: "Thread", params: albert });
  });

  it("keeps an open sheet on top", () => {
    const sheet = { key: "GitOverview-1", name: "GitOverview" };
    const next = open([home, firstMate, sheet]);

    expect(next.state.index).toBe(2);
    expect(next.state.routes).toEqual([
      home,
      { key: "Thread-1", name: "Thread", params: albert },
      sheet,
    ]);
  });

  it("drops routes past the focused one", () => {
    const next = bottomNavThreadState(
      { key: "root", index: 0, routes: [home, firstMate] },
      albert,
      { rememberedKey: undefined, newKey: () => "Thread-new" },
    );

    expect(next.state.routes).toEqual([
      home,
      { key: "Thread-new", name: "Thread", params: albert },
    ]);
  });
});
