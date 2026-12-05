import { describe, expect, it, vi } from "vite-plus/test";

import type { SpeechEvent } from "./speechEngine";
import {
  headphonePressesBlocked,
  VoiceModeSession,
  withMutableCues,
  type ReplyRecorderEvent,
  type VoiceModeSignal,
  type VoiceModeView,
} from "./voiceModeSession";

const A = "First sentence of A. Second sentence of A. Third.";
const ACTION_BUTTON_WINDOW = 2000;

function emitter<T>() {
  const listeners = new Set<(value: T) => void>();
  return {
    emit: (value: T) => {
      for (const listener of listeners) listener(value);
    },
    subscribe: (listener: (value: T) => void) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
  };
}

async function harness(
  options: {
    readonly draft?: string;
    readonly sends?: boolean;
    readonly announce?: boolean;
    /** Starts with the cues muted, and makes any cue that does play last until released. */
    readonly muted?: boolean;
  } = {},
) {
  const log: string[] = [];
  const views: VoiceModeView[] = [];
  const speech = emitter<SpeechEvent>();
  const signals = emitter<VoiceModeSignal>();
  const recorder = emitter<ReplyRecorderEvent>();
  const box = emitter<void>();
  const preparing = new Map<string, PromiseWithResolvers<string>>();
  let draft = options.draft ?? "";
  let cue: { readonly started: PromiseWithResolvers<void>; readonly ended: Promise<void> } | null =
    null;
  let claim: Promise<void> | null = null;
  let muted = options.muted ?? false;
  let clock = 0;
  if (muted) cue = { started: Promise.withResolvers<void>(), ended: new Promise<void>(() => {}) };
  const session = new VoiceModeSession({
    speech: {
      speak: async ({ id, text }) => void log.push(`speak ${id}: ${text}`),
      stop: async () => void log.push("stop speech"),
      subscribe: speech.subscribe,
    },
    audio: withMutableCues(
      {
        start: async () => {
          log.push("claim audio");
          await claim;
        },
        stop: async () => void log.push("release audio"),
        playCue: (name) => {
          log.push(`cue ${name}`);
          cue?.started.resolve();
          return cue?.ended ?? Promise.resolve();
        },
        setNowPlaying: () => {},
        output: async () => ({ name: "Test Pods", headphones: true }),
        subscribe: signals.subscribe,
      },
      () => muted,
    ),
    recorder: {
      start: () => void log.push("open microphone"),
      finish: () => void log.push("close microphone"),
      cancel: () => void log.push("discard recording"),
      subscribe: recorder.subscribe,
    },
    replyBox: {
      read: () => draft,
      write: (text) => {
        draft = text;
        box.emit();
      },
      subscribe: box.subscribe,
    },
    send: async () => {
      log.push(`send: ${draft}`);
      if (options.sends === false) return false;
      draft = "";
      box.emit();
      return true;
    },
    prepare: (markdown) => preparing.get(markdown)?.promise ?? Promise.resolve(markdown),
    threadRef: null,
    actionButtonWindow: () => ACTION_BUTTON_WINDOW,
    onChange: (view) => views.push(view),
  });
  await session.start({ announce: options.announce });
  await session.whenIdle();
  const started = log.splice(0);
  return {
    session,
    log,
    started,
    views,
    draft: () => draft,
    type: (text: string) => {
      draft = text;
      box.emit();
    },
    remote: (command: "play" | "pause" | "toggle" | "next" | "previous") =>
      signals.emit({ type: "remote", command }),
    /** A press of the Action button, stamped with the test's own clock. */
    actionButton: () => signals.emit({ type: "actionButton", at: clock }),
    /** Moves the test's clock and the faked timers on, closing any window that falls due. */
    wait: (ms: number) => {
      clock += ms;
      vi.advanceTimersByTime(ms);
    },
    signal: signals.emit,
    speech: speech.emit,
    recorder: recorder.emit,
    /** Makes the next cue last until released. */
    holdCue: () => {
      const started = Promise.withResolvers<void>();
      const ended = Promise.withResolvers<void>();
      cue = { started, ended: ended.promise };
      return { started: started.promise, release: ended.resolve };
    },
    /** Makes the next claims of the sound wait until released. */
    holdClaim: () => {
      const held = Promise.withResolvers<void>();
      claim = held.promise;
      return () => {
        claim = null;
        held.resolve();
      };
    },
    setMuted: (value: boolean) => {
      muted = value;
    },
    releaseCues: () => {
      cue = null;
    },
    holdPreparing: (markdown: string) => {
      const held = Promise.withResolvers<string>();
      preparing.set(markdown, held);
      return held;
    },
    /** Runs the steps in order, letting each one's effects finish first. */
    run: async (...steps: ReadonlyArray<() => void>) => {
      for (const step of steps) {
        step();
        await session.whenIdle();
      }
    },
  };
}

