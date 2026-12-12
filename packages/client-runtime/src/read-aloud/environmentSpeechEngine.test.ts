// oxlint-disable effecttsgo/global-timers -- Reading aloud runs in web and native clients, outside an Effect runtime.
import { EnvironmentId, ThreadId, type ScopedThreadRef } from "@t3tools/contracts";
import { describe, expect, it, vi } from "vite-plus/test";

import {
  createEnvironmentSpeechEngine,
  splitForSpeech,
  timedVoiceRequest,
  type ClipPlayer,
} from "./environmentSpeechEngine.ts";
import type { SpeechEngine, SpeechEvent, SpeechUtterance } from "./speechEngine.ts";
import type { ChosenVoice } from "./voices.ts";

const MAC = EnvironmentId.make("environment-mac");
const TEXT = "First one. Second one. Third one.\nA new paragraph here.";

describe("splitForSpeech", () => {
  it("starts with one sentence, then gathers the next ones, pausing at a paragraph", () => {
    expect(splitForSpeech(TEXT)).toEqual([
      { start: 0, text: "First one. " },
      { start: 11, text: "Second one. Third one.\n" },
      { start: 34, text: "A new paragraph here." },
    ]);
  });

  it("covers the text exactly, each piece starting where it sits in the text", () => {
    const pieces = splitForSpeech(TEXT);
    expect(pieces.map((piece) => piece.text).join("")).toBe(TEXT);
    for (const piece of pieces) expect(TEXT.slice(piece.start)).toMatch(piece.text);
  });

  it("stops gathering at a comfortable length", () => {
    const sentence = "This sentence is about fifty characters in length. ";
    const pieces = splitForSpeech(sentence.repeat(12));
    expect(pieces[0]!.text).toBe(sentence);
    expect(pieces.length).toBeGreaterThan(3);
    for (const piece of pieces) expect(piece.text.length).toBeLessThanOrEqual(240);
  });

  it("cuts a long run with no sentence end at a space", () => {
    const pieces = splitForSpeech("word ".repeat(400));
    expect(pieces.length).toBeGreaterThan(2);
    for (const piece of pieces) {
      expect(piece.text.length).toBeLessThanOrEqual(600);
      expect(piece.text.endsWith(" ")).toBe(true);
    }
  });

  it("has nothing to say for blank text", () => {
    expect(splitForSpeech(" \n ")).toEqual([]);
  });

  it("never ends a piece on a cue, which would then shape nothing", () => {
    const texts = (text: string) => splitForSpeech(text).map((piece) => piece.text);
    expect(texts("Logged. [softly]\nNow rest.")).toEqual(["Logged. ", "[softly]\nNow rest."]);
    expect(texts("[sighs]... Tests failed. Again.")).toEqual([
      "[sighs]... Tests failed. ",
      "Again.",
    ]);
    expect(texts("[laughs]! Right. And then.")).toEqual(["[laughs]! Right. ", "And then."]);
    // The 600-character cut would land on the space right after the cue.
    const run = `${"word ".repeat(118)}[softly] ${"x".repeat(40)} end.`;
    for (const piece of splitForSpeech(run)) expect(piece.text).not.toMatch(/\]\s*$/);
  });

  it("keeps a pause before a lowercase word inside its sentence", () => {
    expect(splitForSpeech("Well... the build failed. Sorry.").map((piece) => piece.text)).toEqual([
      "Well... the build failed. ",
      "Sorry.",
    ]);
    expect(splitForSpeech("Hmm… No.").map((piece) => piece.text)).toEqual(["Hmm… ", "No."]);
  });
});

