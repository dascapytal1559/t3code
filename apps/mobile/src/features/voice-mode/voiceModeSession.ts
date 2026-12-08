import type { SpeechEngine } from "@t3tools/client-runtime/read-aloud/voice";
import type { ScopedThreadRef } from "@t3tools/contracts";

import { firstPressActsAtOnce, gestureOfPresses, pressLimit } from "./countedPresses";
import { PressCounter } from "./pressCounter";
import {
  initialVoiceModeState,
  reduceVoiceMode,
  voiceModeGestures,
  voiceModeStatus,
  type VoiceModeCue,
  type VoiceModeEffect,
  type VoiceModeBusy,
  type VoiceModeEvent,
  type VoiceModeGestures,
  type VoiceModeMessage,
  type VoiceModeState,
  type VoiceModeStatus,
} from "./voiceModeMachine";

/** A control as iOS names it: what the headphones or the lock screen actually sent. */
export type RemoteCommand = "play" | "pause" | "toggle" | "next" | "previous";

export type VoiceModeSignal =
  | { readonly type: "remote"; readonly command: RemoteCommand }
  /** A press of the iPhone's Action button, at `at` milliseconds. */
  | { readonly type: "actionButton"; readonly at: number }
  /** A call or another app took the sound. */
  | { readonly type: "interrupted" }
  | { readonly type: "interruptionEnded"; readonly resume: boolean }
  /** Something else in this app took the sound; it has to be claimed again before speaking. */
  | { readonly type: "taken" }
  | { readonly type: "outputLost"; readonly output: VoiceModeOutput }
  | { readonly type: "outputGained"; readonly output: VoiceModeOutput }
  /** The sound moved for another reason, such as an output picked in Control Center. */
  | { readonly type: "outputChanged"; readonly output: VoiceModeOutput }
  /** The microphone changed; null when nothing records. */
  | { readonly type: "input"; readonly input: VoiceModeInput | null }
  | { readonly type: "inputMute"; readonly muted: boolean };

export interface VoiceModeOutput {
  /** The output's name as iOS shows it, such as the AirPods' name. */
  readonly name: string;
  /** iOS's port type, such as `BluetoothA2DPOutput` or `Speaker`; empty with no output. */
  readonly port: string;
}

/**
 * iOS's port types for wired, Bluetooth and USB headphones. iOS names a Bluetooth speaker or a
 * car's plain Bluetooth link the same way, so those count too; CarPlay and AirPlay do not.
 */
const HEADPHONE_PORTS: ReadonlySet<string> = new Set([
  "Headphones",
  "BluetoothA2DPOutput",
  "BluetoothHFP",
  "BluetoothLEOutput",
  "USBAudio",
]);

/** True when the sound goes to headphones rather than out loud. */
export function isHeadphones(output: VoiceModeOutput): boolean {
  return HEADPHONE_PORTS.has(output.port);
}

/** True when the sound leaves the phone: headphones, AirPlay or the car's own speakers. */
export function isOffPhone(output: VoiceModeOutput): boolean {
  return isHeadphones(output) || output.port === "AirPlay" || output.port === "CarAudio";
}

export interface VoiceModeInput {
  /** iOS's port type, such as `BluetoothHFP` or `MicrophoneBuiltIn`. */
  readonly port: string;
  /** Bluetooth headphones recording at full quality rather than over their call link. */
  readonly highQuality: boolean;
}

/** True on the Bluetooth call link, where iOS keeps every headphone press from the app. */
export function headphonePressesBlocked(input: VoiceModeInput | null): boolean {
  return input !== null && input.port === "BluetoothHFP" && !input.highQuality;
}

/** A headphone or lock-screen control, or a mute change, as it arrived; `count` numbers them all. */
export interface VoiceModeReceived {
  readonly count: number;
  readonly signal: RemoteCommand | "muted" | "unmuted";
}

const RECEIVED_KEPT = 3;

export interface VoiceModeAudio {
  /** Claims the sound, the headphone controls and the right to keep running while locked. */
  start(): Promise<void>;
  stop(): Promise<void>;
  /** Resolves when the cue has finished sounding. */
  playCue(cue: VoiceModeCue | "on" | "off"): Promise<void>;
  setNowPlaying(info: { readonly status: VoiceModeStatus; readonly playing: boolean }): void;
  output(): Promise<VoiceModeOutput>;
  subscribe(listener: (signal: VoiceModeSignal) => void): () => void;
}