type Harness = Awaited<ReturnType<typeof harness>>;

describe("VoiceModeSession", () => {
  it("answers a message with the headphone controls alone", async () => {
    const h = await harness();
    await h.run(
      () => h.session.receive("A", A),
      () => h.speech({ type: "progress", id: "A#1", offset: 30 }),
      () => h.remote("next"),
      () => h.recorder({ type: "started" }),
      () => h.remote("play"),
      () => h.recorder({ type: "transcribed", text: "Ship it." }),
      () => h.session.receive("B", "Message B."),
      () => h.remote("next"),
    );

    expect(h.log).toEqual([
      `speak A#1: ${A}`,
      "stop speech",
      "open microphone",
      "cue listen",
      "close microphone",
      "cue captured",
      "send: Ship it.",
      "cue sent",
      "speak B#2: Message B.",
    ]);
    expect(h.views.at(-1)).toMatchObject({
      status: "reading",
      readingId: "B",
      lastCommand: "next",
    });
  });

  it("takes the newest recording back out and resumes reading once the reply box is empty", async () => {
    const h = await harness();
    await h.run(
      () => h.session.receive("A", A),
      () => h.speech({ type: "progress", id: "A#1", offset: 30 }),
      () => h.remote("next"),
      () => h.recorder({ type: "started" }),
      () => h.remote("toggle"),
      () => h.recorder({ type: "transcribed", text: "One." }),
      () => h.remote("toggle"),
      () => h.recorder({ type: "started" }),
      () => h.remote("toggle"),
      () => h.recorder({ type: "transcribed", text: "One. Two." }),
      () => h.remote("previous"),
    );
    expect(h.draft()).toBe("One.");
    expect(h.views.at(-1)?.status).toBe("ready");

    h.log.length = 0;
    await h.run(() => h.remote("previous"));
    expect(h.draft()).toBe("");
    expect(h.log).toEqual(["cue discarded", "speak A#2: Second sentence of A. Third."]);
  });

  it("removes only the recording's words when the reply box was edited since", async () => {
    const h = await harness({ draft: "Typed." });
    await h.run(
      () => h.remote("next"),
      () => h.recorder({ type: "started" }),
      () => h.remote("toggle"),
      () => h.recorder({ type: "transcribed", text: "Typed. Spoken." }),
      () => h.type("Typed. Spoken. More typing."),
      () => h.remote("previous"),
    );
    expect(h.draft()).toBe("Typed. More typing.");
  });

  it("tells a Read aloud tap whether the reader took its message, so its spinner can end", async () => {
    const h = await harness();
    await expect(h.session.readNow("A", A)).resolves.toBe(true);
    await expect(h.session.readNow("E", "   ")).resolves.toBe(false);
    await h.run(
      () => h.remote("next"),
      () => h.recorder({ type: "started" }),
    );
    // A reply in progress keeps the floor.
    await expect(h.session.readNow("B", "Message B.")).resolves.toBe(false);
    expect(h.views.at(-1)?.readingId).not.toBe("B");
  });

  describe("a reply sent while the agent's new turn has no output yet", () => {
    /** A read and answered by voice: A is cut off mid-read, a reply is recorded and ready. */
    async function replyReady(options: { readonly interrupted: boolean }) {
      const h = await harness();
      await h.run(
        () => h.session.receive("A", A),
        () => h.speech({ type: "progress", id: "A#1", offset: 30 }),
        ...(options.interrupted ? [] : [() => h.speech({ type: "finished", id: "A#1" })]),
        () => h.remote("next"),
        () => h.recorder({ type: "started" }),
        () => h.remote("toggle"),
        () => h.recorder({ type: "transcribed", text: "Ship it." }),
      );
      h.log.length = 0;
      return h;
    }

    it("does not read the interrupted message again when the message box's own Send sends it", async () => {
      const h = await replyReady({ interrupted: true });
      // The composer's Send clears the reply box; voice mode never sees a send of its own.
      await h.run(() => h.type(""));
      expect(h.log).toEqual([]);
      expect(h.views.at(-1)?.status).toBe("waiting");
    });

    it("reads nothing again when the message had been read to the end", async () => {
      const h = await replyReady({ interrupted: false });
      await h.run(() => h.type(""));
      expect(h.log).toEqual([]);
    });

    it("reads nothing again when the send is voice mode's own, and reads the answer once it arrives", async () => {
      const h = await replyReady({ interrupted: true });
      await h.run(() => h.remote("next"));
      expect(h.log).toEqual(["send: Ship it.", "cue sent"]);
      await h.run(() => h.session.receive("B", "Message B."));
      expect(h.log.slice(2)).toEqual(["speak B#2: Message B."]);
    });

    it("keeps the interrupted message to be asked for again", async () => {
      const h = await replyReady({ interrupted: true });
      await h.run(
        () => h.type(""),
        () => h.remote("toggle"),
      );
      expect(h.log).toEqual([`speak A#2: ${A}`]);
    });
  });

  describe("with the action sounds muted", () => {
    /** A message read, answered by voice and sent, the next skipped and read again, then End. */
    async function answerAndEnd(muted: boolean) {
      const h = await harness({ muted });
      await h.run(
        () => h.session.receive("A", A),
        () => h.speech({ type: "progress", id: "A#1", offset: 30 }),
        () => h.remote("next"),
        () => h.recorder({ type: "started" }),
        () => h.remote("play"),
        () => h.recorder({ type: "transcribed", text: "Ship it." }),
        () => h.session.receive("B", "Message B."),
        () => h.remote("next"),
        () => h.remote("previous"),
        () => h.remote("toggle"),
      );
      await h.session.stop();
      return [...h.started, ...h.log];
    }

    it("does everything it does with them on, less the cues, and nothing waits on one", async () => {
      // A cue that did play while muted would never finish, and every later step would wait on it.
      const muted = await answerAndEnd(true);
      const sounding = await answerAndEnd(false);
      expect(sounding.filter((line) => line.startsWith("cue"))).toEqual([
        "cue on",
        "cue listen",
        "cue captured",
        "cue sent",
        "cue skipped",
        "cue off",
      ]);
      expect(muted).toEqual(sounding.filter((line) => !line.startsWith("cue")));
    });

    it("sounds again from the next cue once unmuted", async () => {
      const h = await harness({ muted: true });
      await h.run(() => h.remote("previous"));
      expect(h.log).toEqual([]);

      h.setMuted(false);
      h.releaseCues();
      await h.run(() => h.remote("previous"));
      expect(h.log).toEqual(["cue nothing"]);
    });
  });

  it("lets a cue finish before the next sound starts", async () => {
    const h = await harness();
    await h.run(() => h.session.receive("A", A));
    const cue = h.holdCue();
    await h.run(() => h.session.receive("B", "Message B."));
    h.remote("previous");
    await cue.started;
    expect(h.log.at(-1)).toBe("cue skipped");

    cue.release();
    await h.session.whenIdle();
    expect(h.log.at(-1)).toBe("speak B#2: Message B.");
  });

  it("reads messages in the order they arrived, however long each takes to prepare", async () => {
    const h = await harness();
    const slow = h.holdPreparing("slow");
    h.session.receive("A", "slow");
    h.session.receive("B", "Message B.");
    slow.resolve("Message A, rewritten.");
    await h.session.whenIdle();
    await h.run(() => h.speech({ type: "finished", id: "A#1" }));

    expect(h.log).toEqual(["speak A#1: Message A, rewritten.", "speak B#2: Message B."]);
  });

  it("keeps the reply and sounds the error when sending fails", async () => {
    const h = await harness({ draft: "Typed.", sends: false });
    await h.run(() => h.remote("previous"));
    expect(h.log).toEqual(["send: Typed.", "cue error"]);
    expect(h.views.at(-1)?.status).toBe("ready");
  });

  it("claims the sound again before speaking after something else in the app took it", async () => {
    const h = await harness();
    await h.run(
      () => h.session.receive("A", A),
      () => h.signal({ type: "taken" }),
      () => h.remote("play"),
    );
    expect(h.log).toEqual([`speak A#1: ${A}`, "stop speech", "claim audio", `speak A#2: ${A}`]);
  });

  it.each([
    {
      name: "opens no microphone",
      before: (_h: Harness) => {},
      ask: (h: Harness) => h.remote("next"),
    },
    {
      name: "reads nothing",
      before: (h: Harness) => h.session.receive("A", A),
      ask: (h: Harness) => h.signal({ type: "interruptionEnded", resume: true }),
    },
  ])("$name once stopped while the sound was being claimed back", async ({ before, ask }) => {
    const h = await harness();
    await h.run(
      () => h.signal({ type: "taken" }),
      () => before(h),
    );
    const release = h.holdClaim();
    ask(h);
    await Promise.resolve();
    expect(h.log).toEqual(["claim audio"]);
    const stopped = h.session.stop();
    release();
    await stopped;
    await h.session.whenIdle();
    expect(h.log).not.toContain("open microphone");
    expect(h.log.some((entry) => entry.startsWith("speak"))).toBe(false);
  });

  it("lets a voice preview play out, then picks the message it cut off back up before the next", async () => {
    const h = await harness();
    await h.run(
      () => h.session.receive("A", A),
      () => h.session.receive("B", "Message B."),
      () => h.speech({ type: "progress", id: "A#1", offset: 30 }),
      () => h.speech({ type: "stopped", id: "A#1", replaced: true }),
      () => h.speech({ type: "stopped", id: "preview", replaced: true }),
    );
    expect(h.log).toEqual([`speak A#1: ${A}`]);
    expect(h.views.at(-1)).toMatchObject({ readingId: "A", waiting: 1 });

    await h.run(
      () => h.speech({ type: "finished", id: "preview" }),
      () => h.speech({ type: "finished", id: "A#2" }),
    );
    expect(h.log).toEqual([
      `speak A#1: ${A}`,
      "speak A#2: Second sentence of A. Third.",
      "speak B#3: Message B.",
    ]);
  });

  it("reads on at once when something else silences the message being read", async () => {
    const h = await harness();
    await h.run(
      () => h.session.receive("A", A),
      () => h.speech({ type: "progress", id: "A#1", offset: 30 }),
      () => h.speech({ type: "stopped", id: "A#1", replaced: false }),
    );
    expect(h.log).toEqual([`speak A#1: ${A}`, "speak A#2: Second sentence of A. Third."]);
  });

  it("stops reading when the headphones leave and picks up when they return", async () => {
    const h = await harness();
    const speaker = { name: "Speaker", headphones: false };
    await h.run(
      () => h.session.receive("A", A),
      () => h.signal({ type: "outputLost", output: speaker }),
    );
    expect(h.views.at(-1)).toMatchObject({ status: "paused", output: speaker });

    await h.run(() =>
      h.signal({ type: "outputGained", output: { name: "Test Pods", headphones: true } }),
    );
    expect(h.views.at(-1)?.status).toBe("reading");
  });

  it("shows why a recording failed until the next gesture", async () => {
    const h = await harness();
    await h.run(
      () => h.remote("next"),
      () => h.recorder({ type: "failed", message: "Microphone access is required." }),
    );
    expect(h.log).toEqual(["open microphone", "cue error"]);
    expect(h.views.at(-1)?.problem).toBe("Microphone access is required.");

    await h.run(() => h.remote("toggle"));
    expect(h.views.at(-1)?.problem).toBeNull();
  });

  it("shows the microphone a recording uses, and publishes it only when it changes", async () => {
    const h = await harness();
    const builtIn = { port: "MicrophoneBuiltIn", highQuality: false };
    await h.run(() => h.signal({ type: "input", input: builtIn }));
    expect(h.views.at(-1)?.input).toEqual(builtIn);

    const published = h.views.length;
    await h.run(() => h.signal({ type: "input", input: { ...builtIn } }));
    expect(h.views).toHaveLength(published);

    await h.run(() => h.signal({ type: "input", input: null }));
    expect(h.views.at(-1)?.input).toBeNull();
  });

  it("numbers every control and mute change received, keeping the newest three", async () => {
    const h = await harness();
    await h.run(
      () => h.remote("pause"),
      () => h.signal({ type: "inputMute", muted: true }),
      () => h.signal({ type: "inputMute", muted: false }),
      () => h.remote("previous"),
    );
    expect(h.views.at(-1)?.received).toEqual([
      { count: 2, signal: "muted" },
      { count: 3, signal: "unmuted" },
      { count: 4, signal: "previous" },
    ]);
  });

  it("publishes once the voice is heard, and nothing for its later progress", async () => {
    const h = await harness();
    await h.run(() => h.session.receive("A", A));
    expect(h.views.at(-1)?.audible).toBe(false);
    await h.run(() => h.speech({ type: "progress", id: "A#1", offset: 0 }));
    expect(h.views.at(-1)?.audible).toBe(true);
    const published = h.views.length;
    await h.run(() => h.speech({ type: "progress", id: "A#1", offset: 12 }));
    expect(h.views).toHaveLength(published);
  });

  it("sounds off and lets go of everything when stopped", async () => {
    const h = await harness();
    await h.run(() => h.session.receive("A", A));
    h.log.length = 0;
    await h.session.stop();
    h.remote("toggle");
    expect(h.log).toEqual(["discard recording", "stop speech", "cue off", "release audio"]);
  });

  it("hands the sound to the next agent's session without the off and on sounds", async () => {
    const before = await harness();
    expect(before.started).toEqual(["claim audio", "cue on"]);
    await before.run(() => before.session.receive("A", A));
    before.log.length = 0;
    await before.session.stop({ handOver: true });
    expect(before.log).toEqual(["discard recording", "stop speech"]);
    const after = await harness({ announce: false });
    expect(after.started).toEqual(["claim audio"]);
  });
});

