import { assert, describe } from "@effect/vitest";

import { createOxlintRuleHarness } from "../test/utils.ts";

const rule = createOxlintRuleHarness("t3code/no-react-native-import-all", {
  filename: "fixture.ts",
});

describe("t3code/no-react-native-import-all", () => {
  rule.valid(
    "allows named, default and type-only imports",
    `import { Platform } from "react-native";
import ReactNative from "react-native";
import type * as RN from "react-native";
export { Platform } from "react-native";
type Color = import("react-native").ColorValue;`,
  );

  // The 2.5.0 camera crash: pickComposerMedia's simulator check loaded Platform this way.
  rule.invalid(
    "reports a dynamic import",
    `const { Platform } = await import("react-native");`,
    (output) => {
      assert.match(output, /PushNotificationIOS/);
      assert.match(output, /import \{ Platform \} from "react-native"/);
    },
  );

  rule.invalid("reports a namespace import", `import * as RN from "react-native";`, (output) => {
    assert.match(output, /importAll/);
  });

  rule.invalid("reports an export-all", `export * from "react-native";`, (output) => {
    assert.match(output, /importAll/);
  });
});