/**
 * The same sound with its cues played only into headphones, following the output as it changes:
 * they tell the wearer what voice mode did, and out loud they are noise. A silenced cue has
 * finished at once.
 */
export function withCuesInHeadphones(audio: VoiceModeAudio): VoiceModeAudio {
  let output: VoiceModeOutput | null = null;
  let changes = 0;
  let unsubscribe: (() => void) | null = null;
  let stops = 0;
  return {
    ...audio,
    start: async () => {
      const stopsBefore = stops;
      await audio.start();
      if (stops !== stopsBefore) return;
      unsubscribe ??= audio.subscribe((signal) => {
        if (
          signal.type === "outputLost" ||
          signal.type === "outputGained" ||
          signal.type === "outputChanged"
        ) {
          changes += 1;
          output = signal.output;
        }
      });
      const before = changes;
      const current = await audio.output().catch(() => null);
      // A change that arrived during the read is newer than it.
      if (current !== null && changes === before && stops === stopsBefore) output = current;
    },
    stop: async () => {
      stops += 1;
      unsubscribe?.();
      unsubscribe = null;
      output = null;
      await audio.stop();
    },
    playCue: (cue) =>
      output !== null && isHeadphones(output) ? audio.playCue(cue) : Promise.resolve(),
  };
}

export type ReplyRecorderEvent =
  /** The microphone is live. */
  | { readonly type: "started" }
  /** The microphone closed by itself. */
  | { readonly type: "ended" }
  /** The recording's words, already merged into the reply box's text. */
  | { readonly type: "transcribed"; readonly text: string }
  | { readonly type: "noSpeech" }
  | { readonly type: "failed"; readonly message: string };

export interface ReplyRecorder {
  start(): void;
  finish(): void;
  cancel(): void;
  subscribe(listener: (event: ReplyRecorderEvent) => void): () => void;
}

/** The thread's reply box, which the user can also type in while voice mode runs. */
export interface ReplyBox {
  read(): string;
  write(text: string): void;
  subscribe(listener: () => void): () => void;
}

export interface VoiceModeSessionDependencies {
  readonly speech: SpeechEngine;
  readonly audio: VoiceModeAudio;
  readonly recorder: ReplyRecorder;
  readonly replyBox: ReplyBox;
  /** Sends what is in the reply box; false when nothing went out. */
  readonly send: () => Promise<boolean>;
  /**
   * Turns a message's markdown into words to say, for another agent's voice when one is given.
   * Must not reject.
   */
  readonly prepare: (markdown: string, agent: ScopedThreadRef | undefined) => Promise<string>;
  /** The agent's thread: its environment's voice reads its messages, in the agent's own choice. */
  readonly threadRef: ScopedThreadRef | null;
  /** How long after an Action button press a second one counts as two presses, in milliseconds. */
  readonly actionButtonWindow: () => number;
  readonly onChange: (view: VoiceModeView) => void;
}

export interface VoiceModeView {
  readonly status: VoiceModeStatus;
  readonly gestures: VoiceModeGestures;
  readonly busy: VoiceModeBusy | null;
  /** The message being read, or held while a reply is made. */
  readonly readingId: string | null;
  /** The message being read can be heard; false while its first words are on their way. */
  readonly audible: boolean;
  /** Messages waiting to be read. */
  readonly waiting: number;
  readonly recordings: number;
  /** The last headphone or lock-screen control received, to show what the hardware sends. */
  readonly lastCommand: RemoteCommand | null;
  readonly output: VoiceModeOutput | null;
  /** The microphone recording; null while nothing records. */
  readonly input: VoiceModeInput | null;
  /** The newest controls and mute changes received, oldest first. */
  readonly received: ReadonlyArray<VoiceModeReceived>;
  readonly problem: string | null;
}

/**
 * An Action button run: what each gesture meant when it began, how many presses can mean
 * anything, and whether its first acted as it came.
 */
interface PressRun {
  readonly gestures: VoiceModeGestures;
  readonly limit: number;
  readonly actedAtOnce: boolean;
}

const GESTURE: Record<RemoteCommand, "press" | "doublePress" | "triplePress"> = {
  // iOS picks play or pause from what it believes is playing, and wired remotes send toggle.
  play: "press",
  pause: "press",
  toggle: "press",
  next: "doublePress",
  previous: "triplePress",
};

