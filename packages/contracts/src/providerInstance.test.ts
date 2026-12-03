import * as Schema from "effect/Schema";
import { describe, expect, it } from "vite-plus/test";

import {
  ProviderDriverKind,
  ProviderInstanceEnvironmentVariable,
  providerInstanceUsageDriver,
} from "./providerInstance.ts";

const decodeEnvironmentVariable = Schema.decodeUnknownSync(ProviderInstanceEnvironmentVariable);

describe("ProviderInstanceEnvironmentVariable", () => {
  it("treats a stored reference as sensitive even when the flag is missing or false", () => {
    const secret = { provider: "onepassword", reference: "op://Private/item/field" };
    expect(decodeEnvironmentVariable({ name: "API_KEY", secret })).toMatchObject({
      value: secret,
      sensitive: true,
    });
    expect(decodeEnvironmentVariable({ name: "API_KEY", sensitive: false, secret }).sensitive).toBe(
      true,
    );
  });
});

describe("providerInstanceUsageDriver", () => {
  const acpRegistry = ProviderDriverKind.make("acpRegistry");

  it("counts the registry's Grok agent as Grok and leaves every other instance on its driver", () => {
    expect(
      providerInstanceUsageDriver({
        driver: acpRegistry,
        config: { source: "registry", agentId: "grok-build" },
      }),
    ).toBe("grok");
    expect(
      providerInstanceUsageDriver({ driver: acpRegistry, config: { agentId: "grok-build" } }),
    ).toBe("grok");
    expect(
      providerInstanceUsageDriver({
        driver: acpRegistry,
        config: { source: "local", agentId: "grok-build" },
      }),
    ).toBe("acpRegistry");
    expect(
      providerInstanceUsageDriver({ driver: acpRegistry, config: { agentId: "gemini" } }),
    ).toBe("acpRegistry");
    expect(providerInstanceUsageDriver({ driver: acpRegistry })).toBe("acpRegistry");
    expect(providerInstanceUsageDriver({ driver: ProviderDriverKind.make("cursor") })).toBe(
      "cursor",
    );
  });
});