function harness(options: { readonly voiced?: boolean } = {}) {
  const log: string[] = [];
  const events: SpeechEvent[] = [];
  const clipListeners = new Set<Parameters<ClipPlayer["subscribe"]>[0]>();
  const phoneListeners = new Set<(event: SpeechEvent) => void>();
  const requests: Array<
    { readonly text: string; readonly signal: AbortSignal } & PromiseWithResolvers<Uint8Array>
  > = [];
  const speakers: Array<ScopedThreadRef | null> = [];
  const phoneUtterances: SpeechUtterance[] = [];
  const phone: SpeechEngine = {
    speak: async (utterance) => {
      phoneUtterances.push(utterance);
      log.push(`phone speaks ${utterance.id}: ${utterance.text}`);
    },
    stop: async () => void log.push("phone stops"),
    subscribe: (listener) => {
      phoneListeners.add(listener);
      return () => phoneListeners.delete(listener);
    },
  };
  const engine = createEnvironmentSpeechEngine({
    player: {
      enqueue: async (id, data, rate) => void log.push(`queue ${id} (${data.length}) x${rate}`),
      stop: async () => void log.push("clips stop"),
      subscribe: (listener) => {
        clipListeners.add(listener);
        return () => clipListeners.delete(listener);
      },
    },
    fallback: phone,
    request: ({ agent }) => {
      speakers.push(agent);
      return options.voiced === false
        ? null
        : (text, signal) => {
            const request = { text, signal, ...Promise.withResolvers<Uint8Array>() };
            requests.push(request);
            return request.promise;
          };
    },
    rate: () => 1.15,
  });
  engine.subscribe((event) => events.push(event));
  return {
    engine,
    log,
    events,
    requests,
    speakers,
    phoneUtterances,
    clip: (type: "start" | "finish" | "cancel" | "error", id: string) => {
      for (const listener of clipListeners) listener({ type, id });
    },
    phone: (event: SpeechEvent) => {
      for (const listener of phoneListeners) listener(event);
    },
    // oxlint-disable-next-line t3code/no-real-time-wait-in-tests -- a zero-delay macrotask boundary, not a wait for time
    settle: () => new Promise<void>((resolve) => setTimeout(resolve, 0)),
  };
}

const sound = (length = 3) => new Uint8Array(length).fill(1);

describe("the environment's voice", () => {
  it("asks for pieces ahead of the one playing and reports where the reading has got to", async () => {
    const h = harness();
    await h.engine.speak({ id: "m1", text: TEXT, environmentId: MAC, agent: null });
    expect(h.requests.map((request) => request.text)).toEqual([
      "First one. ",
      "Second one. Third one.\n",
    ]);
    h.requests[0]!.resolve(sound());
    await h.settle();
    expect(h.log).toEqual(["queue m1/0 (3) x1.15"]);
    expect(h.requests).toHaveLength(3);
    h.clip("start", "m1/0");
    h.requests[1]!.resolve(sound(4));
    h.requests[2]!.resolve(sound(5));
    await h.settle();
    h.clip("finish", "m1/0");
    h.clip("start", "m1/1");
    h.clip("finish", "m1/1");
    h.clip("start", "m1/2");
    expect(h.events).toEqual([
      { type: "progress", id: "m1", offset: 0 },
      { type: "progress", id: "m1", offset: 11 },
      { type: "progress", id: "m1", offset: 34 },
    ]);
    h.clip("finish", "m1/2");
    expect(h.events.at(-1)).toEqual({ type: "finished", id: "m1" });
    expect(h.log).toEqual([
      "queue m1/0 (3) x1.15",
      "queue m1/1 (4) x1.15",
      "queue m1/2 (5) x1.15",
      "clips stop",
    ]);
  });

  it("holds only a few clips ready behind the one playing", async () => {
    const h = harness();
    const text = Array.from({ length: 12 }, (_, index) => `Paragraph ${index}.`).join("\n");
    await h.engine.speak({ id: "m1", text, environmentId: MAC, agent: null });
    for (let turn = 0; turn < 12; turn += 1) {
      for (const request of h.requests) request.resolve(sound());
      await h.settle();
    }
    expect(h.log).toHaveLength(4);
    h.clip("start", "m1/0");
    h.clip("finish", "m1/0");
    await h.settle();
    for (const request of h.requests) request.resolve(sound());
    await h.settle();
    expect(h.log).toHaveLength(5);
  });

  it("skips a piece with nothing to say", async () => {
    const h = harness();
    await h.engine.speak({ id: "m1", text: "One.\n***\nTwo.", environmentId: MAC, agent: null });
    h.requests[0]!.resolve(sound());
    h.requests[1]!.resolve(new Uint8Array());
    await h.settle();
    h.requests[2]!.resolve(sound());
    await h.settle();
    expect(h.log).toEqual(["queue m1/0 (3) x1.15", "queue m1/2 (3) x1.15"]);
  });

  it("stops at once, forgets what was on its way and says so", async () => {
    const h = harness();
    await h.engine.speak({ id: "m1", text: TEXT, environmentId: MAC, agent: null });
    h.requests[0]!.resolve(sound());
    await h.settle();
    h.clip("start", "m1/0");
    expect(h.requests[1]!.signal.aborted).toBe(false);
    await h.engine.stop();
    expect(h.requests[1]!.signal.aborted).toBe(true);
    h.clip("cancel", "m1/0");
    h.requests[1]!.resolve(sound());
    await h.settle();
    expect(h.log).toEqual(["queue m1/0 (3) x1.15", "clips stop"]);
    expect(h.events.at(-1)).toEqual({ type: "stopped", id: "m1", replaced: false });
  });

  it("replaces what is being said when asked to say something else", async () => {
    const h = harness();
    await h.engine.speak({ id: "m1", text: "One.", environmentId: MAC, agent: null });
    await h.engine.speak({ id: "m2", text: "Two.", environmentId: MAC, agent: null });
    expect(h.requests.map((request) => request.signal.aborted)).toEqual([true, false]);
    h.requests[0]!.resolve(sound());
    h.requests[1]!.resolve(sound(7));
    await h.settle();
    expect(h.log).toEqual(["clips stop", "queue m2/0 (7) x1.15"]);
    expect(h.events).toEqual([{ type: "stopped", id: "m1", replaced: true }]);
  });
});