function sameView(left: VoiceModeView, right: VoiceModeView): boolean {
  return (
    left.status === right.status &&
    left.readingId === right.readingId &&
    left.audible === right.audible &&
    left.busy?.gesture === right.busy?.gesture &&
    left.busy?.action === right.busy?.action &&
    left.waiting === right.waiting &&
    left.recordings === right.recordings &&
    left.lastCommand === right.lastCommand &&
    left.output === right.output &&
    left.input === right.input &&
    left.received === right.received &&
    left.problem === right.problem &&
    left.gestures.press === right.gestures.press &&
    left.gestures.doublePress === right.gestures.doublePress &&
    left.gestures.triplePress === right.gestures.triplePress
  );
}

/** The newest recording's words, as the text it added between two versions of the reply box. */
function insertedText(before: string, after: string): string {
  let prefix = 0;
  while (prefix < before.length && before[prefix] === after[prefix]) prefix += 1;
  let suffix = 0;
  while (
    suffix < before.length - prefix &&
    before[before.length - 1 - suffix] === after[after.length - 1 - suffix]
  ) {
    suffix += 1;
  }
  return after.slice(prefix, after.length - suffix);
}

/**
 * Runs voice mode on one thread: feeds the state machine what happens (gestures, new messages,
 * speech and recorder progress) and carries out what it decides, one effect at a time so a cue
 * always finishes before the next sound starts.
 */
export class VoiceModeSession {
  private readonly dependencies: VoiceModeSessionDependencies;
  private state: VoiceModeState;
  private view: VoiceModeView;
  private effects: Promise<void> = Promise.resolve();
  private intake: Promise<void> = Promise.resolve();
  private readonly subscriptions: Array<() => void> = [];
  private readonly segments: Array<{ readonly before: string; readonly after: string }> = [];
  private lastCommand: RemoteCommand | null = null;
  private output: VoiceModeOutput | null = null;
  private input: VoiceModeInput | null = null;
  private received: ReadonlyArray<VoiceModeReceived> = [];
  private problem: string | null = null;
  private needsAudio = false;
  private stopped = false;
  private writingReplyBox = false;
  private readonly actionPresses = new PressCounter<PressRun>((run, count) => {
    if (count > 1 || !run.actedAtOnce) this.presses(run, count);
  });

  constructor(
    dependencies: VoiceModeSessionDependencies,
    /** The newest message on screen: offered for reading, never read unasked. */
    latest: VoiceModeMessage | null = null,
  ) {
    this.dependencies = dependencies;
    this.state = initialVoiceModeState(this.isReplyBoxEmpty(), latest);
    this.view = this.buildView();
  }

  get currentView(): VoiceModeView {
    return this.view;
  }

  /** `announce` false takes over from another agent's session without the on sound. */
  async start(options: { readonly announce?: boolean } = {}): Promise<void> {
    const { audio, speech, recorder, replyBox } = this.dependencies;
    await audio.start();
    if (this.stopped) return;
    this.subscriptions.push(
      audio.subscribe((signal) => this.handleSignal(signal)),
      speech.subscribe((event) => {
        if (event.type === "progress") {
          this.dispatch({ type: "speechProgress", utteranceId: event.id, offset: event.offset });
        } else if (event.type === "finished") {
          this.dispatch({ type: "speechFinished", utteranceId: event.id });
        } else {
          this.dispatch({
            type: "speechStopped",
            utteranceId: event.id,
            replaced: event.replaced,
          });
        }
      }),
      recorder.subscribe((event) => this.handleRecorder(event)),
      replyBox.subscribe(() => this.handleReplyBox()),
    );
    void audio.output().then((output) => {
      this.output = output;
      this.publish();
    });
    if (options.announce !== false) this.enqueue(() => audio.playCue("on"));
    this.publish(true);
  }

  /**
   * Ends this session: what is being read stops and a recording is thrown away. `handOver` leaves
   * the sound on, with no off sound, for the next agent's session to carry on with.
   */
  async stop(options: { readonly handOver?: boolean } = {}): Promise<void> {
    if (this.stopped) return;
    this.stopped = true;
    this.actionPresses.reset();
    for (const unsubscribe of this.subscriptions.splice(0)) unsubscribe();
    const { audio, speech, recorder } = this.dependencies;
    recorder.cancel();
    await speech.stop().catch(() => {});
    if (options.handOver) return;
    await audio.playCue("off").catch(() => {});
    await audio.stop().catch(() => {});
  }

  press = (): void => this.dispatch({ type: "press" });
  doublePress = (): void => this.dispatch({ type: "doublePress" });
  triplePress = (): void => this.dispatch({ type: "triplePress" });
  skip = (): void => this.dispatch({ type: "skip" });

