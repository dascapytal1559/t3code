import AVFoundation
import MediaPlayer
import UIKit

enum VoiceModeAudioError: Error, LocalizedError {
  case recorderUnavailable
  case recordingRefused

  var errorDescription: String? {
    switch self {
    case .recorderUnavailable: return "The recorder is not prepared."
    case .recordingRefused: return "The system refused to start recording."
    }
  }
}

/// Everything voice mode does with sound: speaking, playing speech made elsewhere, the cue sounds,
/// recording a reply, the headphone and lock-screen controls, and the silent loop that keeps the
/// app running while the phone is locked. One owner, because all of it shares the app's single
/// audio session. Call on the main queue.
final class VoiceModeAudio: NSObject {
  typealias Emit = (_ event: String, _ body: [String: Any]) -> Void

  private static let recordingLimitSeconds: TimeInterval = 5 * 60

  private let emit: Emit
  private let session = AVAudioSession.sharedInstance()
  private var synthesizer = AVSpeechSynthesizer()
  private var utterances: [ObjectIdentifier: (id: String, offset: Int)] = [:]
  private var clips: [(id: String, player: AVAudioPlayer)] = []
  private var keepalive: AVAudioPlayer?
  private var cues: [VoiceModeCue: AVAudioPlayer] = [:]
  private var cueCompletions: [ObjectIdentifier: [() -> Void]] = [:]
  private var recorder: AVAudioRecorder?
  private var commandTargets: [(command: MPRemoteCommand, target: Any)] = []
  private var observers: [NSObjectProtocol] = []
  private var isSessionRunning = false
  private var isRecordingConfigured = false
  private var watchesInputMute = false

  init(emit: @escaping Emit) {
    self.emit = emit
    super.init()
    synthesizer.delegate = self
  }

  // MARK: Voices

  static func voices() -> [[String: Any]] {
    // The novelty voices (bells, whispers, a robot) are no way to hear a status report.
    AVSpeechSynthesisVoice.speechVoices().filter { !$0.voiceTraits.contains(.isNoveltyVoice) }.map { voice in
      [
        "id": voice.identifier,
        "name": voice.name,
        "language": voice.language,
        "quality": qualityName(voice.quality),
      ]
    }
  }

  private static func qualityName(_ quality: AVSpeechSynthesisVoiceQuality) -> String {
    switch quality {
    case .premium: return "premium"
    case .enhanced: return "enhanced"
    default: return "default"
    }
  }

  // MARK: Speaking

  func speak(id: String, text: String, voice: String?, rate: Float, pitch: Float) throws {
    synthesizer.stopSpeaking(at: .immediate)
    if !isSessionRunning && !isRecordingConfigured {
      // A one-off reading lowers other apps' audio instead of stopping it.
      try session.setCategory(.playback, mode: .spokenAudio, options: [.duckOthers])
      try session.setActive(true)
    }
    let utterance = AVSpeechUtterance(string: text)
    if let voice, let selected = AVSpeechSynthesisVoice(identifier: voice) {
      utterance.voice = selected
    }
    utterance.rate = rate
    utterance.pitchMultiplier = pitch
    utterance.prefersAssistiveTechnologySettings = false
    utterances[ObjectIdentifier(utterance)] = (id, 0)
    synthesizer.speak(utterance)
  }

  func stopSpeaking() {
    synthesizer.stopSpeaking(at: .immediate)
  }

  private func speechEnded(_ utterance: AVSpeechUtterance, type: String) {
    guard let entry = utterances.removeValue(forKey: ObjectIdentifier(utterance)) else { return }
    emit("onSpeech", ["type": type, "id": entry.id, "offset": entry.offset])
    if utterances.isEmpty && !isSessionRunning && !isRecordingConfigured {
      try? session.setActive(false, options: .notifyOthersOnDeactivation)
    }
  }

  // MARK: Clips

  /// Queues speech made elsewhere, such as on the user's computer. Clips play in the order they
  /// are queued, each starting as the one before it ends.
  func enqueueClip(id: String, data: Data, rate: Float) throws {
    if !isSessionRunning && !isRecordingConfigured {
      try session.setCategory(.playback, mode: .spokenAudio, options: [.duckOthers])
      try session.setActive(true)
    }
    let player = try AVAudioPlayer(data: data)
    player.delegate = self
    player.enableRate = true
    player.rate = rate
    player.prepareToPlay()
    clips.append((id, player))
    if clips.count == 1 { startClip() }
  }

