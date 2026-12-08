import CoreAudio
import Foundation

/// Reports which apps on the Mac are recording, by bundle id, such as a dictation app holding the
/// microphone. CoreAudio calls back on every change, so nothing polls.
enum RecordingApps {
  private static let queue = DispatchQueue(label: "t3.recording-apps")
  private static var devices: [AudioObjectID] = []
  private static var processes: [AudioObjectID] = []
  private static var reported: [String]?

  /// Writes a JSON array of bundle ids on a line of its own now and on every change, until stdin closes.
  static func watch() async {
    queue.sync {
      let system = AudioObjectID(kAudioObjectSystemObject)
      var deviceList = address(kAudioHardwarePropertyDevices)
      AudioObjectAddPropertyListenerBlock(system, &deviceList, queue) { _, _ in rewatchDevices() }
      var processList = address(kAudioHardwarePropertyProcessObjectList)
      AudioObjectAddPropertyListenerBlock(system, &processList, queue) { _, _ in report() }
      rewatchDevices()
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

  /// A device that can record starting or stopping is the dependable sign, so each one is followed.
  /// A removed device takes its listener with it.
  private static func rewatchDevices() {
    let current = objects(kAudioHardwarePropertyDevices).filter(hasInput)
    for device in current where !devices.contains(device) {
      var running = address(kAudioDevicePropertyDeviceIsRunningSomewhere)
      AudioObjectAddPropertyListenerBlock(device, &running, queue) { _, _ in report() }
    }
    devices = current
    report()
  }

  /// Reads which apps record now. CoreAudio never announces an app's input flag itself, only the
  /// app starting to run or changing devices, so those are followed too: they catch an app joining
  /// a device another app already holds.
  private static func report() {
    let current = objects(kAudioHardwarePropertyProcessObjectList)
    for process in current where !processes.contains(process) {
      for selector in [kAudioProcessPropertyIsRunning, kAudioProcessPropertyDevices] {
        var property = address(selector)
        AudioObjectAddPropertyListenerBlock(process, &property, queue) { _, _ in report() }
      }
    }
    processes = current
    let recording = Set(current.filter(isRecording).compactMap(bundleID)).sorted()
    guard recording != reported, let line = try? JSONEncoder().encode(recording) else { return }
    reported = recording
    FileHandle.standardOutput.write(line + Data("\n".utf8))
  }

  private static func objects(_ selector: AudioObjectPropertySelector) -> [AudioObjectID] {
    var list = address(selector)
    var size: UInt32 = 0
    let system = AudioObjectID(kAudioObjectSystemObject)
    guard AudioObjectGetPropertyDataSize(system, &list, 0, nil, &size) == noErr else { return [] }
    var ids = [AudioObjectID](repeating: 0, count: Int(size) / MemoryLayout<AudioObjectID>.size)
    guard AudioObjectGetPropertyData(system, &list, 0, nil, &size, &ids) == noErr else { return [] }
    return ids
  }

  private static func hasInput(_ device: AudioObjectID) -> Bool {
    var streams = AudioObjectPropertyAddress(
      mSelector: kAudioDevicePropertyStreams,
      mScope: kAudioObjectPropertyScopeInput,
      mElement: kAudioObjectPropertyElementMain
    )
    var size: UInt32 = 0
    return AudioObjectGetPropertyDataSize(device, &streams, 0, nil, &size) == noErr && size > 0
  }

  private static func isRecording(_ process: AudioObjectID) -> Bool {
    var input = address(kAudioProcessPropertyIsRunningInput)
    var value: UInt32 = 0
    var size = UInt32(MemoryLayout<UInt32>.size)
    return AudioObjectGetPropertyData(process, &input, 0, nil, &size, &value) == noErr && value != 0
  }

  private static func bundleID(_ process: AudioObjectID) -> String? {
    var property = address(kAudioProcessPropertyBundleID)
    var value: Unmanaged<CFString>?
    var size = UInt32(MemoryLayout<Unmanaged<CFString>?>.size)
    guard AudioObjectGetPropertyData(process, &property, 0, nil, &size, &value) == noErr,
      let id = value?.takeRetainedValue() as String?, !id.isEmpty
    else { return nil }
    return id
  }
}
