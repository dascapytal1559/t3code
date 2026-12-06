import { requireOptionalNativeModule } from "expo";

import type { VoiceModeMicrophone } from "../persistence/mobile-preferences";

/** A cue sound the native module renders; each one is told apart by ear. */
export type VoiceModeCueName =
  | "on"
  | "off"
  | "listen"
  | "captured"
  | "sent"
  | "discarded"
  | "skipped"
  | "error"
  | "nothing";

export interface NativeSpeechVoice {
  readonly id: string;
  readonly name: string;
  /** BCP 47, such as `en-AU`. */
  readonly language: string;
  readonly quality: "default" | "enhanced" | "premium";
}

export interface NativeAudioRoute {
  /** The output's name as iOS shows it, such as the AirPods' name. */
  readonly name: string;
  /** iOS's port type, such as `BluetoothA2DPOutput` or `Speaker`; empty with no output. */
  readonly port: string;
}

export interface NativeAudioInput {
  /** iOS's port type, such as `BluetoothHFP` or `MicrophoneBuiltIn`; empty while nothing records. */
  readonly port: string;
  /** Recording through Bluetooth headphones at full quality rather than over the call link. */
  readonly highQuality: boolean;
}

export interface VoiceModeNativeEvents {
  readonly onSpeech: {
    readonly type: "start" | "progress" | "finish" | "cancel";
    readonly id: string;
    /** UTF-16 offset into the spoken text. */
    readonly offset: number;
  };
  /** A queued clip started, ended by itself, was stopped, or could not be played. */
  readonly onClip: {
    readonly type: "start" | "finish" | "cancel" | "error";
    readonly id: string;
  };
  /** A headphone or lock-screen control, as iOS names it. */
  readonly onRemoteCommand: {
    readonly command: "play" | "pause" | "toggle" | "next" | "previous";
  };
  /** The recorder stopped by itself. */
  readonly onRecording: {
    readonly type: "finished" | "error";
    readonly uri: string;
    readonly message?: string;
  };
  readonly onInterruption:
    | { readonly type: "began" | "reset" }
    | { readonly type: "ended"; readonly resume: boolean };
  /** `lost` and `gained`: a device left or arrived. `changed`: anything else that moved the sound. */
  readonly onRouteChange: NativeAudioRoute & { readonly reason: "lost" | "gained" | "changed" };
  /** The microphone changed, whatever the reason, including a recording starting or ending. */
  readonly onInput: NativeAudioInput;
  /** Only sent to a session started with `watchInputMute`. */
  readonly onInputMute: { readonly muted: boolean };
  /** A press of the Action button running Voice Reply, at `at` milliseconds since 1970. */
  readonly onActionButton: { readonly at: number };
}

export interface VoiceModeNativeModule {
  voices(): ReadonlyArray<NativeSpeechVoice>;
  speak(
    id: string,
    text: string,
    options: { readonly voice?: string; readonly rate: number; readonly pitch?: number },
  ): Promise<void>;
  stopSpeaking(): Promise<void>;
  /** Queues an audio file's bytes to play after the clips already queued, at `rate` times its own speed. */
  enqueueClip(id: string, data: Uint8Array, rate: number): Promise<void>;
  /** Silences the clip playing and drops the ones queued. */
  stopClips(): Promise<void>;
  /**
   * Takes the audio session, keeps the app running in the background and claims the headphone
   * controls and the Action button's presses. Turns the screen off while something covers it, as
   * in a call. `watchInputMute` reports mute changes, which also opts into iOS's AirPods mute gesture.
   */
  startSession(options: { readonly watchInputMute: boolean }): Promise<void>;
  stopSession(): Promise<void>;
  setNowPlaying(info: {
    readonly title: string;
    readonly subtitle: string;
    readonly playing: boolean;
  }): Promise<void>;
  route(): Promise<NativeAudioRoute>;
  /** Resolves when the cue has finished sounding. */
  playCue(name: VoiceModeCueName): Promise<void>;
  /**
   * Readies the microphone. `headphones`: a Bluetooth headset's, at full quality where it can
   * (iOS 26), else over its call link, where iOS keeps its presses from the app. `phone`: the
   * phone's, so the headset stays on its music link and its presses keep working.
   */
  configureRecording(options: { readonly microphone: VoiceModeMicrophone }): Promise<void>;
  /** Returns the file the recording will be written to. */
  prepareRecording(): Promise<string>;
  startRecording(): Promise<void>;
  stopRecording(): Promise<void>;
  recordingStatus(): Promise<
    | { readonly recording: false }
    | { readonly recording: true; readonly durationMillis: number; readonly metering: number }
  >;
  releaseRecording(): Promise<void>;
  addListener<K extends keyof VoiceModeNativeEvents>(
    event: K,
    listener: (event: VoiceModeNativeEvents[K]) => void,
  ): { remove(): void };
}

/** Null where the native module is absent: Android, and iOS builds made before it existed. */
export const voiceModeNative = requireOptionalNativeModule<VoiceModeNativeModule>("T3VoiceMode");
