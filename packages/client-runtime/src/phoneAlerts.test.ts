import { ThreadId } from "@t3tools/contracts";
import { expect, it } from "vite-plus/test";

import { threadPhoneAlertsSwitch } from "./phoneAlerts.ts";

const albert = ThreadId.make("thread-albert");

it("keeps the switch on an unpinned thread that still alerts, so it can be turned off", () => {
  expect(
    threadPhoneAlertsSwitch({ pinnedAgent: false, threadId: albert, markedThreadIds: [albert] }),
  ).toBe(true);
  expect(
    threadPhoneAlertsSwitch({ pinnedAgent: false, threadId: albert, markedThreadIds: [] }),
  ).toBeNull();
  expect(
    threadPhoneAlertsSwitch({ pinnedAgent: true, threadId: albert, markedThreadIds: [] }),
  ).toBe(false);
  expect(
    threadPhoneAlertsSwitch({ pinnedAgent: true, threadId: albert, markedThreadIds: undefined }),
  ).toBeNull();
});
