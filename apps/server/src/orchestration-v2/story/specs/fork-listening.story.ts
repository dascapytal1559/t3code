import { describe, it } from "@effect/vitest";
import { LISTENING_NOTE } from "@t3tools/contracts";

import { Provider, Story, Thread } from "../Story.ts";

/** Fork (0d99c17242): a message sent from voice mode tells the model its reply will be heard. */
describe("Fork: Voice-mode messages carry the listening note", () => {
  const story = Story.make({ name: "fork-listening" });
  const listening = { context: { version: 1, listening: true, records: [] } } as const;

  it.effect("a new turn from voice mode ends with the listening note", () => {
    const t1 = Thread.ref("listening-start");
    return story(
      Story.when(Thread.create(t1)),
      Story.when(Thread.send(t1, "How did the build go?", listening)),
      Story.turnStarts(t1, `How did the build go?\n\n${LISTENING_NOTE}`),
    );
  });

  it.effect("a steer from voice mode ends with the listening note", () => {
    const t1 = Thread.ref("listening-steer");
    return story(
      Story.runningTurn(t1, "first"),
      Story.when(Thread.steer(t1, "And the tests?", listening)),
      Story.call(Provider.steerTurn, { threadId: t1, text: `And the tests?\n\n${LISTENING_NOTE}` }),
      Story.succeed(Provider.steerTurn),
    );
  });
});
