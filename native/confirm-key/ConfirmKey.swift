import CryptoKit
import Foundation
import LocalAuthentication

// Shared with apps/mobile/modules/t3-confirm-key by symlink.
/// A P-256 key only this device's Secure Enclave can use, and only after the owner is recognised.
enum ConfirmKey {
  struct Made {
    /// Opaque to every machine but this one, so it needs no keychain.
    let key: String
    let publicKey: String
  }

  enum Failure: Error {
    /// The owner closed the prompt.
    case cancelled
    case failed(String)
  }

  #if os(iOS)
    // A face added later is not the one that was enrolled.
    private static let recognised: SecAccessControlCreateFlags = [.privateKeyUsage, .biometryCurrentSet]
  #else
    // macOS asks for the password where Touch ID is not there, such as with the lid shut.
    private static let recognised: SecAccessControlCreateFlags = [.privateKeyUsage, .userPresence]
  #endif

  static func make() throws -> Made {
    guard SecureEnclave.isAvailable else {
      throw Failure.failed("This device has no Secure Enclave.")
    }
    #if os(iOS)
      // Says why in words, such as Face ID not being set up or not allowed for this app.
      var problem: NSError?
      guard LAContext().canEvaluatePolicy(.deviceOwnerAuthenticationWithBiometrics, error: &problem)
      else {
        throw Failure.failed(problem?.localizedDescription ?? "Face ID is not available.")
      }
    #endif
    var error: Unmanaged<CFError>?
    guard
      let access = SecAccessControlCreateWithFlags(
        nil, kSecAttrAccessibleWhenUnlockedThisDeviceOnly, recognised, &error)
    else {
      throw Failure.failed(error?.takeRetainedValue().localizedDescription ?? "No access control.")
    }
    do {
      let key = try SecureEnclave.P256.Signing.PrivateKey(accessControl: access)
      return Made(
        key: key.dataRepresentation.base64EncodedString(),
        publicKey: key.publicKey.derRepresentation.base64EncodedString())
    } catch {
      throw Failure.failed(error.localizedDescription)
    }
  }

  /// Blocks behind the system's prompt, which reads `prompt`. Signs the statement's exact bytes.
  static func sign(key: String, statement: String, prompt: String, context: LAContext = LAContext())
    throws -> String
  {
    guard let kept = Data(base64Encoded: key) else { throw Failure.failed("The key is unreadable.") }
    context.localizedReason = prompt
    do {
      let signer = try SecureEnclave.P256.Signing.PrivateKey(
        dataRepresentation: kept, authenticationContext: context)
      return try signer.signature(for: Data(statement.utf8)).derRepresentation.base64EncodedString()
    } catch {
      throw wasCancelled(error) ? Failure.cancelled : Failure.failed(error.localizedDescription)
    }
  }

  /// The prompt's own error can arrive wrapped in the Secure Enclave's.
  private static func wasCancelled(_ error: Error) -> Bool {
    let closed = [LAError.userCancel, .appCancel, .systemCancel].map(\.rawValue)
    var next: NSError? = error as NSError
    while let current = next {
      if current.domain == LAError.errorDomain, closed.contains(current.code) { return true }
      if current.domain == NSOSStatusErrorDomain, current.code == Int(errSecUserCanceled) { return true }
      next = current.userInfo[NSUnderlyingErrorKey] as? NSError
    }
    return false
  }
}