  /** A new message from the agent. Messages are read in the order they arrive. */
  receive(id: string, markdown: string): void {
    this.prepared(markdown, undefined, (text) =>
      this.dispatch({ type: "message", message: { id, text } }),
    );
  }

  /**
   * Read this one message now, from another agent's thread when `agent` is given. Resolves
   * whether the reader took it up.
   */
  readNow(id: string, markdown: string, agent?: ScopedThreadRef): Promise<boolean> {
    return this.prepared(markdown, agent, (text) => {
      this.dispatch({ type: "readNow", message: { id, text, ...(agent && { agent }) } });
      return this.state.reader.kind !== "idle" && this.state.reader.message.id === id;
    });
  }

  /** Resolves once everything asked for so far has been carried out. */
  async whenIdle(): Promise<void> {
    for (let effects = null; effects !== this.effects;) {
      effects = this.effects;
      await this.intake;
      await effects;
    }
  }

  private prepared(
    markdown: string,
    agent: ScopedThreadRef | undefined,
    then: (text: string) => boolean | void,
  ): Promise<boolean> {
    const text = this.dependencies.prepare(markdown, agent);
    // Chained, so a slow rewrite of one message cannot let the next one overtake it.
    const taken = this.intake.then(async () => {
      const spoken = await text;
      return !this.stopped && spoken.trim().length > 0 && then(spoken) === true;
    });
    this.intake = taken.then(() => {});
    return taken;
  }

  /** A run ends at once on reaching the most presses that mean anything, else when its window closes. */
  private actionButton(at: number): void {
    const limit = pressLimit(this.state);
    const run = {
      gestures: voiceModeGestures(this.state),
      limit,
      actedAtOnce: firstPressActsAtOnce(this.state),
    };
    const window = this.dependencies.actionButtonWindow();
    const press = this.actionPresses.press(at, window, run, limit);
    if (press === null) return;
    if (press.count === press.first.limit || (press.count === 1 && press.first.actedAtOnce)) {
      this.presses(press.first, press.count);
    }
  }

  private presses(run: PressRun, count: number): void {
    const gesture = gestureOfPresses(count);
    this.dispatch({ type: "pressRun", gesture, action: run.gestures[gesture] });
  }

  private dispatch(event: VoiceModeEvent): void {
    if (this.stopped) return;
    const step = reduceVoiceMode(this.state, event);
    this.state = step.state;
    if (
      event.type === "press" ||
      event.type === "doublePress" ||
      event.type === "triplePress" ||
      event.type === "pressRun"
    ) {
      this.problem = null;
    }
    this.publish();
    for (const effect of step.effects) this.enqueue(() => this.run(effect));
  }

  private enqueue(work: () => Promise<void> | void): void {
    this.effects = this.effects.then(async () => {
      if (this.stopped) return;
      try {
        await work();
      } catch {}
    });
  }

  private async run(effect: VoiceModeEffect): Promise<void> {
    const { audio, speech, recorder, replyBox } = this.dependencies;
    switch (effect.type) {
      case "cue":
        return audio.playCue(effect.cue);
      case "stopSpeech":
        return speech.stop();
      case "speak": {
        await this.claimAudio();
        if (this.stopped) return;
        try {
          const agent = effect.agent ?? this.dependencies.threadRef;
          await speech.speak({
            id: effect.utteranceId,
            text: effect.text,
            environmentId: agent?.environmentId ?? null,
            agent,
          });
        } catch {
          // A message that cannot be spoken must not hold up the ones behind it.
          this.dispatch({ type: "speechFinished", utteranceId: effect.utteranceId });
        }
        return;
      }
      case "startRecording":
        await this.claimAudio();
        if (this.stopped) return;
        return recorder.start();
      case "finishRecording":
        return recorder.finish();
      case "cancelRecording":
        return recorder.cancel();
      case "dropLastRecording": {
        const segment = this.segments.pop();
        if (!segment) return;
        const current = replyBox.read();
        if (current === segment.after) return this.writeReplyBox(segment.before);
        // The box was edited since: take out just the recording's own words, if still there.
        const words = insertedText(segment.before, segment.after);
        const at = words.length > 0 ? current.lastIndexOf(words) : -1;
        if (at >= 0) this.writeReplyBox(current.slice(0, at) + current.slice(at + words.length));
        return;
      }
      case "send": {
        const sent = await this.dependencies.send().catch(() => false);
        if (sent) this.segments.length = 0;
        this.dispatch({ type: sent ? "sent" : "sendFailed" });
        return;
      }
    }
  }

