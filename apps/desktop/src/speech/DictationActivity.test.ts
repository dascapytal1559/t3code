import { describe, expect, it } from "vite-plus/test";

import { dictatingApp } from "./DictationActivity.ts";

describe("dictatingApp", () => {
  it("names a dictation app among the apps recording, and only a dictation app", () => {
    expect(dictatingApp('["com.hnc.Discord","ru.starmel.OpenSuperWhisper"]')).toBe(
      "OpenSuperWhisper",
    );
    expect(dictatingApp('["com.hnc.Discord","com.apple.replayd"]')).toBeNull();
    expect(dictatingApp("[]")).toBeNull();
  });

  it("skips a line that is not a list of bundle ids", () => {
    expect(dictatingApp("1")).toBeUndefined();
    expect(dictatingApp('{"value":"x"}')).toBeUndefined();
    expect(dictatingApp("")).toBeUndefined();
  });
});