describe("the phone's voice as the fallback", () => {
  it("reads the whole message when the environment has no voice to offer", async () => {
    const h = harness({ voiced: false });
    await h.engine.speak({ id: "m1", text: TEXT, environmentId: MAC, agent: null });
    expect(h.log).toEqual([`phone speaks m1~phone: ${TEXT}`]);
    h.phone({ type: "progress", id: "m1~phone", offset: 11 });
    h.phone({ type: "finished", id: "m1~phone" });
    expect(h.events).toEqual([
      { type: "progress", id: "m1", offset: 11 },
      { type: "finished", id: "m1" },
    ]);
  });

  it("hands the phone's voice the message with no cues, which it would read out", async () => {
    const h = harness();
    const text = "[softly] Now, listen. Logged... [laughs] and splendid.";
    await h.engine.speak({ id: "m1", text, environmentId: MAC, agent: null });
    h.requests[0]!.reject(new Error("ElevenLabs is out of credits"));
    await h.settle();
    expect(h.log).toEqual(["phone speaks m1~phone: Now, listen. Logged... and splendid."]);
  });

  it("reads the whole message when the first piece cannot be fetched", async () => {
    const h = harness();
    await h.engine.speak({ id: "m1", text: TEXT, environmentId: MAC, agent: null });
    h.requests[0]!.reject(new Error("unreachable"));
    await h.settle();
    expect(h.log).toEqual([`phone speaks m1~phone: ${TEXT}`]);
  });

  it("lets the clips already made play out, then reads on from the piece that failed", async () => {
    const h = harness();
    await h.engine.speak({ id: "m1", text: TEXT, environmentId: MAC, agent: null });
    h.requests[0]!.resolve(sound());
    await h.settle();
    h.clip("start", "m1/0");
    h.requests[1]!.reject(new Error("the connection dropped"));
    await h.settle();
    expect(h.requests[2]!.signal.aborted).toBe(true);
    expect(h.log).toEqual(["queue m1/0 (3) x1.15"]);
    h.clip("finish", "m1/0");
    await h.settle();
    expect(h.log.at(-1)).toBe(`phone speaks m1~phone: ${TEXT.slice(11)}`);
    h.phone({ type: "progress", id: "m1~phone", offset: 12 });
    h.phone({ type: "finished", id: "m1~phone" });
    expect(h.events.slice(-2)).toEqual([
      { type: "progress", id: "m1", offset: 23 },
      { type: "finished", id: "m1" },
    ]);
  });

  it("stops the phone's voice when it is the one speaking", async () => {
    const h = harness({ voiced: false });
    await h.engine.speak({ id: "m1", text: TEXT, environmentId: MAC, agent: null });
    await h.engine.stop();
    h.phone({ type: "stopped", id: "m1~phone", replaced: false });
    expect(h.log.at(-1)).toBe("phone stops");
    expect(h.events).toEqual([{ type: "stopped", id: "m1", replaced: false }]);
  });

  it("asks for the agent's voice, and the phone reads on in that same agent's voice", async () => {
    const h = harness();
    const agent = { environmentId: MAC, threadId: ThreadId.make("thread-firstmate") };
    await h.engine.speak({ id: "m1", text: TEXT, environmentId: MAC, agent });
    expect(h.speakers).toEqual([agent]);
    h.requests[0]!.reject(new Error("offline"));
    await h.settle();
    expect(h.phoneUtterances).toEqual([{ id: "m1~phone", text: TEXT, environmentId: MAC, agent }]);
  });

  it("reads with the phone's voice when the text came from no environment", async () => {
    const h = harness();
    await h.engine.speak({ id: "preview", text: "Hello.", environmentId: null, agent: null });
    expect(h.requests).toHaveLength(0);
    expect(h.log).toEqual(["phone speaks preview~phone: Hello."]);
  });
});

