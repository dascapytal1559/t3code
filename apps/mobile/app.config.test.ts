import { afterEach, expect, it, vi } from "vite-plus/test";

import { BRAND_ASSET_PATHS } from "../../scripts/lib/brand-assets.ts";
import FORK_MOBILE_IDENTITY from "./src/forkIdentity.json" with { type: "json" };

// Keep config parsing independent of local env files and build credentials. Unset names stay
// absent: app.config.ts copies the result into process.env, which would store "undefined".
vi.mock("../../scripts/lib/public-config.ts", () => ({
  loadRepoEnv: () =>
    Object.fromEntries(
      ["APP_VARIANT", "T3CODE_APPLE_TEAM_ID", "T3CODE_MOBILE_BUILD_NUMBER"].flatMap((name) =>
        process.env[name] === undefined ? [] : [[name, process.env[name]]],
      ),
    ),
}));

afterEach(() => {
  vi.unstubAllEnvs();
});

async function loadConfig(variant: string | undefined, env: Record<string, string> = {}) {
  vi.resetModules();
  vi.stubEnv("APP_VARIANT", variant);
  for (const [name, value] of Object.entries(env)) vi.stubEnv(name, value);
  return (await import("./app.config.ts")).default;
}

it.each(["prod"])("rejects APP_VARIANT=%j before selecting production IDs", async (value) => {
  await expect(loadConfig(value)).rejects.toThrow(
    "APP_VARIANT must be development, preview, or production.",
  );
});

it.each([
  [undefined, FORK_MOBILE_IDENTITY.bundleIdentifier, FORK_MOBILE_IDENTITY.scheme],
  ["development", "com.t3tools.t3code.dev", "t3code-dev"],
  ["preview", "com.t3tools.t3code.preview", "t3code-preview"],
  ["production", FORK_MOBILE_IDENTITY.bundleIdentifier, FORK_MOBILE_IDENTITY.scheme],
])("uses the identifiers and scheme for APP_VARIANT=%j", async (value, identifier, scheme) => {
  const config = await loadConfig(value);
  expect(config.ios?.bundleIdentifier).toBe(identifier);
  expect(config.android?.package).toBe(identifier);
  expect(config.scheme).toBe(scheme);
});

it("names the production build as the fork, with upstream's release icon", async () => {
  const config = await loadConfig("production");
  expect(config.name).toBe(FORK_MOBILE_IDENTITY.appName);
  expect(config.ios?.icon).toBe(`../../${BRAND_ASSET_PATHS.productionIconComposerProject}`);
  expect(config.icon).toBe(`../../${BRAND_ASSET_PATHS.productionIosIconPng}`);
  expect(config.android?.icon).toBe(config.icon);
});

it.each(["development", "preview", "production"])(
  "carries none of upstream's cloud identity for APP_VARIANT=%j",
  async (value) => {
    const config = await loadConfig(value);
    expect(config.updates).toEqual({ enabled: false });
    expect(config.owner).toBeUndefined();
    expect(config.extra?.eas?.projectId).toBeUndefined();
    expect(config.ios?.appleTeamId).toBeUndefined();
    expect(config.ios?.associatedDomains).toBeUndefined();
    expect(config.android?.intentFilters).toBeUndefined();
    expect(JSON.stringify(config)).not.toContain("u.expo.dev");
    const clerk = config.plugins?.find(
      (plugin) => Array.isArray(plugin) && plugin[0] === "@clerk/expo",
    );
    expect(clerk).toEqual(["@clerk/expo", expect.objectContaining({ appleSignIn: false })]);
  },
);

it("keeps the iOS audio background mode so a voice recording survives an app switch", async () => {
  const config = await loadConfig("production");
  expect(config.ios?.infoPlist?.UIBackgroundModes).toContain("audio");
});

it("takes the Apple team and build number from the environment", async () => {
  const config = await loadConfig("production", {
    T3CODE_APPLE_TEAM_ID: "TEAM123456",
    T3CODE_MOBILE_BUILD_NUMBER: "20261130.91500",
  });
  expect(config.ios?.appleTeamId).toBe("TEAM123456");
  expect(config.ios?.buildNumber).toBe("20261130.91500");
});
