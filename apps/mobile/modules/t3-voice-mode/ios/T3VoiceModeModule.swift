import ExpoModulesCore

struct VoiceModeSpeakOptions: Record {
  @Field var voice: String?
  @Field var rate: Double = 0.5
  @Field var pitch: Double = 1
}

struct VoiceModeSessionOptions: Record {
  @Field var watchInputMute: Bool = false
}

struct VoiceModeRecordingOptions: Record {
  @Field var microphone: String = "headphones"
}

struct VoiceModeNowPlaying: Record {
  @Field var title: String = ""
  @Field var subtitle: String = ""
  @Field var playing: Bool = false
}

public class T3VoiceModeModule: Module {
  private lazy var audio = VoiceModeAudio { [weak self] event, body in
    self?.sendEvent(event, body)
  }

  public func definition() -> ModuleDefinition {
    Name("T3VoiceMode")

    Events("onSpeech", "onClip", "onRemoteCommand", "onRecording", "onInterruption", "onRouteChange",
      "onInput", "onInputMute", "onActionButton")

    Function("voices") { VoiceModeAudio.voices() }

    AsyncFunction("speak") { (id: String, text: String, options: VoiceModeSpeakOptions) in
      try self.audio.speak(
        id: id, text: text, voice: options.voice, rate: Float(options.rate), pitch: Float(options.pitch))
    }.runOnQueue(.main)

    AsyncFunction("stopSpeaking") { self.audio.stopSpeaking() }.runOnQueue(.main)

    AsyncFunction("enqueueClip") { (id: String, data: Data, rate: Double) in
      try self.audio.enqueueClip(id: id, data: data, rate: Float(rate))
    }.runOnQueue(.main)

    AsyncFunction("stopClips") { self.audio.stopClips() }.runOnQueue(.main)

    AsyncFunction("startSession") { (options: VoiceModeSessionOptions) in
      try self.audio.startSession(watchInputMute: options.watchInputMute)
    }.runOnQueue(.main)

    AsyncFunction("stopSession") { self.audio.stopSession() }.runOnQueue(.main)

    AsyncFunction("setNowPlaying") { (info: VoiceModeNowPlaying) in
      self.audio.setNowPlaying(title: info.title, subtitle: info.subtitle, playing: info.playing)
    }.runOnQueue(.main)

    AsyncFunction("route") { self.audio.route() }.runOnQueue(.main)

    AsyncFunction("playCue") { (name: String, promise: Promise) in
      self.audio.playCue(name) { promise.resolve(nil) }
    }.runOnQueue(.main)

    AsyncFunction("configureRecording") { (options: VoiceModeRecordingOptions) in
      try self.audio.configureRecording(headphones: options.microphone != "phone")
    }.runOnQueue(.main)

    AsyncFunction("prepareRecording") { try self.audio.prepareRecording() }.runOnQueue(.main)

    AsyncFunction("startRecording") { try self.audio.startRecording() }.runOnQueue(.main)

    AsyncFunction("stopRecording") { self.audio.stopRecording() }.runOnQueue(.main)

    AsyncFunction("recordingStatus") { self.audio.recordingStatus() }.runOnQueue(.main)

    AsyncFunction("releaseRecording") { (promise: Promise) in
      self.audio.releaseRecording { promise.resolve(nil) }
    }.runOnQueue(.main)

    OnDestroy { self.audio.stopSession() }
  }
}
