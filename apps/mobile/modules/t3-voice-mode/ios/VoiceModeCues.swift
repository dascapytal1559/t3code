import Foundation

/// The sounds that stand in for the screen. Each is a few mallet-like notes rendered at launch,
/// so they need no bundled assets, and each has its own contour so they are told apart by ear:
/// rising opens, falling closes, low is a loss, and a repeated note is a step sideways.
enum VoiceModeCue: String, CaseIterable {
  /// Voice mode turned on.
  case on
  /// Voice mode turned off.
  case off
  /// The microphone is open.
  case listen
  /// A recording was kept.
  case captured
  /// The reply went out.
  case sent
  /// A recording was thrown away.
  case discarded
  /// The message being read was dropped.
  case skipped
  /// Something failed and nothing changed.
  case error
  /// The gesture had nothing to act on.
  case nothing

  private struct Note {
    let frequency: Double
    let start: Double
    let duration: Double
    var gain: Double = 1
  }

  private var notes: [Note] {
    let c4 = 261.63, g4 = 392.00, a4 = 440.00, c5 = 523.25, d5 = 587.33, e5 = 659.25
    let g5 = 783.99, a5 = 880.00, c6 = 1046.50, a3 = 220.00
    switch self {
    case .on:
      return [Note(frequency: c5, start: 0, duration: 0.16), Note(frequency: g5, start: 0.11, duration: 0.16),
              Note(frequency: c6, start: 0.22, duration: 0.34)]
    case .off:
      return [Note(frequency: c6, start: 0, duration: 0.16), Note(frequency: g5, start: 0.11, duration: 0.16),
              Note(frequency: c5, start: 0.22, duration: 0.34)]
    case .listen:
      return [Note(frequency: e5, start: 0, duration: 0.12), Note(frequency: a5, start: 0.09, duration: 0.24)]
    case .captured:
      return [Note(frequency: a5, start: 0, duration: 0.12), Note(frequency: e5, start: 0.09, duration: 0.24)]
    case .sent:
      return [Note(frequency: c5, start: 0, duration: 0.1), Note(frequency: e5, start: 0.07, duration: 0.1),
              Note(frequency: g5, start: 0.14, duration: 0.1), Note(frequency: c6, start: 0.21, duration: 0.4)]
    case .discarded:
      return [Note(frequency: g4, start: 0, duration: 0.14), Note(frequency: c4, start: 0.11, duration: 0.34)]
    case .skipped:
      return [Note(frequency: d5, start: 0, duration: 0.08), Note(frequency: d5, start: 0.12, duration: 0.12)]
    case .error:
      return [Note(frequency: a3, start: 0, duration: 0.18), Note(frequency: a3, start: 0.22, duration: 0.3)]
    case .nothing:
      return [Note(frequency: a4, start: 0, duration: 0.07, gain: 0.5)]
    }
  }

  /// A 16-bit mono WAV of the cue.
  func wav(sampleRate: Double = 44_100) -> Data {
    let notes = self.notes
    let length = notes.map { $0.start + $0.duration }.max() ?? 0
    var samples = [Double](repeating: 0, count: Int((length + 0.05) * sampleRate))
    for note in notes {
      let first = Int(note.start * sampleRate)
      let count = Int(note.duration * sampleRate)
      for index in 0..<count where first + index < samples.count {
        let time = Double(index) / sampleRate
        // A fast attack and an exponential tail read as a struck bar, not a beep.
        let attack = min(1, time / 0.004)
        let release = min(1, (note.duration - time) / 0.015)
        let envelope = attack * release * exp(-time * 5 / note.duration)
        let phase = 2 * Double.pi * note.frequency * time
        let tone = sin(phase) + 0.22 * sin(2 * phase) + 0.07 * sin(3 * phase)
        samples[first + index] += tone * envelope * note.gain
      }
    }
    let peak = max(samples.map { abs($0) }.max() ?? 1, 0.0001)
    return Self.wav(samples: samples.map { $0 / peak * 0.55 }, sampleRate: sampleRate)
  }

  /// One second of silence, looped to keep the audio session, and so the app, running.
  static func silence(sampleRate: Double = 44_100) -> Data {
    wav(samples: [Double](repeating: 0, count: Int(sampleRate)), sampleRate: sampleRate)
  }

  private static func wav(samples: [Double], sampleRate: Double) -> Data {
    var data = Data()
    let byteCount = UInt32(samples.count * 2)
    func append<T: FixedWidthInteger>(_ value: T) {
      withUnsafeBytes(of: value.littleEndian) { data.append(contentsOf: $0) }
    }
    data.append(contentsOf: Array("RIFF".utf8))
    append(36 + byteCount)
    data.append(contentsOf: Array("WAVEfmt ".utf8))
    append(UInt32(16))
    append(UInt16(1))
    append(UInt16(1))
    append(UInt32(sampleRate))
    append(UInt32(sampleRate) * 2)
    append(UInt16(2))
    append(UInt16(16))
    data.append(contentsOf: Array("data".utf8))
    append(byteCount)
    for sample in samples {
      append(Int16(max(-1, min(1, sample)) * Double(Int16.max)))
    }
    return data
  }
}