  /// Ends the reading: silences the clip playing and forgets the ones behind it.
  func stopClips() {
    let stopped = clips
    clips.removeAll()
    for clip in stopped {
      clip.player.delegate = nil
      clip.player.stop()
      emit("onClip", ["type": "cancel", "id": clip.id])
    }
    if utterances.isEmpty && !isSessionRunning && !isRecordingConfigured {
      try? session.setActive(false, options: .notifyOthersOnDeactivation)
    }
  }

  private func startClip() {
    while let clip = clips.first {
      if clip.player.play() { return emit("onClip", ["type": "start", "id": clip.id]) }
      clips.removeFirst()
      emit("onClip", ["type": "error", "id": clip.id])
    }
  }

  /// True when the player was the clip being read, which has now ended.
  private func clipEnded(_ player: AVAudioPlayer, type: String) -> Bool {
    guard let clip = clips.first, clip.player === player else { return false }
    clips.removeFirst()
    emit("onClip", ["type": type, "id": clip.id])
    startClip()
    return true
  }

  // MARK: Session

  /// Safe to call again: it takes the audio back after something else in the app used it.
  /// `watchInputMute` reports mute changes, which also opts the app into iOS's AirPods mute
  /// gesture while it records through them (WWDC23 session 10233).
  func startSession(watchInputMute: Bool) throws {
    try session.setCategory(.playback, mode: .spokenAudio, options: [])
    try session.setActive(true)
    let wasRunning = isSessionRunning
    isSessionRunning = true
    startKeepalive()
    guard !wasRunning else { return }
    watchesInputMute = watchInputMute
    registerRemoteCommands()
    observeSystem()
    VoiceModeActionButton.receiver = { [weak self] at in self?.emit("onActionButton", ["at": at]) }
    // The screen stays on for the Action button, so a pocket must turn it off, as in a call.
    UIDevice.current.isProximityMonitoringEnabled = true
  }

  func stopSession() {
    guard isSessionRunning else { return }
    isSessionRunning = false
    VoiceModeActionButton.receiver = nil
    UIDevice.current.isProximityMonitoringEnabled = false
    synthesizer.stopSpeaking(at: .immediate)
    stopClips()
    discardRecorder()
    isRecordingConfigured = false
    keepalive?.stop()
    for (command, target) in commandTargets { command.removeTarget(target) }
    commandTargets.removeAll()
    for observer in observers { NotificationCenter.default.removeObserver(observer) }
    observers.removeAll()
    MPNowPlayingInfoCenter.default().nowPlayingInfo = nil
    // Let the closing cue finish before other apps' audio comes back.
    afterCues { [weak self] in
      guard let self, !self.isSessionRunning else { return }
      try? self.session.setActive(false, options: .notifyOthersOnDeactivation)
    }
  }

  func setNowPlaying(title: String, subtitle: String, playing: Bool) {
    guard isSessionRunning else { return }
    var info: [String: Any] = [
      MPMediaItemPropertyTitle: title,
      MPMediaItemPropertyArtist: subtitle,
      MPNowPlayingInfoPropertyIsLiveStream: true,
      MPNowPlayingInfoPropertyPlaybackRate: playing ? 1.0 : 0.0,
    ]
    info[MPMediaItemPropertyArtwork] = Self.artwork
    MPNowPlayingInfoCenter.default().nowPlayingInfo = info
  }

