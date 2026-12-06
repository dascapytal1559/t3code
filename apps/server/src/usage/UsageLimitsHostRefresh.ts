// Fork: limits are read as host work on the provider-health interval, whose full check runs only
// while a client window wants provider status. Skipped while a window drives that check, which reads
// limits too, except a healthy OpenCode instance's: it skips the check, so its limits are not read
// here while a window is open. Readings reach clients through the provider stream.
import { resolveServerBackgroundActivitySettings } from "@t3tools/shared/backgroundActivitySettings";
import { DEFAULT_PROVIDER_HEALTH_REFRESH_INTERVAL } from "@t3tools/contracts";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";

import * as BackgroundPolicy from "../background/BackgroundPolicy.ts";
import * as ProviderRegistry from "../provider/ProviderRegistry.ts";
import * as Settings from "../serverSettings.ts";

export const run = Effect.gen(function* () {
  const settingsService = yield* Settings.ServerSettingsService;
  const providerRegistry = yield* ProviderRegistry.ProviderRegistry;
  const policy = yield* BackgroundPolicy.BackgroundPolicy;
  const shouldRead = Effect.gen(function* () {
    if (!(yield* policy.shouldRunHostWork)) return false;
    return !(yield* policy.shouldRunScopeWork({ type: "provider-status" }));
  });
  const interval = settingsService.getSettings.pipe(
    Effect.map(
      (settings) => resolveServerBackgroundActivitySettings(settings).providerHealthRefreshInterval,
    ),
    Effect.orElseSucceed(() => DEFAULT_PROVIDER_HEALTH_REFRESH_INTERVAL),
  );
  return yield* Effect.forever(
    Effect.gen(function* () {
      const wait = yield* interval;
      // A zero interval turns the periodic check off; look again in a minute.
      yield* Effect.sleep(Duration.isPositive(wait) ? wait : "60 seconds");
      if (!Duration.isPositive(yield* interval)) return;
      if (yield* shouldRead) yield* providerRegistry.refreshUsageLimits();
    }).pipe(Effect.ignoreCause({ log: true })),
  );
});

export const layer = Layer.effectDiscard(run.pipe(Effect.forkScoped));
