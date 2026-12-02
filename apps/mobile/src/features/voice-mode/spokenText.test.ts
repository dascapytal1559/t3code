import type { PreparedConnection } from "@t3tools/client-runtime/connection";
import { describe, expect, it } from "vite-plus/test";

import { benefitsFromRewrite, prepareSpokenText } from "./spokenText";

const connection = {} as PreparedConnection;
const LIST = "Results:\n\n- **lint** passed\n- tests passed";

describe("prepareSpokenText", () => {
  it("cleans a message up on the phone when rewording is off", async () => {
    const spoken = await prepareSpokenText(LIST, {
      rewriteConnection: () => null,
      rewrite: () => Promise.reject(new Error("not asked")),
    });
    expect(spoken).toBe("Results:\nlint passed.\ntests passed.");
  });

  it("says the environment's rewording, with any markdown it left behind stripped", async () => {
    const spoken = await prepareSpokenText(LIST, {
      rewriteConnection: () => connection,
      rewrite: async (_, markdown) => `**Lint and tests passed** (${markdown.length} characters).`,
    });
    expect(spoken).toBe(`Lint and tests passed (${LIST.length} characters).`);
  });

  it.each([
    { name: "fails", rewrite: () => Promise.reject(new Error("offline")) },
    { name: "comes back empty", rewrite: async () => "  " },
  ])("falls back to the phone's version when rewording $name", async ({ rewrite }) => {
    const spoken = await prepareSpokenText(LIST, { rewriteConnection: () => connection, rewrite });
    expect(spoken).toBe("Results:\nlint passed.\ntests passed.");
  });

  it("leaves short plain prose alone", async () => {
    let asked = false;
    await prepareSpokenText("All done, nothing to report.", {
      rewriteConnection: () => {
        asked = true;
        return connection;
      },
      rewrite: async () => "reworded",
    });
    expect(asked).toBe(false);
    expect(benefitsFromRewrite("```sh\nvp check\n```")).toBe(true);
    expect(benefitsFromRewrite("word ".repeat(80))).toBe(true);
  });
});
