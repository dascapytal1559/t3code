import AppIntents
import Foundation

/// Where an Action button press goes: voice mode's session while it runs, nowhere otherwise.
/// Only touched on the main thread, where the session starts and stops and the intent performs.
enum VoiceModeActionButton {
  nonisolated(unsafe) static var receiver: ((Double) -> Void)?
}

/// One press of the Action button for voice mode. It only hands the press over and returns, with
/// no dialog: iOS ignores a press while the last one's action still runs, and an action that
/// answered with a dialog has been seen to run twice for one press.
struct VoiceReplyIntent: AppIntent, LiveActivityIntent {
  static let title: LocalizedStringResource = "Voice Reply"
  static let description = IntentDescription(
    "With voice mode on and the app on screen: one press pauses the reading or ends a recording, two start a reply or send it, three skip the message or throw the recording away. Says whether voice mode took the press, so a shortcut can do something else when it is off."
  )

  @MainActor
  func perform() async throws -> some IntentResult & ReturnsValue<Bool> {
    guard let receiver = VoiceModeActionButton.receiver else { return .result(value: false) }
    // The moment of the press where iOS gives it, so the gap between presses leaves out delivery.
    let at = systemContext.preciseTimestamp ?? Date()
    receiver(at.timeIntervalSince1970 * 1000)
    return .result(value: true)
  }
}

struct VoiceReplyShortcuts: AppShortcutsProvider {
  static var appShortcuts: [AppShortcut] {
    AppShortcut(
      intent: VoiceReplyIntent(),
      phrases: ["Voice reply in \(.applicationName)"],
      shortTitle: "Voice Reply",
      systemImageName: "mic.fill"
    )
  }
}
