import type { PreparedConnection } from "@t3tools/client-runtime/connection";
import { describe, expect, it, vi } from "vite-plus/test";

import { benefitsFromRewrite, prepareSpokenText, type SpokenTextDependencies } from "./spokenText";

const connection = {} as PreparedConnection;
const LIST = "Results:\n\n- **lint** passed\n- tests passed";

const dependencies = (overrides: Partial<SpokenTextDependencies>): SpokenTextDependencies => ({
  rewriteEnabled: () => true,
  performer: async () => null,
  rewriteConnection: () => connection,
  rewrite: () => Promise.reject(new Error("not asked")),
  ...overrides,
});

describe("prepareSpokenText", () => {
  it.each(["Captain, shipshape.", " captain, Shipshape\n"])(
    "says nothing for the no-op reply %j, not even asking which voice or what rewording",
    async (reply) => {
      const asked = vi.fn();
      const spoken = await prepareSpokenText(
        reply,
        dependencies({
          performer: async () => {
            asked();
            return "voice";
          },
          rewriteConnection: () => {
            asked();
            return connection;
          },
          rewrite: async () => {
            asked();
            return "Shipshape.";
          },
        }),
      );
      expect(spoken).toBe("");
      expect(asked).not.toHaveBeenCalled();
    },
  );

  it("still reads a longer reply that contains the no-op phrase", async () => {
    const spoken = await prepareSpokenText(
      "Captain, shipshape. The build is green, too.",
      dependencies({ rewriteEnabled: () => false }),
    );
    expect(spoken).toBe("Captain, shipshape. The build is green, too.");
  });

  it("cleans a message up on the phone when rewording is off", async () => {
    const spoken = await prepareSpokenText(LIST, dependencies({ rewriteEnabled: () => false }));
    expect(spoken).toBe("Results:\nlint passed.\ntests passed.");
  });

  it("says the environment's rewording, with any markdown it left behind stripped", async () => {
    const spoken = await prepareSpokenText(
      LIST,
      dependencies({
        rewrite: async (_, markdown) =>
          `**Lint and tests passed** (${markdown.length} characters).`,
      }),
    );
    expect(spoken).toBe(`Lint and tests passed (${LIST.length} characters).`);
  });

  it.each([
    { name: "fails", rewrite: () => Promise.reject(new Error("offline")) },
    { name: "comes back empty", rewrite: async () => "  " },
  ])("falls back to the phone's version when rewording $name", async ({ rewrite }) => {
    const spoken = await prepareSpokenText(LIST, dependencies({ rewrite }));
    expect(spoken).toBe("Results:\nlint passed.\ntests passed.");
  });

  it("leaves short plain prose alone", async () => {
    let asked = false;
    await prepareSpokenText(
      "All done, nothing to report.",
      dependencies({
        rewriteConnection: () => {
          asked = true;
          return connection;
        },
        rewrite: async () => "reworded",
      }),
    );
    expect(asked).toBe(false);
    expect(benefitsFromRewrite("```sh\nvp check\n```")).toBe(true);
    expect(benefitsFromRewrite("word ".repeat(80))).toBe(true);
  });

  it("rewords even a short message for a voice that performs cues, keeping them", async () => {
    const asked: Array<string | undefined> = [];
    const spoken = await prepareSpokenText(
      "Well done, sir.",
      dependencies({
        rewriteEnabled: () => false,
        performer: async () => "warm-london",
        rewrite: async (_, __, voiceId) => {
          asked.push(voiceId);
          return "[laughs] Well DONE, sir...";
        },
      }),
    );
    expect(asked).toEqual(["warm-london"]);
    expect(spoken).toBe("[laughs] Well DONE, sir...");
  });

  it("reads a performer's message plainly once its rewording is five seconds late", async () => {
    vi.useFakeTimers();
    try {
      const spoken = prepareSpokenText(
        "**Logged.**",
        dependencies({
          performer: async () => "warm-london",
          rewrite: (_, __, ___, signal) =>
            new Promise((_resolve, reject) =>
              signal.addEventListener("abort", () => reject(new Error("aborted"))),
            ),
        }),
      );
      await vi.advanceTimersByTimeAsync(5_000);
      expect(await spoken).toBe("Logged.");
    } finally {
      vi.useRealTimers();
    }
  });

  it("reads plainly when finding out which voice reads takes past five seconds", async () => {
    vi.useFakeTimers();
    try {
      let asked = false;
      const spoken = prepareSpokenText(
        "**Logged.**",
        dependencies({
          rewriteEnabled: () => false,
          performer: () => new Promise<string | null>(() => {}),
          rewrite: async () => {
            asked = true;
            return "reworded";
          },
        }),
      );
      await vi.advanceTimersByTimeAsync(5_000);
      expect(await spoken).toBe("Logged.");
      expect(asked).toBe(false);
    } finally {
      vi.useRealTimers();
    }
  });

  it("counts a performer's five seconds from the start, the voice lookup included", async () => {
    vi.useFakeTimers();
    try {
      const performer = Promise.withResolvers<string | null>();
      const spoken = prepareSpokenText(
        "**Logged.**",
        dependencies({
          performer: () => performer.promise,
          rewrite: (_, __, ___, signal) =>
            new Promise((_resolve, reject) =>
              signal.addEventListener("abort", () => reject(new Error("aborted"))),
            ),
        }),
      );
      await vi.advanceTimersByTimeAsync(4_000);
      performer.resolve("warm-london");
      await vi.advanceTimersByTimeAsync(1_000);
      expect(await spoken).toBe("Logged.");
    } finally {
      vi.useRealTimers();
    }
  });
});
