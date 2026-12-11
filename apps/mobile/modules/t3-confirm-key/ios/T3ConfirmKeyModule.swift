import ExpoModulesCore

/// Fork: confirm cards' key. See `ConfirmKey`.
public class T3ConfirmKeyModule: Module {
  public func definition() -> ModuleDefinition {
    Name("T3ConfirmKey")

    AsyncFunction("make") { () -> [String: Any] in
      do {
        let made = try ConfirmKey.make()
        return ["ok": true, "key": made.key, "publicKey": made.publicKey]
      } catch {
        return Self.refusal(error)
      }
    }

    AsyncFunction("sign") { (key: String, statement: String, prompt: String) -> [String: Any] in
      do {
        let signature = try ConfirmKey.sign(key: key, statement: statement, prompt: prompt)
        return ["ok": true, "signature": signature]
      } catch {
        return Self.refusal(error)
      }
    }
  }

  /// An empty message: the owner closed Face ID.
  private static func refusal(_ error: Error) -> [String: Any] {
    switch error {
    case ConfirmKey.Failure.cancelled: ["ok": false, "message": ""]
    case ConfirmKey.Failure.failed(let message): ["ok": false, "message": message]
    default: ["ok": false, "message": error.localizedDescription]
    }
  }
}