  private async claimAudio(): Promise<void> {
    if (!this.needsAudio) return;
    this.needsAudio = false;
    await this.dependencies.audio.start();
  }

  private handleSignal(signal: VoiceModeSignal): void {
    switch (signal.type) {
      case "remote":
        this.lastCommand = signal.command;
        this.logReceived(signal.command);
        this.dispatch({ type: GESTURE[signal.command] });
        return;
      case "actionButton":
        this.actionButton(signal.at);
        return;
      case "input":
        if (
          signal.input?.port === this.input?.port &&
          signal.input?.highQuality === this.input?.highQuality
        ) {
          return;
        }
        this.input = signal.input;
        this.publish();
        return;
      case "inputMute":
        this.logReceived(signal.muted ? "muted" : "unmuted");
        this.publish();
        return;
      case "interrupted":
        this.dispatch({ type: "outputLost" });
        return;
      case "interruptionEnded":
        if (signal.resume) this.dispatch({ type: "outputRestored" });
        return;
      case "taken":
        this.needsAudio = true;
        this.dispatch({ type: "outputLost" });
        return;
      case "outputLost":
        this.output = signal.output;
        this.dispatch({ type: "outputLost" });
        return;
      case "outputGained":
        this.output = signal.output;
        // Speech that was cut off by the headphones leaving comes back with them.
        if (isOffPhone(signal.output)) this.dispatch({ type: "outputRestored" });
        else this.publish();
        return;
      case "outputChanged":
        if (signal.output.name === this.output?.name && signal.output.port === this.output.port) {
          return;
        }
        this.output = signal.output;
        this.publish();
        return;
    }
  }

  private logReceived(signal: VoiceModeReceived["signal"]): void {
    const count = (this.received.at(-1)?.count ?? 0) + 1;
    this.received = [...this.received.slice(1 - RECEIVED_KEPT), { count, signal }];
  }

  private handleRecorder(event: ReplyRecorderEvent): void {
    switch (event.type) {
      case "started":
        this.dispatch({ type: "recordingStarted" });
        return;
      case "ended":
        this.dispatch({ type: "recordingEnded" });
        return;
      case "transcribed": {
        this.segments.push({ before: this.dependencies.replyBox.read(), after: event.text });
        this.writeReplyBox(event.text);
        this.dispatch({ type: "transcribed" });
        return;
      }
      case "noSpeech":
        this.dispatch({ type: "noSpeech" });
        return;
      case "failed":
        this.problem = event.message;
        this.dispatch({ type: "recordingFailed" });
        return;
    }
  }

  private isReplyBoxEmpty(): boolean {
    return this.dependencies.replyBox.read().trim().length === 0;
  }

  /** Voice mode's own change to the reply box, told apart from any other whether the box reports it at once or later. */
  private writeReplyBox(text: string): void {
    this.writingReplyBox = true;
    try {
      this.dependencies.replyBox.write(text);
    } finally {
      this.writingReplyBox = false;
    }
    this.handleReplyBox(true);
  }

  private handleReplyBox(byVoiceMode = this.writingReplyBox): void {
    const empty = this.isReplyBoxEmpty();
    if (empty) this.segments.length = 0;
    if (empty !== this.state.draftEmpty) {
      this.dispatch({ type: "draftChanged", empty, byVoiceMode });
    }
  }

  private buildView(): VoiceModeView {
    const { reader } = this.state;
    return {
      status: voiceModeStatus(this.state),
      gestures: voiceModeGestures(this.state),
      busy: this.state.busy,
      readingId: reader.kind === "idle" ? null : reader.message.id,
      audible: reader.kind === "speaking" && reader.begun,
      waiting: this.state.queue.length,
      recordings: this.state.recordings,
      lastCommand: this.lastCommand,
      output: this.output,
      input: this.input,
      received: this.received,
      problem: this.problem,
    };
  }

  private publish(force = false): void {
    const view = this.buildView();
    if (!force && sameView(view, this.view)) return;
    const statusChanged = force || view.status !== this.view.status;
    this.view = view;
    if (statusChanged) {
      this.dependencies.audio.setNowPlaying({
        status: view.status,
        playing: view.status === "reading" || view.status === "listening",
      });
    }
    this.dependencies.onChange(view);
  }
}
