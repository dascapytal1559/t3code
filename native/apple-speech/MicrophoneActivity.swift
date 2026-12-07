import CoreAudio
import Foundation

/// Reports whether any app on the Mac is recording, such as a dictation app holding the
/// microphone. CoreAudio calls back on every change, so nothing polls.
enum MicrophoneActivity {
  private static let queue = DispatchQueue(label: "t3.microphone-activity")
  private static var watched: [AudioObjectID] = []
  private static var reported: Bool?

  /// Writes "1" or "0" on a line of its own now and on every change, until stdin closes.
  static func watch() async {
    queue.sync {
      var devices = address(kAudioHardwarePropertyDevices)
      AudioObjectAddPropertyListenerBlock(AudioObjectID(kAudioObjectSystemObject), &devices, queue) { _, _ in
        rewatch()
      }
      rewatch()
    }
    // The app closes stdin when it stops listening or quits, so the helper never outlives it.
    await withCheckedContinuation { (done: CheckedContinuation<Void, Never>) in
      Thread.detachNewThread {
        while !FileHandle.standardInput.availableData.isEmpty {}
        done.resume()
      }
    }
  }

  private static func address(_ selector: AudioObjectPropertySelector) -> AudioObjectPropertyAddress {
    AudioObjectPropertyAddress(
      mSelector: selector,
      mScope: kAudioObjectPropertyScopeGlobal,
      mElement: kAudioObjectPropertyElementMain
    )
  }

  /// Follows every device that can record. A removed device takes its listener with it.
  private static func rewatch() {
    let devices = inputDevices()
    for device in devices where !watched.contains(device) {
      var running = address(kAudioDevicePropertyDeviceIsRunningSomewhere)
      AudioObjectAddPropertyListenerBlock(device, &running, queue) { _, _ in report() }
    }
    watched = devices
    report()
  }

  private static func report() {
    let recording = watched.contains(where: isRunning)
    guard recording != reported else { return }
    reported = recording
    FileHandle.standardOutput.write(Data((recording ? "1\n" : "0\n").utf8))
  }

  private static func inputDevices() -> [AudioObjectID] {
    var devices = address(kAudioHardwarePropertyDevices)
    var size: UInt32 = 0
    let system = AudioObjectID(kAudioObjectSystemObject)
    guard AudioObjectGetPropertyDataSize(system, &devices, 0, nil, &size) == noErr else { return [] }
    var ids = [AudioObjectID](repeating: 0, count: Int(size) / MemoryLayout<AudioObjectID>.size)
    guard AudioObjectGetPropertyData(system, &devices, 0, nil, &size, &ids) == noErr else { return [] }
    return ids.filter { device in
      var streams = AudioObjectPropertyAddress(
        mSelector: kAudioDevicePropertyStreams,
        mScope: kAudioObjectPropertyScopeInput,
        mElement: kAudioObjectPropertyElementMain
      )
      var streamsSize: UInt32 = 0
      return AudioObjectGetPropertyDataSize(device, &streams, 0, nil, &streamsSize) == noErr
        && streamsSize > 0
    }
  }

  private static func isRunning(_ device: AudioObjectID) -> Bool {
    var running = address(kAudioDevicePropertyDeviceIsRunningSomewhere)
    var value: UInt32 = 0
    var size = UInt32(MemoryLayout<UInt32>.size)
    return AudioObjectGetPropertyData(device, &running, 0, nil, &size, &value) == noErr && value != 0
  }
}
