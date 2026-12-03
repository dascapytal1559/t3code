import { describe, expect, it } from "vite-plus/test";

import { voiceModeDiagnostics } from "./voiceModeDiagnostics";

describe("voiceModeDiagnostics", () => {
  it("names the microphone and what was received, as iOS names them", () => {
    expect(voiceModeDiagnostics({ input: null, received: [] })).toBe("mic none · nothing received");
    expect(
      voiceModeDiagnostics({
        input: { port: "BluetoothHFP", highQuality: true },
        received: [
          { count: 4, signal: "pause" },
          { count: 5, signal: "muted" },
        ],
      }),
    ).toBe("mic BluetoothHFP high quality · #4 pause, #5 muted");
  });
});