  /// The microphone a recording would use; an empty port while nothing records.
  func input() -> [String: Any] {
    guard let input = session.currentRoute.inputs.first else {
      return ["port": "", "highQuality": false]
    }
    var highQuality = false
    if #available(iOS 26.0, *) {
      highQuality = input.bluetoothMicrophoneExtension?.highQualityRecording.isEnabled ?? false
    }
    return ["port": input.portType.rawValue, "highQuality": highQuality]
  }

  func route() -> [String: Any] {
    let output = session.currentRoute.outputs.first
    let headphones: Set<AVAudioSession.Port> = [
      .headphones, .bluetoothA2DP, .bluetoothHFP, .bluetoothLE, .airPlay, .carAudio, .usbAudio,
    ]
    return [
      "name": output?.portName ?? "",
      "headphones": output.map { headphones.contains($0.portType) } ?? false,
    ]
  }

  private static let artwork: MPMediaItemArtwork = {
    let size = CGSize(width: 600, height: 600)
    let image = UIGraphicsImageRenderer(size: size).image { context in
      UIColor(red: 0.07, green: 0.09, blue: 0.11, alpha: 1).setFill()
      context.fill(CGRect(origin: .zero, size: size))
      let configuration = UIImage.SymbolConfiguration(pointSize: 240, weight: .medium)
      guard let symbol = UIImage(systemName: "waveform", withConfiguration: configuration)?
        .withTintColor(UIColor(red: 0.18, green: 0.75, blue: 0.69, alpha: 1), renderingMode: .alwaysOriginal)
      else { return }
      symbol.draw(at: CGPoint(x: (size.width - symbol.size.width) / 2, y: (size.height - symbol.size.height) / 2))
    }
    return MPMediaItemArtwork(boundsSize: size) { _ in image }
  }()

  private func startKeepalive() {
    guard isSessionRunning else { return }
    if keepalive == nil {
      keepalive = try? AVAudioPlayer(data: VoiceModeCue.silence(), fileTypeHint: AVFileType.wav.rawValue)
      keepalive?.numberOfLoops = -1
      keepalive?.volume = 0
    }
    if keepalive?.isPlaying != true { keepalive?.play() }
  }

  private func registerRemoteCommands() {
    let center = MPRemoteCommandCenter.shared()
    let commands: [(MPRemoteCommand, String)] = [
      (center.playCommand, "play"),
      (center.pauseCommand, "pause"),
      (center.togglePlayPauseCommand, "toggle"),
      (center.nextTrackCommand, "next"),
      (center.previousTrackCommand, "previous"),
    ]
    for (command, name) in commands {
      command.isEnabled = true
      let target = command.addTarget { [weak self] _ in
        self?.emit("onRemoteCommand", ["command": name])
        return .success
      }
      commandTargets.append((command, target))
    }
    for command in [
      center.changePlaybackPositionCommand, center.skipForwardCommand, center.skipBackwardCommand,
      center.seekForwardCommand, center.seekBackwardCommand, center.stopCommand,
    ] {
      command.isEnabled = false
    }
  }

  private func observeSystem() {
    let center = NotificationCenter.default
    observers.append(center.addObserver(
      forName: AVAudioSession.interruptionNotification, object: session, queue: .main
    ) { [weak self] notification in
      guard let self,
        let raw = notification.userInfo?[AVAudioSessionInterruptionTypeKey] as? UInt,
        let type = AVAudioSession.InterruptionType(rawValue: raw)
      else { return }
      if type == .began {
        self.emit("onInterruption", ["type": "began"])
        return
      }
      let options = (notification.userInfo?[AVAudioSessionInterruptionOptionKey] as? UInt)
        .map(AVAudioSession.InterruptionOptions.init(rawValue:))
      let resumed = (try? self.session.setActive(true)) != nil
      self.startKeepalive()
      self.emit("onInterruption", [
        "type": "ended",
        "resume": resumed && options?.contains(.shouldResume) == true,
      ])
    })
    observers.append(center.addObserver(
      forName: AVAudioSession.routeChangeNotification, object: session, queue: .main
    ) { [weak self] notification in
      guard let self,
        let raw = notification.userInfo?[AVAudioSessionRouteChangeReasonKey] as? UInt,
        let reason = AVAudioSession.RouteChangeReason(rawValue: raw)
      else { return }
      self.emit("onInput", self.input())
      // A category change also changes the route; only a device coming or going is news.
      guard reason == .oldDeviceUnavailable || reason == .newDeviceAvailable else { return }
      self.startKeepalive()
      var body = self.route()
      body["reason"] = reason == .oldDeviceUnavailable ? "lost" : "gained"
      self.emit("onRouteChange", body)
    })
    observers.append(center.addObserver(
      forName: AVAudioSession.mediaServicesWereResetNotification, object: session, queue: .main
    ) { [weak self] _ in
      self?.mediaServicesWereReset()
    })
    guard watchesInputMute else { return }
    observers.append(center.addObserver(
      forName: AVAudioApplication.inputMuteStateChangeNotification, object: nil, queue: .main
    ) { [weak self] notification in
      let muted = (notification.userInfo?[AVAudioApplication.muteStateKey] as? NSNumber)?.boolValue
      self?.emit("onInputMute", ["muted": muted ?? AVAudioApplication.shared.isInputMuted])
    })
  }

  /// Every player and the synthesizer belonged to the media server that went away; iOS requires
  /// new ones. The next `startSession` takes the audio back and starts a fresh keepalive.
  private func mediaServicesWereReset() {
    synthesizer.delegate = nil
    let dropped = Array(utterances.values)
    utterances.removeAll()
    synthesizer = AVSpeechSynthesizer()
    synthesizer.delegate = self
    keepalive?.stop()
    keepalive = nil
    for player in cues.values { player.delegate = nil }
    cues.removeAll()
    let pending = cueCompletions.values.flatMap { $0 }
    cueCompletions.removeAll()
    emit("onInterruption", ["type": "reset"])
    stopClips()
    for completion in pending { completion() }
    for entry in dropped {
      emit("onSpeech", ["type": "cancel", "id": entry.id, "offset": entry.offset])
    }
  }

  // MARK: Cues

  func playCue(_ name: String, completion: @escaping () -> Void) {
    guard let cue = VoiceModeCue(rawValue: name) else { return completion() }
    let player: AVAudioPlayer
    if let cached = cues[cue] {
      player = cached
    } else {
      guard let created = try? AVAudioPlayer(data: cue.wav(), fileTypeHint: AVFileType.wav.rawValue)
      else { return completion() }
      created.delegate = self
      cues[cue] = created
      player = created
    }
    finishCue(player)
    player.currentTime = 0
    guard player.play() else { return completion() }
    cueCompletions[ObjectIdentifier(player), default: []].append(completion)
  }

  private func finishCue(_ player: AVAudioPlayer) {
    for completion in cueCompletions.removeValue(forKey: ObjectIdentifier(player)) ?? [] {
      completion()
    }
  }

  /// Runs once no cue is sounding: a route or category change would cut one short.
  private func afterCues(_ work: @escaping () -> Void) {
    guard let playing = cues.values.first(where: { $0.isPlaying }) else { return work() }
    cueCompletions[ObjectIdentifier(playing), default: []].append { [weak self] in
      self?.afterCues(work)
    }
  }

  // MARK: Recording

  /// `headphones` records from a Bluetooth headset: at full quality where iOS 26 supports it, else
  /// over its call link (HFP), where iOS keeps every press from the app. Without the HFP option
  /// iOS offers no Bluetooth microphone, so the phone's records and the headset's presses work.
  func configureRecording(headphones: Bool) throws {
    var options: AVAudioSession.CategoryOptions = [.allowBluetoothA2DP, .defaultToSpeaker]
    if headphones {
      options.insert(.allowBluetoothHFP)
      if #available(iOS 26.0, *) { options.insert(.bluetoothHighQualityRecording) }
    }
    try session.setCategory(.playAndRecord, mode: .default, options: options)
    try session.setActive(true)
    isRecordingConfigured = true
    // A mute gesture's mute outlives its recording; voice mode never mutes on purpose.
    if watchesInputMute && AVAudioApplication.shared.isInputMuted {
      try? AVAudioApplication.shared.setInputMuted(false)
    }
    startKeepalive()
    emit("onInput", input())
  }

  func prepareRecording() throws -> String {
    discardRecorder()
    let url = FileManager.default.temporaryDirectory
      .appendingPathComponent("voice-mode-\(UUID().uuidString).m4a")
    let recorder = try AVAudioRecorder(url: url, settings: [
      AVFormatIDKey: kAudioFormatMPEG4AAC,
      AVSampleRateKey: 44_100,
      AVNumberOfChannelsKey: 1,
      AVEncoderBitRateKey: 96_000,
      AVEncoderAudioQualityKey: AVAudioQuality.high.rawValue,
    ])
    recorder.delegate = self
    recorder.isMeteringEnabled = true
    guard recorder.prepareToRecord() else { throw VoiceModeAudioError.recordingRefused }
    self.recorder = recorder
    return url.absoluteString
  }

  func startRecording() throws {
    guard let recorder else { throw VoiceModeAudioError.recorderUnavailable }
    guard recorder.record(forDuration: Self.recordingLimitSeconds) else {
      throw VoiceModeAudioError.recordingRefused
    }
  }

  func stopRecording() {
    guard let recorder, recorder.isRecording else { return }
    // Only a recorder that stops by itself reports back; this stop is the caller's own.
    recorder.delegate = nil
    recorder.stop()
  }

  func recordingStatus() -> [String: Any] {
    guard let recorder, recorder.isRecording else { return ["recording": false] }
    recorder.updateMeters()
    return [
      "recording": true,
      "durationMillis": recorder.currentTime * 1_000,
      "metering": recorder.averagePower(forChannel: 0),
    ]
  }

  func releaseRecording(completion: @escaping () -> Void) {
    discardRecorder()
    guard isRecordingConfigured else { return completion() }
    afterCues { [weak self] in
      guard let self, self.isRecordingConfigured else { return completion() }
      self.isRecordingConfigured = false
      if self.isSessionRunning {
        try? self.session.setCategory(.playback, mode: .spokenAudio, options: [])
        self.startKeepalive()
      } else {
        try? self.session.setActive(false, options: .notifyOthersOnDeactivation)
      }
      self.emit("onInput", self.input())
      completion()
    }
  }

  private func discardRecorder() {
    guard let recorder else { return }
    self.recorder = nil
    recorder.delegate = nil
    if recorder.isRecording { recorder.stop() }
  }
}

