import Foundation

// `make` prints a new key; `sign` reads {key, statement, prompt} on stdin and prints a signature.
// Exits 2 when the owner closed the prompt; another failure prints the system's words on stderr.

struct SignRequest: Decodable {
  let key: String
  let statement: String
  let prompt: String
}

func print(json: [String: String]) throws {
  FileHandle.standardOutput.write(try JSONEncoder().encode(json))
}

do {
  switch CommandLine.arguments.dropFirst().first {
  case "make":
    let made = try ConfirmKey.make()
    try print(json: ["key": made.key, "publicKey": made.publicKey])
  case "sign":
    let input = FileHandle.standardInput.readDataToEndOfFile()
    let request = try JSONDecoder().decode(SignRequest.self, from: input)
    let signature = try ConfirmKey.sign(
      key: request.key, statement: request.statement, prompt: request.prompt)
    try print(json: ["signature": signature])
  default:
    throw ConfirmKey.Failure.failed("Usage: make | sign")
  }
} catch ConfirmKey.Failure.cancelled {
  exit(2)
} catch ConfirmKey.Failure.failed(let message) {
  FileHandle.standardError.write(Data(message.utf8))
  exit(1)
} catch {
  FileHandle.standardError.write(Data(error.localizedDescription.utf8))
  exit(1)
}