describe("asking for a piece in time", () => {
  const chosen = (madeLocally: boolean): ChosenVoice => ({
    id: "voice",
    reads: {
      id: "voice",
      name: "Voice",
      locale: "en",
      description: "",
      ...(madeLocally && { madeLocally: true }),
    },
  });

  it("gives a locally made voice time to load and waits for the piece ahead; others get ten seconds", async () => {
    vi.useFakeTimers();
    try {
      const said: Array<PromiseWithResolvers<Uint8Array>> = [];
      const say = () => {
        const sound = Promise.withResolvers<Uint8Array>();
        said.push(sound);
        return sound.promise;
      };
      const wanted = new AbortController().signal;
      const local = timedVoiceRequest(async () => chosen(true), say);
      const first = local("A".repeat(100), wanted);
      const second = local("B".repeat(100), wanted);
      let secondSettled = false;
      second.catch(() => {}).finally(() => (secondSettled = true));
      await vi.advanceTimersByTimeAsync(0);
      expect(said).toHaveLength(1);
      await vi.advanceTimersByTimeAsync(24_000);
      said[0]!.resolve(sound());
      await expect(first).resolves.toEqual(sound());
      expect(said).toHaveLength(2);
      // The second piece's deadline starts once the piece ahead of it is done.
      await vi.advanceTimersByTimeAsync(24_999);
      expect(secondSettled).toBe(false);
      await vi.advanceTimersByTimeAsync(2);
      await expect(second).rejects.toThrow("took too long");

      const cloud = timedVoiceRequest(async () => chosen(false), say);
      const third = cloud("C.", wanted);
      third.catch(() => {});
      void cloud("D.", wanted).catch(() => {});
      await vi.advanceTimersByTimeAsync(0);
      expect(said).toHaveLength(4);
      await vi.advanceTimersByTimeAsync(10_001);
      await expect(third).rejects.toThrow("took too long");
    } finally {
      vi.useRealTimers();
    }
  });

  it("aborts a piece on its way, or waiting for the one ahead, once the reading no longer wants it", async () => {
    const signals: AbortSignal[] = [];
    const ahead = Promise.withResolvers<Uint8Array>();
    const say = (_text: string, _voiceId: string | undefined, signal: AbortSignal) => {
      signals.push(signal);
      return signals.length === 1 ? ahead.promise : new Promise<Uint8Array>(() => {});
    };
    const unwanted = new AbortController();
    const local = timedVoiceRequest(async () => chosen(true), say);
    const first = local("First.", unwanted.signal);
    const second = local("Second.", unwanted.signal);
    first.catch(() => {});
    second.catch(() => {});
    // oxlint-disable-next-line t3code/no-real-time-wait-in-tests -- a zero-delay macrotask boundary, not a wait for time
    await new Promise<void>((resolve) => setTimeout(resolve, 0));
    expect(signals).toHaveLength(1);
    unwanted.abort(new Error("stopped"));
    await expect(first).rejects.toThrow("stopped");
    await expect(second).rejects.toThrow("stopped");
    expect(signals).toHaveLength(1);
    expect(signals[0]!.aborted).toBe(true);
  });
});