extension VoiceModeAudio: AVSpeechSynthesizerDelegate {
  func speechSynthesizer(_ synthesizer: AVSpeechSynthesizer, didStart utterance: AVSpeechUtterance) {
    guard let entry = utterances[ObjectIdentifier(utterance)] else { return }
    emit("onSpeech", ["type": "start", "id": entry.id, "offset": 0])
  }

  func speechSynthesizer(
    _ synthesizer: AVSpeechSynthesizer,
    willSpeakRangeOfSpeechString characterRange: NSRange,
    utterance: AVSpeechUtterance
  ) {
    let key = ObjectIdentifier(utterance)
    guard let entry = utterances[key] else { return }
    utterances[key] = (entry.id, characterRange.location)
    emit("onSpeech", ["type": "progress", "id": entry.id, "offset": characterRange.location])
  }

  func speechSynthesizer(_ synthesizer: AVSpeechSynthesizer, didFinish utterance: AVSpeechUtterance) {
    speechEnded(utterance, type: "finish")
  }

  func speechSynthesizer(_ synthesizer: AVSpeechSynthesizer, didCancel utterance: AVSpeechUtterance) {
    speechEnded(utterance, type: "cancel")
  }
}

extension VoiceModeAudio: AVAudioPlayerDelegate {
  func audioPlayerDidFinishPlaying(_ player: AVAudioPlayer, successfully flag: Bool) {
    if !clipEnded(player, type: flag ? "finish" : "error") { finishCue(player) }
  }

  func audioPlayerDecodeErrorDidOccur(_ player: AVAudioPlayer, error: Error?) {
    if !clipEnded(player, type: "error") { finishCue(player) }
  }
}

extension VoiceModeAudio: AVAudioRecorderDelegate {
  func audioRecorderDidFinishRecording(_ recorder: AVAudioRecorder, successfully flag: Bool) {
    guard recorder === self.recorder else { return }
    // The recorder stopped by itself: the time limit, or the system took the microphone.
    emit("onRecording", ["type": flag ? "finished" : "error", "uri": recorder.url.absoluteString])
  }

  func audioRecorderEncodeErrorDidOccur(_ recorder: AVAudioRecorder, error: Error?) {
    guard recorder === self.recorder else { return }
    emit("onRecording", [
      "type": "error",
      "uri": recorder.url.absoluteString,
      "message": error?.localizedDescription ?? "",
    ])
  }
}