describe("the Action button", () => {
  /** Fakes the clock and timers for one test. */
  function fakeClock() {
    vi.useFakeTimers();
    return { [Symbol.dispose]: () => vi.useRealTimers() };
  }

  it("answers a message with presses alone, as the stem does: two to reply, one to keep, two to send", async () => {
    using _clock = fakeClock();
    const h = await harness();
    await h.run(
      () => h.session.receive("A", A),
      () => h.speech({ type: "progress", id: "A#1", offset: 30 }),
      () => h.actionButton(),
      () => h.wait(600),
      () => h.actionButton(),
    );
    // A third press would make it a skip, so the reply waits for the window.
    expect(h.log).toEqual([`speak A#1: ${A}`]);
    await h.run(
      () => h.wait(ACTION_BUTTON_WINDOW),
      () => h.recorder({ type: "started" }),
      () => h.actionButton(),
    );
    // Keeping the recording acts at once: two presses (send) and three (throw away) build on it.
    expect(h.log.at(-1)).toBe("cue captured");
    await h.run(
      () => h.wait(ACTION_BUTTON_WINDOW),
      () => h.recorder({ type: "transcribed", text: "Ship it." }),
      () => h.actionButton(),
      () => h.wait(600),
      () => h.actionButton(),
    );
    // A third press would take the recording back out, so the send waits for the window.
    expect(h.log.at(-1)).toBe("cue captured");
    await h.run(
      () => h.wait(ACTION_BUTTON_WINDOW),
      () => h.session.receive("B", "Message B."),
    );

    expect(h.log).toEqual([
      `speak A#1: ${A}`,
      "stop speech",
      "open microphone",
      "cue listen",
      "close microphone",
      "cue captured",
      "send: Ship it.",
      "cue sent",
      "speak B#2: Message B.",
    ]);
  });

  it("sends on two presses begun while recording, though the words land before the window closes", async () => {
    using _clock = fakeClock();
    const h = await harness();
    await h.run(
      () => h.remote("next"),
      () => h.recorder({ type: "started" }),
      () => h.actionButton(),
      () => h.wait(600),
      () => h.actionButton(),
      () => h.recorder({ type: "transcribed", text: "Ship it." }),
      () => h.wait(ACTION_BUTTON_WINDOW),
    );
    expect(h.log).toEqual([
      "open microphone",
      "cue listen",
      "close microphone",
      "cue captured",
      "send: Ship it.",
      "cue sent",
    ]);
  });

  it("neither sends nor opens the microphone on two presses begun while transcribing", async () => {
    using _clock = fakeClock();
    const h = await harness();
    await h.run(
      () => h.remote("next"),
      () => h.recorder({ type: "started" }),
      () => h.remote("toggle"),
      () => h.actionButton(),
      () => h.wait(600),
      () => h.recorder({ type: "transcribed", text: "Ship it." }),
      () => h.actionButton(),
      () => h.wait(ACTION_BUTTON_WINDOW),
    );
    expect(h.log).toEqual([
      "open microphone",
      "cue listen",
      "close microphone",
      "cue captured",
      "cue nothing",
    ]);
    expect(h.draft()).toBe("Ship it.");
    expect(h.views.at(-1)?.status).toBe("ready");
  });

  it("skips the message being read with three presses at once", async () => {
    using _clock = fakeClock();
    const h = await harness();
    await h.run(
      () => h.session.receive("A", A),
      () => h.session.receive("B", "Message B."),
      () => h.actionButton(),
      () => h.wait(600),
      () => h.actionButton(),
      () => h.wait(600),
      () => h.actionButton(),
    );
    expect(h.log).toEqual([
      `speak A#1: ${A}`,
      "stop speech",
      "cue skipped",
      "speak B#2: Message B.",
    ]);
    await h.run(() => h.wait(ACTION_BUTTON_WINDOW));
    expect(h.log).toHaveLength(4);
  });

  it("opens the microphone at the second press while waiting, where a third would mean nothing, and throws the recording away with three", async () => {
    using _clock = fakeClock();
    const h = await harness();
    await h.run(
      () => h.actionButton(),
      () => h.wait(600),
      () => h.actionButton(),
    );
    expect(h.log).toEqual(["open microphone"]);
    await h.run(
      () => h.recorder({ type: "started" }),
      () => h.wait(1500),
      () => h.actionButton(),
      () => h.wait(600),
      () => h.actionButton(),
      () => h.wait(600),
      () => h.actionButton(),
      () => h.wait(ACTION_BUTTON_WINDOW),
    );
    expect(h.log).toEqual([
      "open microphone",
      "cue listen",
      "close microphone",
      "cue captured",
      "discard recording",
      "cue discarded",
    ]);
    expect(h.views.at(-1)?.status).toBe("waiting");
  });

  it("sends typed words at the third press while waiting", async () => {
    using _clock = fakeClock();
    const h = await harness({ draft: "Typed." });
    await h.run(
      () => h.actionButton(),
      () => h.wait(600),
      () => h.actionButton(),
      () => h.wait(600),
      () => h.actionButton(),
    );
    expect(h.log).toEqual(["send: Typed.", "cue sent"]);
  });

  it("pauses the message being read with a lone press and plays it with the next, each once no second press came", async () => {
    using _clock = fakeClock();
    const h = await harness();
    await h.run(
      () => h.session.receive("A", A),
      () => h.speech({ type: "progress", id: "A#1", offset: 30 }),
      () => h.actionButton(),
    );
    expect(h.log).toEqual([`speak A#1: ${A}`]);
    await h.run(() => h.wait(ACTION_BUTTON_WINDOW));
    expect(h.log).toEqual([`speak A#1: ${A}`, "stop speech"]);
    expect(h.views.at(-1)?.status).toBe("paused");

    await h.run(() => h.actionButton());
    expect(h.log).toHaveLength(2);
    await h.run(() => h.wait(ACTION_BUTTON_WINDOW));
    expect(h.log.at(-1)).toBe("speak A#2: Second sentence of A. Third.");
  });

  it("finishes nothing a press started once voice mode ends", async () => {
    using _clock = fakeClock();
    const h = await harness();
    await h.run(
      () => h.session.receive("A", A),
      () => h.actionButton(),
    );
    await h.session.stop();
    h.log.length = 0;
    await h.run(() => h.wait(ACTION_BUTTON_WINDOW));
    expect(h.log).toEqual([]);
  });
});

describe("headphonePressesBlocked", () => {
  it("is true only on the Bluetooth call link", () => {
    expect(headphonePressesBlocked({ port: "BluetoothHFP", highQuality: false })).toBe(true);
    expect(headphonePressesBlocked({ port: "BluetoothHFP", highQuality: true })).toBe(false);
    expect(headphonePressesBlocked({ port: "MicrophoneBuiltIn", highQuality: false })).toBe(false);
    expect(headphonePressesBlocked(null)).toBe(false);
  });
});
