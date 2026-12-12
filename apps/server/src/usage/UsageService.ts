// oxlint-disable-next-line effecttsgo/node-builtin-import -- A synchronous digest inside the pure usage summary builder.
import * as NodeCrypto from "node:crypto";
import {
  type ProjectId,
  defaultInstanceIdForDriver,
  GROK_USAGE_DRIVER,
  providerInstanceConfigEnabledFlag,
  type ProviderInstanceConfig,
  ProviderInstanceId,
  providerInstanceUsageDriver,
  resolveProviderInstanceEnabled,
  type UsageAccessRequest,
  USAGE_CONTRACT_VERSION,
  type ServerSettings as ServerSettingsValue,
  type UsageProviderKind,
  type UsageSource,
  type UsageExportRecord,
  type UsageOriginReasonUsage,
  type UsagePricing,
  UsageSummary,
  type UsageSummaryInput,
  type UsageCloseResult,
  UsageDay,
  UsageReadError,
} from "@t3tools/contracts";
import * as HostProcess from "@t3tools/shared/HostProcess";
import * as Cause from "effect/Cause";
import * as Clock from "effect/Clock";
import * as Context from "effect/Context";
import * as DateTime from "effect/DateTime";
import * as Deferred from "effect/Deferred";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as Fiber from "effect/Fiber";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Path from "effect/Path";
import * as Schema from "effect/Schema";
import * as Semaphore from "effect/Semaphore";
import * as SqlClient from "effect/sql/SqlClient";
import { HttpClient, HttpClientResponse } from "effect/http";

import { writeFileStringAtomically } from "@t3tools/shared/atomicWrite";
import { formatMalformedUsageWarning } from "@t3tools/shared/usageFormat";
import * as ServerConfig from "../config.ts";
import * as ServerSettings from "../serverSettings.ts";
import { BUILT_IN_USAGE_DRIVERS, type BuiltInUsageReadersEnv } from "../provider/builtInDrivers.ts";
import type { ProviderDriver } from "@t3tools/provider-core/server/driver";
import { mergeProviderInstanceEnvironment } from "@t3tools/provider-core/server/instanceEnvironment";
import { expandHomePath } from "@t3tools/provider-core/server/pathExpansion";
import { grokHome } from "@t3tools/provider-acp-registry/server";
import type {
  ProviderUsageInstance,
  TranscriptUsageFormat,
  UsageRecord,
} from "@t3tools/provider-core/server/usage";
import { grokUsageFormat } from "./grokTranscriptUsage.ts";
import {
  canonicalModelFilter,
  makeUsageDayFormatter,
  preAggregateFileRecords,
  resolveModelAliases,
  toUsageExportRecord,
  usageTimestampFilter,
  UsageAggregator,
  type CountedRecord,
  type PreAggregatedFileRollup,
} from "./usageAggregation.ts";
import * as UsageClose from "./UsageClose.ts";
import * as UsageOrigins from "./UsageOrigins.ts";
import {
  groupsPlaceWork,
  makeUsageWork,
  sharedWorkOf,
  workGroupColorsOf,
  USAGE_SESSION_FOLDERS_FILE_NAME,
  type WorkClaimedTurn,
  type WorkFolders,
  type WorkSession,
  type WorkWorktree,
} from "./usageWork.ts";
import { readUsageAnnotations, USAGE_ANNOTATIONS_FILE_NAME } from "./usageAnnotations.ts";
import {
  discoverUsageArchive,
  upgradeArchivedScanCache,
  type ArchivedScanCache,
  type UsageArchiveLabel,
} from "./usageArchive.ts";
import {
  createOverrideRateTable,
  isUnlistedModel,
  parseRateTable,
  type RateTable,
} from "./usagePricing.ts";
import { piLaunchSessionDir } from "@t3tools/provider-pi/server/usage";
import {
  DESKTOP_HOST_SCOPE_ENV,
  hashCacheDiscriminator,
  listTranscriptFiles,
  readDirectoryVolumeId,
  readPhysicalSourceId,
  readTranscriptRecords,
} from "./usageTranscriptReader.ts";
import {
  decodeScanCache,
  dedupeWithinFile,
  LEGACY_SCAN_CACHE_FILE_NAMES,
  makeScanCacheWriter,
  SCAN_CACHE_FILE_NAME,
  type CachedFile,
  type ScanCache,
} from "./usageScanCache.ts";

const LITELLM_RATES_URL =
  "https://raw.githubusercontent.com/BerriAI/litellm/main/model_prices_and_context_window.json";
const LITELLM_RATES_API_URL =
  "https://api.github.com/repos/BerriAI/litellm/contents/model_prices_and_context_window.json?ref=main";

const RATES_TTL_MS = 24 * 60 * 60 * 1000;

const RATES_REFRESH_FLOOR_MS = 60 * 1000;

// mtime slack includes writes just before local midnight on the window's first day.
const MTIME_SLACK_MS = 36 * 60 * 60 * 1000;
const MAX_HOURLY_WINDOW_MS = 24 * 60 * 60 * 1000;

const STALE_TEMP_DIRECTORY_MS = 60 * 60 * 1000;

const TRANSCRIPT_READ_CONCURRENCY = 4;
const TRANSCRIPT_DIR_CONCURRENCY = 4;
const PERSIST_DEBOUNCE_MS = 2_000;
const SUMMARY_CACHE_CAPACITY = 16;
const PERSISTED_SUMMARY_LIMIT = 6;
const SUMMARY_DISK_CACHE_FILE_NAME = "usage-summary-cache-v1.json";
const FILE_ROLLUP_CONTEXT_LIMIT = 2;

const transcriptReaders = BUILT_IN_USAGE_DRIVERS.flatMap((driver) =>
  driver.usage?.kind === "transcripts" ? [{ driver, reader: driver.usage }] : [],
);

const scanReaders = BUILT_IN_USAGE_DRIVERS.flatMap((driver) =>
  driver.usage?.kind === "scan" ? [{ driver, reader: driver.usage }] : [],
);

const providerRateModels = new Map(
  BUILT_IN_USAGE_DRIVERS.flatMap(({ usage }) =>
    usage?.rateModel === undefined ? [] : [[usage.provider, usage.rateModel] as const],
  ),
);

const transcriptFormats = new Map(
  transcriptReaders.map(({ reader }) => [reader.provider, reader.format] as const),
);
transcriptFormats.set("grok", grokUsageFormat);

interface TranscriptSource {
  readonly provider: UsageProviderKind;
  readonly format: TranscriptUsageFormat<unknown>;
  readonly dir: string;
  readonly volumeId: string;
  readonly physicalSourceId?: string;
  readonly fileName?: string;
  readonly archive?: UsageArchiveLabel;
}

const RatesCacheFile = Schema.Struct({
  fetchedAtMs: Schema.Number,
  document: Schema.Unknown,
});
const decodeRatesCache = Schema.decodeUnknownEffect(Schema.fromJsonString(RatesCacheFile));
const encodeRatesCache = Schema.encodeEffect(Schema.fromJsonString(RatesCacheFile));

const PersistedSummaryCacheFile = Schema.Struct({
  version: Schema.Literal(1),
  contractVersion: Schema.Number,
  scanCacheSize: Schema.Number,
  scanCacheMtimeMs: Schema.Number,
  ratesCacheSize: Schema.Number,
  ratesCacheMtimeMs: Schema.Number,
  entries: Schema.Array(
    Schema.Struct({
      key: Schema.String,
      summary: UsageSummary,
    }),
  ),
});
const decodePersistedSummaryCache = Schema.decodeUnknownEffect(
  Schema.fromJsonString(PersistedSummaryCacheFile),
);
const encodePersistedSummaryCache = Schema.encodeEffect(
  Schema.fromJsonString(PersistedSummaryCacheFile),
);

const ScanCacheJson = Schema.fromJsonString(Schema.Unknown);
const decodeScanCacheFile = Schema.decodeUnknownEffect(ScanCacheJson);
const encodeUsageRecordKey = Schema.encodeSync(ScanCacheJson);
const CachedSource = Schema.Struct({ dir: Schema.String, volumeId: Schema.String });

// The retired Grok driver always resolves as disabled, so its usage follows the saved flags instead.
function grokInstanceEnabled(
  instance: Pick<ProviderInstanceConfig, "enabled" | "config">,
): boolean {
  const configEnabled = providerInstanceConfigEnabledFlag(instance.config);
  return (
    instance.enabled !== false &&
    configEnabled !== false &&
    (instance.enabled === true || configEnabled === true)
  );
}

function isLaterRead(a: CachedFile, b: CachedFile): boolean {
  return a.mtimeMs > b.mtimeMs || (a.mtimeMs === b.mtimeMs && a.size > b.size);
}

const sharedSessionProviders: ReadonlySet<UsageProviderKind> = new Set(
  transcriptReaders.flatMap(({ reader }) =>
    reader.format.sharedSessionsAcrossFiles ? [reader.provider] : [],
  ),
);

interface FileMeta {
  readonly minTimestampMs: number;
  readonly maxTimestampMs: number;
  readonly uniqueDedupeKeys: readonly string[];
  readonly hasDedupeKey: boolean;
  readonly allHaveDedupeKey: boolean;
  readonly hasInternalDuplicateKey: boolean;
  readonly hasUnresolvedTier: boolean;
  readonly models: readonly { readonly model: string; readonly rateModel?: string }[];
  readonly sessionIds: readonly string[];
  isolatedAtCollisionVersion: number;
  isolated: boolean;
}

const fileMetaCache = new WeakMap<CachedFile, FileMeta>();

function getFileMeta(entry: CachedFile): FileMeta {
  let meta = fileMetaCache.get(entry);
  if (meta !== undefined) return meta;
  let minTimestampMs = Number.POSITIVE_INFINITY;
  let maxTimestampMs = Number.NEGATIVE_INFINITY;
  let hasUnresolvedTier = false;
  let allHaveDedupeKey = true;
  let hasInternalDuplicateKey = false;
  const dedupeKeys = new Set<string>();
  const sessionIds = new Set<string>();
  const modelSeen = new Set<string>();
  const models: Array<{ readonly model: string; readonly rateModel?: string }> = [];
  const visit = (records: readonly UsageRecord[]) => {
    for (const record of records) {
      if (record.timestampMs < minTimestampMs) minTimestampMs = record.timestampMs;
      if (record.timestampMs > maxTimestampMs) maxTimestampMs = record.timestampMs;
      if (record.dedupeKey !== null) {
        if (dedupeKeys.has(record.dedupeKey)) hasInternalDuplicateKey = true;
        else dedupeKeys.add(record.dedupeKey);
      } else {
        allHaveDedupeKey = false;
      }
      if (record.unresolvedServiceTierTurnId !== undefined) hasUnresolvedTier = true;
      if (record.sessionId.length > 0) sessionIds.add(record.sessionId);
      const modelKey =
        record.rateModel === undefined ? record.model : `${record.model}\0${record.rateModel}`;
      if (!modelSeen.has(modelKey)) {
        modelSeen.add(modelKey);
        models.push(
          record.rateModel === undefined
            ? { model: record.model }
            : { model: record.model, rateModel: record.rateModel },
        );
      }
    }
  };
  visit(entry.records);
  visit(entry.tailRecords);
  const uniqueDedupeKeys = [...dedupeKeys];
  meta = {
    minTimestampMs,
    maxTimestampMs,
    uniqueDedupeKeys,
    hasDedupeKey: uniqueDedupeKeys.length > 0,
    allHaveDedupeKey,
    hasInternalDuplicateKey,
    hasUnresolvedTier,
    models,
    sessionIds: [...sessionIds],
    isolatedAtCollisionVersion: -1,
    isolated: false,
  };
  fileMetaCache.set(entry, meta);
  return meta;
}

// Only shared sessions need cross-file dedupe; per-file occurrence counts make other keys unique.
function sharedSessions(
  files: readonly {
    readonly records: readonly UsageRecord[];
    readonly cached?: CachedFile;
  }[],
): ReadonlySet<string> {
  const firstFile = new Map<string, number>();
  const shared = new Set<string>();
  for (const [index, file] of files.entries()) {
    if (file.cached !== undefined) {
      if (!sharedSessionProviders.has(file.cached.provider)) continue;
      for (const sessionId of getFileMeta(file.cached).sessionIds) {
        const first = firstFile.get(sessionId);
        if (first === undefined) firstFile.set(sessionId, index);
        else if (first !== index) shared.add(sessionId);
      }
      continue;
    }
    let previous = "";
    for (const { provider, sessionId } of file.records) {
      if (!sharedSessionProviders.has(provider) || sessionId === previous || sessionId.length === 0)
        continue;
      previous = sessionId;
      const first = firstFile.get(sessionId);
      if (first === undefined) firstFile.set(sessionId, index);
      else if (first !== index) shared.add(sessionId);
    }
  }
  return shared;
}
const decodeCachedSources = Schema.decodeUnknownOption(
  Schema.Struct({
    sources: Schema.Record(Schema.String, CachedSource),
    coveredSince: Schema.optional(Schema.Record(Schema.String, Schema.Number)),
  }),
);

export class UsageService extends Context.Service<
  UsageService,
  {
    readonly readSummary: (input: UsageSummaryInput) => Effect.Effect<UsageSummary, UsageReadError>;
    /** The window's usage by why it counts to the phone or computer; fails when origins are unreadable. */
    readonly readOriginReasons: (
      input: Pick<UsageSummaryInput, "sinceDay" | "untilDay" | "timeZone">,
    ) => Effect.Effect<readonly UsageOriginReasonUsage[], UsageReadError>;
    /** The window's records one by one, oldest first, as the summary counts them. */
    readonly readRecords: (
      input: Pick<UsageSummaryInput, "sinceDay" | "untilDay" | "timeZone">,
    ) => Effect.Effect<readonly UsageExportRecord[], UsageReadError>;
    readonly refreshRates: Effect.Effect<UsagePricing>;
    /**
     * Closes Usage's labels now through `throughMs`, as the daily close would, instead of waiting
     * for it; the daily close continues from there. A dry run says what it would write.
     */
    readonly closeThrough: (input: {
      readonly throughMs: number;
      readonly dryRun: boolean;
    }) => Effect.Effect<UsageCloseResult, UsageClose.UsageCloseError>;
  }
>()("t3/usage/UsageService") {}

export const make = Effect.gen(function* () {
  const serviceScope = yield* Effect.scope;
  const fileSystem = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const config = yield* ServerConfig.ServerConfig;
  const settingsService = yield* ServerSettings.ServerSettingsService;
  const httpClient = yield* HttpClient.HttpClient;
  const hostEnvironment = yield* HostProcess.Environment;
  const hostPlatform = yield* HostProcess.Platform;
  const hostScope = hostEnvironment[DESKTOP_HOST_SCOPE_ENV]?.trim();
  // A mount or a directory's on-disk name does not change under a running server.
  // A miss is not cached: the directory may not exist yet.
  const physicalSourceIds = new Map<string, Promise<string | undefined>>();
  const physicalSourceId = (dir: string) =>
    Effect.promise(() => {
      const cached = physicalSourceIds.get(dir);
      if (cached !== undefined) return cached;
      const id = readPhysicalSourceId(dir, hostScope, hostPlatform);
      physicalSourceIds.set(dir, id);
      void id.then((resolved) => {
        if (resolved === undefined && physicalSourceIds.get(dir) === id) {
          physicalSourceIds.delete(dir);
        }
      });
      return id;
    });
  const hostname = yield* HostProcess.Hostname;
  const readerContext = yield* Effect.context<BuiltInUsageReadersEnv>();
  const usageOrigins = yield* UsageOrigins.UsageOrigins;
  const sql = yield* SqlClient.SqlClient;

  const fileCache: ScanCache = new Map();
  let fileCacheVersion = 0;
  let persistedFileCacheVersion = -1;
  let dedupeCollisionVersion = 0;
  const dedupeKeyCounts = new Map<string, number>();
  const fileRollupCache = new WeakMap<CachedFile, Map<string, PreAggregatedFileRollup>>();

  const removeDedupeCounts = (entry: CachedFile) => {
    for (const key of getFileMeta(entry).uniqueDedupeKeys) {
      const count = dedupeKeyCounts.get(key);
      if (count === undefined) continue;
      if (count <= 1) dedupeKeyCounts.delete(key);
      else {
        dedupeKeyCounts.set(key, count - 1);
        if (count === 2) dedupeCollisionVersion += 1;
      }
    }
  };
  const addDedupeCounts = (entry: CachedFile) => {
    for (const key of getFileMeta(entry).uniqueDedupeKeys) {
      const next = (dedupeKeyCounts.get(key) ?? 0) + 1;
      dedupeKeyCounts.set(key, next);
      if (next === 2) dedupeCollisionVersion += 1;
    }
  };
  const setFileCache = (filePath: string, entry: CachedFile) => {
    const previous = fileCache.get(filePath);
    if (previous !== undefined) {
      removeDedupeCounts(previous);
      if (previous.provider !== entry.provider) {
        // Another provider took over this path in fileCache; invalidate the old provider's
        // freshness markers for enclosing directories so maxStaleMs cannot reuse empty cache.
        const prevPrefix = `${previous.provider}\0`;
        for (const key of lastFullScans.keys()) {
          if (
            key.startsWith(prevPrefix) &&
            isWithinDirectory(filePath, key.slice(prevPrefix.length))
          ) {
            lastFullScans.delete(key);
          }
        }
      }
    }
    addDedupeCounts(entry);
    fileCache.set(filePath, entry);
    fileCacheVersion += 1;
    if (scanCacheLoaded) scanCacheChangedSinceBoot = true;
  };
  const deleteFileCache = (filePath: string): boolean => {
    const previous = fileCache.get(filePath);
    if (previous === undefined) return false;
    removeDedupeCounts(previous);
    fileCache.delete(filePath);
    fileCacheVersion += 1;
    if (scanCacheLoaded) scanCacheChangedSinceBoot = true;
    return true;
  };
  const isIsolatedCachedFile = (entry: CachedFile): boolean => {
    if (entry.tailRecords.length > 0) return false;
    const meta = getFileMeta(entry);
    if (meta.hasUnresolvedTier || meta.hasInternalDuplicateKey) return false;
    if (meta.isolatedAtCollisionVersion === dedupeCollisionVersion) return meta.isolated;
    let isolated = true;
    for (const key of meta.uniqueDedupeKeys) {
      if (dedupeKeyCounts.get(key) !== 1) {
        isolated = false;
        break;
      }
    }
    meta.isolated = isolated;
    meta.isolatedAtCollisionVersion = dedupeCollisionVersion;
    return isolated;
  };

  // Reads from concurrent windows can still hold the original record after it is corrected.
  const resolvedRecords = new WeakMap<UsageRecord, UsageRecord>();
  const correctedRecord = (record: UsageRecord) => resolvedRecords.get(record) ?? record;
  const correctedBatch = (records: readonly UsageRecord[]) =>
    records.some((record) => resolvedRecords.has(record)) ? records.map(correctedRecord) : records;
  const sourceCache = new Map<string, typeof CachedSource.Type>();
  // Earliest window start a complete scan read each transcript directory from.
  const coveredSince = new Map<string, number>();
  // Recent completed disk scans per transcript directory (widest + latest) for `maxStaleMs` reuse.
  const lastFullScans = new Map<
    string,
    Array<{ readonly scannedAtMs: number; readonly windowStartMs: number }>
  >();
  let lastScanReaderFreshAtMs = 0;
  const coverageKey = (source: TranscriptSource) => `${source.provider}\0${source.dir}`;
  let cacheDirty = false;
  const cover = (source: TranscriptSource, windowStartMs: number) => {
    if ((coveredSince.get(coverageKey(source)) ?? Infinity) <= windowStartMs) return;
    coveredSince.set(coverageKey(source), windowStartMs);
    cacheDirty = true;
  };
  const recordFullScan = (source: TranscriptSource, windowStartMs: number, scannedAtMs: number) => {
    const key = coverageKey(source);
    const current = lastFullScans.get(key) ?? [];
    // Drop entries superseded by this scan (narrower or equal window, older timestamp) and cap history.
    const kept = current.filter((entry) => entry.windowStartMs < windowStartMs).slice(-31);
    kept.push({ scannedAtMs, windowStartMs });
    lastFullScans.set(key, kept);
  };
  const freshFullScanAtMs = (
    source: TranscriptSource,
    windowStartMs: number,
    nowMs: number,
    maxStaleMs: number,
  ): number | undefined => {
    const entries = lastFullScans.get(coverageKey(source));
    if (entries === undefined) return undefined;
    let newest: number | undefined;
    for (const entry of entries) {
      if (entry.windowStartMs <= windowStartMs && nowMs - entry.scannedAtMs <= maxStaleMs) {
        if (newest === undefined || entry.scannedAtMs > newest) newest = entry.scannedAtMs;
      }
    }
    return newest;
  };
  const isWithinDirectory = (filePath: string, dir: string) => {
    const relative = path.relative(dir, filePath);
    return relative !== ".." && !relative.startsWith(".." + path.sep) && !path.isAbsolute(relative);
  };

  const ratesCachePath = path.join(config.stateDir, "usage-model-rates.json");
  const scanCachePath = path.join(config.stateDir, SCAN_CACHE_FILE_NAME);
  const summaryCachePath = path.join(config.stateDir, SUMMARY_DISK_CACHE_FILE_NAME);
  const statFingerprint = (filePath: string) =>
    fileSystem.stat(filePath).pipe(
      Effect.map((info) => ({
        size: Number(info.size),
        mtimeMs: Option.getOrUndefined(info.mtime)?.getTime() ?? 0,
      })),
      Effect.catchCause(() => Effect.succeed({ size: 0, mtimeMs: 0 })),
    );
  const writeCacheFile = (filePath: string, contents: string | Iterable<string>) =>
    writeFileStringAtomically({ filePath, contents }).pipe(
      Effect.provideService(FileSystem.FileSystem, fileSystem),
      Effect.provideService(Path.Path, path),
    );
  const hostIdPath = path.join(config.baseDir, "usage-host-id");
  const explicitHostId = hostEnvironment["T3CODE_HOST_ID"]?.trim();
  const hostId =
    explicitHostId ||
    (yield* fileSystem.readFileString(hostIdPath).pipe(
      Effect.catchIf(
        (error) => error.reason._tag === "NotFound",
        () =>
          Effect.scoped(
            Effect.gen(function* () {
              yield* fileSystem.makeDirectory(config.baseDir, { recursive: true });
              const tempDirectory = yield* fileSystem.makeTempDirectoryScoped({
                directory: config.baseDir,
                prefix: "usage-host-id.",
              });
              const tempFile = path.join(tempDirectory, "identity");
              yield* fileSystem.writeFileString(tempFile, `${hostname}\n`);
              // Publish complete contents without replacing another initializer's identity.
              yield* fileSystem.link(tempFile, hostIdPath).pipe(
                Effect.catchIf(
                  (error) => error.reason._tag === "AlreadyExists",
                  () => Effect.void,
                ),
              );
              return yield* fileSystem.readFileString(hostIdPath);
            }),
          ),
      ),
      Effect.map((value) => value.trim() || hostname),
      Effect.orElseSucceed(() => hostname),
    ));
  let rates: RateTable = new Map();
  let ratesVersion = 0;
  let persistedRatesVersion = 0;
  let ratesFileUpdatedSinceBoot = false;
  let ratesFetchedAtMs: number | null = null;
  let ratesLastFailedAtMs: number | null = null;
  let ratesStatus: UsagePricing["status"] = "unavailable";
  let backgroundRatesRefreshRunning = false;
  const ratesLock = yield* Semaphore.make(1);

  const pricing = (): UsagePricing => ({
    status: ratesStatus,
    source: LITELLM_RATES_URL,
    fetchedAt:
      ratesFetchedAtMs === null ? null : DateTime.formatIso(DateTime.makeUnsafe(ratesFetchedAtMs)),
    knownModels: rates.size,
  });

  const fetchRates = (url: string, accept = "application/json") =>
    httpClient.get(url, { headers: { accept } }).pipe(
      Effect.flatMap(HttpClientResponse.filterStatusOk),
      Effect.flatMap((response) => response.json),
      Effect.map((document) => {
        const parsed = parseRateTable(document);
        return parsed.size > 0 ? { document, parsed } : null;
      }),
      Effect.timeout(10_000),
      Effect.catchCause(() => Effect.succeed(null)),
    );

  // Outside ratesLock, which a slow fetch holds: a provisional answer prices with these.
  const loadSavedRates = yield* Effect.cached(
    fileSystem.readFileString(ratesCachePath).pipe(
      Effect.flatMap((raw) => decodeRatesCache(raw)),
      Effect.map((saved) => {
        const parsed = parseRateTable(saved.document);
        if (parsed.size === 0) return;
        rates = parsed;
        ratesVersion += 1;
        persistedRatesVersion = ratesVersion;
        ratesFetchedAtMs = saved.fetchedAtMs;
        ratesStatus = "cached";
      }),
      Effect.ignoreCause,
    ),
  );

  const fetchAndSaveRates = Effect.fn("UsageService.fetchAndSaveRates")(function* () {
    const now = yield* Clock.currentTimeMillis;
    let fetched = yield* fetchRates(LITELLM_RATES_URL);
    if (fetched === null) {
      fetched = yield* fetchRates(LITELLM_RATES_API_URL, "application/vnd.github.raw+json");
    }
    if (fetched === null) {
      ratesLastFailedAtMs = yield* Clock.currentTimeMillis;
      if (rates.size > 0) ratesStatus = "cached";
      return;
    }

    rates = fetched.parsed;
    ratesVersion += 1;
    ratesFileUpdatedSinceBoot = true;
    ratesFetchedAtMs = now;
    ratesLastFailedAtMs = null;
    ratesStatus = "fresh";

    const savedRatesVersion = ratesVersion;
    yield* encodeRatesCache({ fetchedAtMs: now, document: fetched.document }).pipe(
      Effect.flatMap((contents) => writeCacheFile(ratesCachePath, contents)),
      Effect.tap(() =>
        Effect.sync(() => {
          persistedRatesVersion = savedRatesVersion;
        }),
      ),
      Effect.ignoreCause,
    );
  });

  const ensureRates = Effect.fn("UsageService.ensureRates")(function* (force: boolean) {
    yield* loadSavedRates;
    const now = yield* Clock.currentTimeMillis;
    const maxAgeMs = force ? RATES_REFRESH_FLOOR_MS : RATES_TTL_MS;
    if (ratesFetchedAtMs !== null && now - ratesFetchedAtMs < maxAgeMs) return;
    if (ratesLastFailedAtMs !== null && now - ratesLastFailedAtMs < RATES_REFRESH_FLOOR_MS) return;

    // When cached rates are already available, refresh stale tables in the background so a slow
    // GitHub fetch never stalls Usage tab loads; forced refreshes and cold starts still await.
    if (!force && rates.size > 0) {
      ratesStatus = "cached";
      yield* Effect.uninterruptible(
        Effect.suspend(() => {
          if (backgroundRatesRefreshRunning) return Effect.void;
          backgroundRatesRefreshRunning = true;
          return ratesLock
            .withPermit(
              Effect.gen(function* () {
                const insideNow = yield* Clock.currentTimeMillis;
                if (ratesFetchedAtMs !== null && insideNow - ratesFetchedAtMs < RATES_TTL_MS) {
                  return;
                }
                if (
                  ratesLastFailedAtMs !== null &&
                  insideNow - ratesLastFailedAtMs < RATES_REFRESH_FLOOR_MS
                ) {
                  return;
                }
                yield* fetchAndSaveRates();
              }),
            )
            .pipe(
              Effect.ensuring(
                Effect.sync(() => {
                  backgroundRatesRefreshRunning = false;
                }),
              ),
              Effect.forkDetach,
              Effect.asVoid,
            );
        }),
      );
      return;
    }

    yield* ratesLock.withPermit(
      Effect.gen(function* () {
        const insideNow = yield* Clock.currentTimeMillis;
        if (ratesFetchedAtMs !== null && insideNow - ratesFetchedAtMs < maxAgeMs) return;
        if (
          ratesLastFailedAtMs !== null &&
          insideNow - ratesLastFailedAtMs < RATES_REFRESH_FLOOR_MS
        ) {
          return;
        }
        yield* fetchAndSaveRates();
      }),
    );
  });

  // Rates are kept for RATES_TTL_MS, so a model released after the table was fetched would stay unpriced
  // that long. A scan that meets a model the table does not list refetches early: once per model against
  // a fresh table, with loadRates keeping RATES_REFRESH_FLOOR_MS between attempts.
  const checkedUnlistedModels = new Set<string>();
  const refreshForUnlistedModels = Effect.fn("UsageService.refreshForUnlistedModels")(function* (
    models: ReadonlySet<string>,
  ) {
    const unlisted = [...models].filter(
      (model) => !checkedUnlistedModels.has(model) && isUnlistedModel(rates, model),
    );
    if (unlisted.length === 0) return;
    yield* ensureRates(true);
    const now = yield* Clock.currentTimeMillis;
    // A failed fetch leaves the models unchecked, so a later scan tries again.
    if (ratesFetchedAtMs === null || now - ratesFetchedAtMs >= RATES_REFRESH_FLOOR_MS) return;
    for (const model of unlisted) checkedUnlistedModels.add(model);
  });

  const refreshRates = ensureRates(true).pipe(
    Effect.map(pricing),
    Effect.withSpan("UsageService.refreshRates"),
  );

  const readSettings = settingsService.getSettings.pipe(
    Effect.catchCause(
      (cause) =>
        new UsageReadError({
          reason: "scanFailed",
          detail: "Server settings could not be read.",
          cause: Cause.squash(cause),
        }),
    ),
  );

  // Only enabled instances, and only those the user allowed; the rest are never read.
  const usageInstances = Effect.fn("UsageService.usageInstances")(function* <Config>(
    driver: ProviderDriver<Config, unknown, unknown>,
    settings: ServerSettingsValue,
    access: "allowed" | "unasked" = "allowed",
  ) {
    const entries = Object.entries(settings.providerInstances).filter(
      ([, instance]) => instance.driver === driver.driverKind,
    );
    const defaultId = defaultInstanceIdForDriver(driver.driverKind);
    if (
      driver.metadata.hasDefaultInstance !== false &&
      !Object.hasOwn(settings.providerInstances, defaultId)
    ) {
      entries.push([defaultId, { driver: driver.driverKind }]);
    }
    const decodeConfig = Schema.decodeUnknownOption(driver.configSchema);
    return yield* Effect.forEach(
      entries.filter(
        ([, instance]) =>
          resolveProviderInstanceEnabled(instance) &&
          (access === "allowed"
            ? instance.usageAccess === "allowed"
            : instance.usageAccess === undefined),
      ),
      Effect.fnUntraced(function* ([id, instance]) {
        const instanceConfig: ProviderUsageInstance<Config> = {
          instanceId: ProviderInstanceId.make(id),
          config: Option.getOrUndefined(decodeConfig(instance.config ?? {})),
          environment: yield* mergeProviderInstanceEnvironment(
            instance.environment,
            hostEnvironment,
          ),
          configured: Object.hasOwn(settings.providerInstances, id),
        };
        return instanceConfig;
      }),
    );
  });

  /**
   * Grok's session folders, one per Grok home: the registry's Grok agent and the retired driver run
   * the same CLI. The retired driver is never asked again, but an earlier grant still counts unless
   * a registry Grok agent was denied the same folder: that answer is the newer one.
   */
  const grokSessionDirectories = Effect.fn("UsageService.grokSessionDirectories")(function* (
    settings: ServerSettingsValue,
    access: "allowed" | "unasked",
  ) {
    const instances: Array<{ id: string; instance: ProviderInstanceConfig; dir: string }> = [];
    for (const [id, instance] of Object.entries(settings.providerInstances)) {
      if (providerInstanceUsageDriver(instance) !== GROK_USAGE_DRIVER) continue;
      const environment = yield* mergeProviderInstanceEnvironment(
        instance.environment?.filter(({ name }) => name.toUpperCase() === "GROK_HOME"),
        hostEnvironment,
      );
      instances.push({ id, instance, dir: path.join(yield* grokHome(environment), "sessions") });
    }
    const deniedToRegistryAgent = new Set(
      instances
        .filter(
          ({ instance }) =>
            instance.driver !== GROK_USAGE_DRIVER && instance.usageAccess === "denied",
        )
        .map(({ dir }) => dir),
    );
    const directories: Array<Omit<UsageAccessRequest, "provider" | "paths"> & { dir: string }> = [];
    for (const { id, instance, dir } of instances) {
      const answered =
        access === "allowed"
          ? instance.usageAccess === "allowed"
          : instance.usageAccess === undefined;
      // The retired driver counts only where it was switched on explicitly.
      const enabled =
        instance.driver === GROK_USAGE_DRIVER
          ? access === "allowed" && grokInstanceEnabled(instance) && !deniedToRegistryAgent.has(dir)
          : resolveProviderInstanceEnabled(instance);
      if (!answered || !enabled) continue;
      directories.push({ instanceId: ProviderInstanceId.make(id), driver: instance.driver, dir });
    }
    return directories;
  });

  // Enabled instances nobody has answered for yet. Finding a transcript folder only resolves paths.
  const accessRequests = Effect.fn("UsageService.accessRequests")(function* (
    settings: ServerSettingsValue,
  ) {
    const requests: Array<UsageAccessRequest> = [];
    for (const driver of BUILT_IN_USAGE_DRIVERS) {
      const reader = driver.usage;
      if (reader === undefined) continue;
      for (const instance of yield* usageInstances(driver, settings, "unasked")) {
        const paths =
          reader.kind === "transcripts"
            ? (yield* reader.directories(instance, { awaitRefresh: false })).flatMap((entry) =>
                entry.refreshing ? [] : [entry.dir],
              )
            : [];
        requests.push({
          instanceId: instance.instanceId,
          driver: driver.driverKind,
          provider: reader.provider,
          paths,
        });
      }
    }
    for (const { dir, ...instance } of yield* grokSessionDirectories(settings, "unasked")) {
      requests.push({ ...instance, provider: "grok", paths: [dir] });
    }
    return requests;
  });

  const resolveTranscriptDirs = Effect.fn("UsageService.resolveTranscriptDirs")(function* (
    settings: ServerSettingsValue,
    retentionCutoffMs: number,
    awaitRefresh: boolean,
  ) {
    const dirs: Array<TranscriptSource> = [];
    const pending: Array<ScannedDir> = [];
    const seen = new Set<string>();
    const sources = yield* Effect.forEach(transcriptReaders, ({ driver, reader }) =>
      Effect.gen(function* () {
        const directories = yield* Effect.forEach(
          yield* usageInstances(driver, settings),
          (instance) => reader.directories(instance, { awaitRefresh }),
        );
        return {
          provider: reader.provider,
          format: reader.format,
          directories: directories.flat(),
        };
      }),
    );
    const grokDirectories = (yield* grokSessionDirectories(settings, "allowed")).map(({ dir }) => ({
      dir,
      fileName: "updates.jsonl",
    }));
    sources.push({ provider: "grok", format: grokUsageFormat, directories: grokDirectories });
    for (const { provider, format, directories } of sources) {
      for (const { dir: directory, fileName, refreshing } of directories) {
        if (refreshing) {
          const key = `${provider}\0${directory}`;
          if (seen.has(key)) continue;
          seen.add(key);
          pending.push({ provider, dir: directory, volumeId: "", files: [], refreshing });
          continue;
        }
        const sourceKey = provider + "\0" + directory;
        const previous = sourceCache.get(sourceKey);
        const dir = yield* fileSystem
          .realPath(directory)
          .pipe(Effect.orElseSucceed(() => previous?.dir ?? directory));
        const currentVolumeId = yield* Effect.promise(() => readDirectoryVolumeId(dir));
        const needsHistoryCheck =
          previous?.dir === dir &&
          previous.volumeId !== "" &&
          currentVolumeId !== "" &&
          previous.volumeId !== currentVolumeId;
        const hasRetainedHistory =
          needsHistoryCheck &&
          fileCache
            .entries()
            .some(
              ([filePath, entry]) =>
                entry.provider === provider &&
                entry.mtimeMs >= retentionCutoffMs &&
                (entry.records.length + entry.tailRecords.length > 0 ||
                  entry.malformedRecords.length > 0) &&
                isWithinDirectory(filePath, dir),
            );
        const volumeId =
          previous?.dir === dir && (hasRetainedHistory || !currentVolumeId)
            ? previous.volumeId || currentVolumeId
            : currentVolumeId;
        if (previous?.dir !== dir || previous.volumeId !== volumeId) {
          sourceCache.set(sourceKey, { dir, volumeId });
          cacheDirty = true;
        }
        const key = `${provider}\0${dir}`;
        if (seen.has(key)) continue;
        seen.add(key);
        const sourceId = yield* physicalSourceId(dir);
        dirs.push({
          provider,
          format,
          dir,
          volumeId,
          ...(sourceId === undefined ? {} : { physicalSourceId: sourceId }),
          ...(fileName === undefined ? {} : { fileName }),
        });
      }
    }
    return { dirs, pending };
  });

  let scanCacheLoaded = false;
  // Share first loads so concurrent readers cannot scan against a still-empty cache.
  const ensureScanCacheLoaded = yield* Effect.cached(
    Effect.gen(function* () {
      const readDocument = (filePath: string) =>
        fileSystem.readFileString(filePath).pipe(
          Effect.flatMap((raw) => decodeScanCacheFile(raw)),
          Effect.catchCause(() => Effect.succeed(null)),
        );
      let document = yield* readDocument(scanCachePath);
      const current = document !== null;
      for (const fileName of LEGACY_SCAN_CACHE_FILE_NAMES) {
        if (document !== null) break;
        document = yield* readDocument(path.join(config.stateDir, fileName));
        cacheDirty = document !== null;
      }
      if (document === null) {
        scanCacheLoaded = true;
        return;
      }
      const decoded = decodeScanCache(document, transcriptFormats);
      for (const [path, entry] of decoded) setFileCache(path, entry);
      if (current && !cacheDirty) persistedFileCacheVersion = fileCacheVersion;
      scanCacheLoaded = true;
      const saved = (document as { readonly files?: unknown }).files;
      const complete =
        typeof saved === "object" && saved !== null && Object.keys(saved).length === decoded.size;
      const sources = decodeCachedSources(document);
      if (Option.isSome(sources)) {
        for (const [key, source] of Object.entries(sources.value.sources))
          sourceCache.set(key, source);
        // Coverage describes the saved files, so it needs every one, in this version's format.
        if (current && complete && fileCache.size > 0) {
          for (const [key, since] of Object.entries(sources.value.coveredSince ?? {}))
            coveredSince.set(key, since);
        }
      }
    }),
  );

  interface PersistedSummaryEntry {
    readonly summary: UsageSummary;
    readonly ratesVersion: number;
    readonly fileCacheVersion: number;
    readonly fromDisk?: boolean;
  }

  const persistedSummaries = new Map<string, PersistedSummaryEntry>();
  let summaryCacheDirty = false;
  let scanCacheChangedSinceBoot = false;
  let persistedSummaryMeta: {
    readonly scanCacheSize: number;
    readonly scanCacheMtimeMs: number;
    readonly ratesCacheSize: number;
    readonly ratesCacheMtimeMs: number;
  } | null = null;

  const SAFE_USAGE_ENV_KEYS = new Set([
    "CLAUDE_CONFIG_DIR",
    "CODEX_HOME",
    "HOME",
    "USERPROFILE",
    "PI_CODING_AGENT_DIR",
    "PI_CODING_AGENT_SESSION_DIR",
    "GROK_HOME",
    "OPENCODE_DATA_DIR",
    "XDG_DATA_HOME",
    "ANTIGRAVITY_DATA_DIR",
    "MUSE_HOME",
  ]);

  const persistedSummarySettings = (settings: ServerSettingsValue) => ({
    usageHistoryRetentionDays: settings.usageHistoryRetentionDays,
    usagePriceOverrides: settings.usagePriceOverrides,
    usageModelAliases: settings.usageModelAliases,
    // Fork: archived machines and kinds of work also shape a summary.
    usageArchiveDirs: settings.usageArchiveDirs,
    usageWorkGroups: settings.usageWorkGroups,
    usageWorkMemberLabel: settings.usageWorkMemberLabel,
    usageWorkShareOther: settings.usageWorkShareOther,
    providerInstances: Object.entries(settings.providerInstances)
      .map(([id, instance]) => {
        const instanceConfig =
          typeof instance.config === "object" && instance.config !== null
            ? (instance.config as Record<string, unknown>)
            : undefined;
        const normalizeEnvName = (name: string) =>
          hostPlatform === "win32" ? name.toUpperCase() : name;
        const safeEnvMap = new Map<string, string | null>();
        for (const variable of instance.environment ?? []) {
          const normalizedName = normalizeEnvName(variable.name);
          if (!SAFE_USAGE_ENV_KEYS.has(normalizedName)) continue;
          // Like mergeProviderInstanceEnvironment, an unresolved secret reference unsets the name.
          if (typeof variable.value !== "string") {
            safeEnvMap.set(normalizedName, null);
            continue;
          }
          const encodedValue = variable.sensitive
            ? `sha256:${hashCacheDiscriminator(variable.value)}`
            : variable.value;
          safeEnvMap.set(normalizedName, encodedValue);
        }
        const safeEnv = [...safeEnvMap.entries()].sort(([a], [b]) => a.localeCompare(b));
        const piSessionDir =
          instance.driver === "pi" && typeof instanceConfig?.["launchArgs"] === "string"
            ? (piLaunchSessionDir(instanceConfig["launchArgs"]) ?? null)
            : null;
        const cursorKeyVar =
          instance.driver === "cursor"
            ? instance.environment?.findLast(
                (variable) => normalizeEnvName(variable.name) === "CURSOR_API_KEY",
              )
            : undefined;
        const cursorKey = typeof cursorKeyVar?.value === "string" ? cursorKeyVar.value.trim() : "";
        // An unresolved secret unsets the name instead of inheriting it, so it needs its own key.
        const cursorAccountDiscriminator =
          cursorKeyVar !== undefined && typeof cursorKeyVar.value !== "string"
            ? "unresolved"
            : cursorKey.length > 0
              ? `sha256:${hashCacheDiscriminator(cursorKey)}`
              : null;
        return [
          id,
          instance.driver,
          instance.driver === "grok"
            ? grokInstanceEnabled(instance)
            : resolveProviderInstanceEnabled(instance),
          instance.usageAccess ?? null,
          typeof instanceConfig?.["setupMode"] === "string" ? instanceConfig["setupMode"] : null,
          typeof instanceConfig?.["homePath"] === "string" ? instanceConfig["homePath"] : null,
          typeof instanceConfig?.["binaryPath"] === "string" ? instanceConfig["binaryPath"] : null,
          piSessionDir,
          cursorAccountDiscriminator,
          safeEnv,
        ] as const;
      })
      .sort(([a], [b]) => a.localeCompare(b)),
  });

  const persistedSummaryKey = (input: UsageSummaryInput, settings: ServerSettingsValue) =>
    JSON.stringify([
      input.timeZone,
      input.sinceDay,
      input.untilDay,
      input.resolution ?? "day",
      input.modelFilter ?? null,
      persistedSummarySettings(settings),
    ]);

  const rememberPersistedSummary = (
    key: string,
    summary: UsageSummary,
    entryRatesVersion: number,
    entryFileCacheVersion: number,
  ) => {
    if (persistedSummaries.has(key)) persistedSummaries.delete(key);
    persistedSummaries.set(key, {
      summary,
      ratesVersion: entryRatesVersion,
      fileCacheVersion: entryFileCacheVersion,
    });
    if (persistedSummaries.size > PERSISTED_SUMMARY_LIMIT) {
      const oldest = persistedSummaries.keys().next().value;
      if (oldest !== undefined) persistedSummaries.delete(oldest);
    }
    summaryCacheDirty = true;
  };

  const ensurePersistedSummariesLoaded = yield* Effect.cached(
    Effect.gen(function* () {
      const raw = yield* fileSystem.readFileString(summaryCachePath);
      const saved = yield* decodePersistedSummaryCache(raw);
      if (saved.contractVersion !== USAGE_CONTRACT_VERSION) return;
      const [scanStat, ratesStat] = yield* Effect.all([
        statFingerprint(scanCachePath),
        statFingerprint(ratesCachePath),
      ]);
      // Drop stale disk snapshots on load so a later flush can never re-stamp them as valid.
      if (
        scanStat.size === 0 ||
        scanStat.size !== saved.scanCacheSize ||
        scanStat.mtimeMs !== saved.scanCacheMtimeMs ||
        ratesStat.size !== saved.ratesCacheSize ||
        ratesStat.mtimeMs !== saved.ratesCacheMtimeMs
      ) {
        return;
      }
      persistedSummaryMeta = {
        scanCacheSize: saved.scanCacheSize,
        scanCacheMtimeMs: saved.scanCacheMtimeMs,
        ratesCacheSize: saved.ratesCacheSize,
        ratesCacheMtimeMs: saved.ratesCacheMtimeMs,
      };
      for (const entry of saved.entries) {
        if (!persistedSummaries.has(entry.key)) {
          persistedSummaries.set(entry.key, {
            summary: entry.summary,
            ratesVersion: -1,
            fileCacheVersion: -1,
            fromDisk: true,
          });
        }
      }
    }).pipe(Effect.ignoreCause),
  );

  const writeScanCache = makeScanCacheWriter();
  // Serialize writes so concurrently finished window scans cannot overwrite newer snapshots.
  const persistLock = yield* Semaphore.make(1);

  // The saved cache supersedes older versions. Temp folders an aborted write left behind are
  // removed once idle for an hour, so a write in progress from another server survives.
  let supersededFilesRemoved = false;
  const removeSupersededCacheFiles = Effect.gen(function* () {
    for (const fileName of LEGACY_SCAN_CACHE_FILE_NAMES) {
      yield* fileSystem.remove(path.join(config.stateDir, fileName)).pipe(Effect.ignore);
    }
    const tempPrefixes = [SCAN_CACHE_FILE_NAME, ...LEGACY_SCAN_CACHE_FILE_NAMES].map(
      (fileName) => `${fileName}.`,
    );
    const staleBeforeMs = (yield* Clock.currentTimeMillis) - STALE_TEMP_DIRECTORY_MS;
    for (const name of yield* fileSystem.readDirectory(config.stateDir)) {
      if (!tempPrefixes.some((prefix) => name.startsWith(prefix))) continue;
      const tempPath = path.join(config.stateDir, name);
      yield* fileSystem.stat(tempPath).pipe(
        Effect.flatMap((info) => {
          const mtimeMs = Option.getOrUndefined(info.mtime)?.getTime();
          return info.type === "Directory" && mtimeMs !== undefined && mtimeMs <= staleBeforeMs
            ? fileSystem.remove(tempPath, { recursive: true })
            : Effect.void;
        }),
        Effect.ignore,
      );
    }
  }).pipe(Effect.ignore);

  // Clear dirty before encoding to retain concurrent changes; restore it on failure for retry.
  const persistCaches = Effect.gen(function* () {
    if (cacheDirty) {
      cacheDirty = false;
      const snapshotFileCacheVersion = fileCacheVersion;
      yield* Effect.sync(() =>
        writeScanCache(fileCache, {
          sources: Object.fromEntries(sourceCache),
          coveredSince: Object.fromEntries(coveredSince),
        }),
      ).pipe(
        Effect.flatMap((contents) => writeCacheFile(scanCachePath, contents)),
        Effect.tap(() =>
          Effect.sync(() => {
            persistedFileCacheVersion = snapshotFileCacheVersion;
          }),
        ),
        Effect.andThen(
          Effect.suspend(() => {
            if (supersededFilesRemoved) return Effect.void;
            supersededFilesRemoved = true;
            return removeSupersededCacheFiles;
          }),
        ),
        Effect.catchCause(() =>
          Effect.sync(() => {
            cacheDirty = true;
          }),
        ),
      );
    }
    if (
      summaryCacheDirty &&
      persistedSummaries.size > 0 &&
      !cacheDirty &&
      persistedFileCacheVersion === fileCacheVersion &&
      persistedRatesVersion === ratesVersion
    ) {
      const [scanStat, ratesStat] = yield* Effect.all([
        statFingerprint(scanCachePath),
        statFingerprint(ratesCachePath),
      ]);
      // Keep summaryCacheDirty set if the scan cache snapshot is not on disk yet or drifted from
      // in-memory state, so the next flush writes both together.
      if (
        !cacheDirty &&
        persistedFileCacheVersion === fileCacheVersion &&
        persistedRatesVersion === ratesVersion &&
        scanStat.size > 0
      ) {
        summaryCacheDirty = false;
        const matchingEntries: Array<{ readonly key: string; readonly summary: UsageSummary }> = [];
        for (const [key, entry] of persistedSummaries) {
          const matches = entry.fromDisk
            ? !ratesFileUpdatedSinceBoot && !scanCacheChangedSinceBoot
            : entry.ratesVersion === ratesVersion && entry.fileCacheVersion === fileCacheVersion;
          if (matches) {
            matchingEntries.push({ key, summary: entry.summary });
          } else {
            persistedSummaries.delete(key);
          }
        }
        if (matchingEntries.length > 0) {
          const payload = {
            version: 1 as const,
            contractVersion: USAGE_CONTRACT_VERSION,
            scanCacheSize: scanStat.size,
            scanCacheMtimeMs: scanStat.mtimeMs,
            ratesCacheSize: ratesStat.size,
            ratesCacheMtimeMs: ratesStat.mtimeMs,
            entries: matchingEntries,
          };
          yield* encodePersistedSummaryCache(payload).pipe(
            Effect.flatMap((contents) => writeCacheFile(summaryCachePath, contents)),
            Effect.catchCause(() =>
              Effect.sync(() => {
                summaryCacheDirty = true;
              }),
            ),
          );
        }
      }
    }
  }).pipe(persistLock.withPermit, Effect.withSpan("UsageService.persistCaches"));

  // Background writes: saved caches, and closes of Usage's labels.
  let persistDebounceFiber: Fiber.Fiber<void> | undefined;
  const pendingPersists = new Set<Fiber.Fiber<void>>();
  const trackPending = (fiber: Fiber.Fiber<void>) => {
    pendingPersists.add(fiber);
    fiber.addObserver(() => pendingPersists.delete(fiber));
  };
  const trackPersist = (effect: Effect.Effect<void>) =>
    Effect.forkDetach(effect).pipe(
      Effect.map((fiber) => {
        trackPending(fiber);
        return fiber;
      }),
    );
  const schedulePersist = Effect.suspend(() => {
    if ((!cacheDirty && !summaryCacheDirty) || persistDebounceFiber !== undefined)
      return Effect.void;
    return Effect.forkDetach(
      Effect.sleep(Duration.millis(PERSIST_DEBOUNCE_MS)).pipe(
        Effect.ensuring(
          Effect.sync(() => {
            persistDebounceFiber = undefined;
          }),
        ),
        Effect.andThen(trackPersist(persistCaches)),
        Effect.asVoid,
      ),
    ).pipe(
      Effect.map((fiber) => {
        persistDebounceFiber = fiber;
      }),
    );
  });
  const awaitPersisted = Effect.suspend(() => {
    const waiting = persistDebounceFiber;
    persistDebounceFiber = undefined;
    return (waiting !== undefined ? Fiber.interrupt(waiting) : Effect.void).pipe(
      Effect.andThen(Fiber.awaitAll([...pendingPersists])),
      Effect.andThen(
        Effect.suspend(() =>
          cacheDirty || summaryCacheDirty
            ? trackPersist(persistCaches).pipe(Effect.flatMap(Fiber.await))
            : Effect.void,
        ),
      ),
      Effect.andThen(
        Effect.forEach(
          scanReaders,
          ({ reader }) =>
            reader.awaitPersisted === undefined
              ? Effect.void
              : reader.awaitPersisted(config.stateDir).pipe(Effect.provideContext(readerContext)),
          { concurrency: "unbounded", discard: true },
        ),
      ),
      Effect.asVoid,
    );
  });
  yield* Effect.addFinalizer(() => awaitPersisted);

  /**
   * Reads run concurrently, and the caller stores updates in walk order rather
   * than completion order: saved records of deleted transcripts aggregate in
   * cache order, where the first copy of a duplicate decides its bucket. Untraced: a scan
   * reads thousands of files, so scanTranscriptDir records the counts instead.
   */
  const readFileRecords = Effect.fnUntraced(function* (
    filePath: string,
    size: number,
    mtimeMs: number,
    provider: UsageProviderKind,
    format: TranscriptUsageFormat<unknown>,
  ): Effect.fn.Return<{
    readonly records: readonly UsageRecord[];
    readonly malformedRecords: readonly number[];
    readonly cached?: CachedFile;
    readonly failed?: true;
    readonly update?: { readonly entry: CachedFile; readonly replaces: CachedFile | undefined };
  }> {
    const cached = fileCache.get(filePath);
    // Provider is part of the identity: if both providers were ever pointed
    // at one directory, a hit parsed by the other parser must not be reused.
    if (
      cached &&
      cached.size === size &&
      cached.mtimeMs === mtimeMs &&
      cached.provider === provider
    ) {
      return {
        records:
          cached.tailRecords.length === 0
            ? cached.records
            : [...cached.records, ...cached.tailRecords],
        malformedRecords: cached.malformedRecords,
        cached,
      };
    }

    // Only a strictly grown file may resume. Same size with a new mtime, or
    // a shrunken file, means rewritten content; re-parse it whole.
    const resumeFrom =
      cached !== undefined && cached.provider === provider && size > cached.size
        ? cached.position
        : undefined;

    const parsed = yield* Effect.promise(() => readTranscriptRecords(filePath, format, resumeFrom));
    // A read failure is not an empty transcript: caching it under this
    // (size, mtime) would silently drop the file's usage until it changes.
    if (parsed === null)
      return {
        records: cached?.provider === provider ? [...cached.records, ...cached.tailRecords] : [],
        malformedRecords: cached?.provider === provider ? cached.malformedRecords : [],
        failed: true,
      };

    const identity = (record: UsageRecord) =>
      encodeUsageRecordKey([
        record.provider,
        record.sessionId,
        record.timestampMs,
        record.model,
        record.rateModel,
        record.totals,
        record.reportedCostUsd,
        record.dedupeKey,
      ]);
    if (!parsed.resumed && cached !== undefined && cached.provider === provider) {
      // A whole-file re-parse re-emits saved requests unresolved. Keep their saved tier
      // corrections, since the history that resolved them may no longer be available.
      // Equal requests keep their own corrections by matching occurrences in order.
      const saved = new Map<string, UsageRecord[]>();
      for (const previous of [...cached.records, ...cached.tailRecords]) {
        const corrected = correctedRecord(previous);
        const key = identity(corrected);
        const occurrences = saved.get(key);
        if (occurrences === undefined) saved.set(key, [corrected]);
        else occurrences.push(corrected);
      }
      for (const record of [...parsed.records, ...parsed.tailRecords]) {
        const corrected = saved.get(identity(record))?.shift();
        if (
          record.unresolvedServiceTierTurnId !== undefined &&
          corrected !== undefined &&
          corrected.unresolvedServiceTierTurnId === undefined
        ) {
          resolvedRecords.set(record, corrected);
        }
      }
    }
    if (parsed.resumed && cached !== undefined && cached.tailRecords.length > 0) {
      // Completing a tentative line reparses it. Reuse its saved correction only when the
      // same usage is emitted again, without putting inferred tiers in the parser state.
      const reparsed = [...parsed.records, ...parsed.tailRecords];
      for (const [index, previous] of cached.tailRecords.entries()) {
        const record = reparsed[index];
        const corrected = correctedRecord(previous);
        if (
          record?.unresolvedServiceTierTurnId !== undefined &&
          corrected.unresolvedServiceTierTurnId === undefined &&
          identity(record) === identity(corrected)
        ) {
          resolvedRecords.set(record, corrected);
        }
      }
    }
    const base = parsed.resumed && cached !== undefined ? cached.records : [];
    const records = dedupeWithinFile([...base, ...parsed.records]);
    const tailRecords = parsed.tailRecords;

    return {
      records: tailRecords.length === 0 ? records : [...records, ...tailRecords],
      malformedRecords: parsed.malformedRecords,
      update: {
        entry: {
          size,
          mtimeMs,
          provider,
          records,
          tailRecords,
          malformedRecords: parsed.malformedRecords,
          position: parsed.position,
        },
        replaces: cached,
      },
    };
  });

  interface ScannedFile {
    readonly path: string;
    readonly records: readonly UsageRecord[];
    readonly malformedRecords: readonly number[];
    readonly cached?: CachedFile;
  }

  interface ScannedDir {
    readonly provider: UsageProviderKind;
    readonly dir: string;
    readonly volumeId: string;
    readonly physicalSourceId?: string;
    readonly hostId?: string;
    readonly status?: UsageSource["status"];
    readonly message?: string;
    readonly files: readonly ScannedFile[] | null;
    /** Every transcript path the walk listed, in walk order, whatever its mtime. */
    readonly walked?: readonly string[];
    readonly refreshing?: true;
    /** A provider account's history (the reader names its own volume), not this machine's transcripts. */
    readonly account?: true;
  }

  const archiveFields = (archive: UsageArchiveLabel | undefined) =>
    archive === undefined ? {} : { hostId: archive.host };

  const scanTranscriptDir = Effect.fn("UsageService.scanTranscriptDir")(function* (
    source: TranscriptSource,
    windowStartMs: number,
    fromMemory: boolean,
  ) {
    const { provider, format, dir, volumeId, physicalSourceId, fileName } = source;
    const identity = {
      provider,
      dir,
      volumeId,
      ...(physicalSourceId === undefined ? {} : { physicalSourceId }),
    };
    const label = archiveFields(source.archive);
    const exists = yield* fileSystem
      .exists(dir)
      .pipe(Effect.catchCause(() => Effect.succeed(false)));
    if (!exists) {
      cover(source, windowStartMs);
      recordFullScan(source, windowStartMs, yield* Clock.currentTimeMillis);
      return { ...identity, files: null, ...label } satisfies ScannedDir;
    }
    // scanSummary aggregates the saved files, as it does for a deleted directory.
    if (fromMemory) return { ...identity, files: [], ...label } satisfies ScannedDir;
    const { files, walked, failedPaths } = yield* Effect.promise(() =>
      listTranscriptFiles(dir, windowStartMs, fileName === undefined ? undefined : { fileName }),
    );
    const read = yield* Effect.forEach(
      files,
      (file) =>
        readFileRecords(file.path, file.size, file.mtimeMs, provider, format).pipe(
          Effect.map((result) => ({ path: file.path, ...result })),
        ),
      { concurrency: TRANSCRIPT_READ_CONCURRENCY },
    );
    const parsedFiles: ScannedFile[] = read.map(
      ({ path, records, malformedRecords, cached, update }) => {
        if (update === undefined) {
          return cached === undefined
            ? { path, records, malformedRecords }
            : { path, records, malformedRecords, cached };
        }
        // A scan of another window may have cached its own read of this file
        // meanwhile. Then keep whichever read saw the later file, so a slower
        // scan never replaces newer usage with older.
        const current = fileCache.get(path);
        if (
          current === update.replaces ||
          current === undefined ||
          isLaterRead(update.entry, current)
        ) {
          const stored: CachedFile = {
            ...update.entry,
            records: correctedBatch(update.entry.records),
            tailRecords: correctedBatch(update.entry.tailRecords),
          };
          setFileCache(path, stored);
          cacheDirty = true;
          return { path, records, malformedRecords, cached: stored };
        }
        return { path, records, malformedRecords };
      },
    );
    const livePaths = new Set(files.map((file) => file.path));
    for (const file of read) {
      if (file.failed || !file.path.endsWith(".jsonl.zst")) continue;
      const originalPath = file.path.slice(0, -4);
      // A successfully read archive replaces the original's saved records and diagnostics.
      if (!livePaths.has(originalPath) && deleteFileCache(originalPath)) cacheDirty = true;
    }
    const unread = failedPaths + read.filter((file) => file.failed).length;
    if (unread === 0) {
      cover(source, windowStartMs);
      recordFullScan(source, windowStartMs, yield* Clock.currentTimeMillis);
    }
    yield* Effect.annotateCurrentSpan({
      "usage.files": files.length,
      "usage.files_parsed": read.filter((file) => file.update !== undefined).length,
    });
    return {
      ...identity,
      files: parsedFiles,
      walked,
      ...label,
      ...(unread > 0
        ? {
            status: "partial",
            message: `${unread} transcript path(s) could not be read; usage may be incomplete.`,
          }
        : {}),
    } satisfies ScannedDir;
  });

  // Archived caches do not change once copied; decode each one once per file version.
  const archivedCacheEntries = new Map<
    string,
    { readonly size: number; readonly mtimeMs: number; readonly cache: ScanCache }
  >();
  const readArchivedCache = Effect.fn("UsageService.readArchivedCache")(function* (
    archived: ArchivedScanCache,
    windowStartMs: number,
  ) {
    const info = yield* fileSystem.stat(archived.file).pipe(Effect.option);
    if (Option.isNone(info)) return [];
    const size = Number(info.value.size);
    const mtimeMs = Option.match(info.value.mtime, { onNone: () => 0, onSome: (d) => d.getTime() });
    let entry = archivedCacheEntries.get(archived.file);
    if (entry === undefined || entry.size !== size || entry.mtimeMs !== mtimeMs) {
      const document = yield* fileSystem.readFileString(archived.file).pipe(
        Effect.flatMap((raw) => decodeScanCacheFile(raw)),
        Effect.catchCause(() => Effect.succeed(null)),
      );
      entry = {
        size,
        mtimeMs,
        cache: decodeScanCache(upgradeArchivedScanCache(document), transcriptFormats),
      };
      archivedCacheEntries.set(archived.file, entry);
    }
    const dir = path.dirname(archived.file);
    const volumeId = yield* Effect.promise(() => readDirectoryVolumeId(dir));
    const byProvider = new Map<
      UsageProviderKind,
      Array<{ path: string; records: UsageRecord[]; malformedRecords: readonly number[] }>
    >();
    for (const [filePath, file] of entry.cache) {
      if (file.mtimeMs < windowStartMs) continue;
      const files = byProvider.get(file.provider) ?? [];
      files.push({
        path: filePath,
        records: [...file.records, ...file.tailRecords],
        malformedRecords: file.malformedRecords,
      });
      byProvider.set(file.provider, files);
    }
    return [...byProvider].map(([provider, files]): ScannedDir => ({
      provider,
      dir,
      volumeId,
      files,
      ...archiveFields({ host: archived.host, instance: archived.instance }),
    }));
  });

  const addArchivedDirs = Effect.fn("UsageService.addArchivedDirs")(function* (
    { dirs: liveDirs, pending }: Effect.Success<ReturnType<typeof resolveTranscriptDirs>>,
    settings: ServerSettingsValue,
  ) {
    const homeDirectory = yield* HostProcess.HomeDirectory;
    const archive = yield* Effect.promise(() =>
      discoverUsageArchive(
        settings.usageArchiveDirs.map((root) => path.resolve(expandHomePath(root, homeDirectory))),
      ),
    );
    // Archived copies come after live directories: the aggregator keeps the
    // first copy of a duplicate, so usage still on disk stays credited live.
    const archivedDirs: TranscriptSource[] = [];
    const seenDirs = new Set(liveDirs.map(({ provider, dir }) => `${provider}\0${dir}`));
    for (const archived of archive.transcripts) {
      const format = transcriptFormats.get(archived.provider);
      if (format === undefined) continue;
      const dir = yield* fileSystem
        .realPath(archived.dir)
        .pipe(Effect.orElseSucceed(() => archived.dir));
      const key = `${archived.provider}\0${dir}`;
      if (seenDirs.has(key)) continue;
      seenDirs.add(key);
      archivedDirs.push({
        provider: archived.provider,
        format,
        dir,
        volumeId: yield* Effect.promise(() => readDirectoryVolumeId(dir)),
        ...(archived.fileName === undefined ? {} : { fileName: archived.fileName }),
        archive: { host: archived.host, instance: archived.instance },
      });
    }
    return { dirs: [...liveDirs, ...archivedDirs], pending, archivedCaches: archive.caches };
  });

  const collectDirs = Effect.fn("UsageService.collectDirs")(function* (
    { dirs, pending, archivedCaches }: Effect.Success<ReturnType<typeof addArchivedDirs>>,
    windowStartMs: number,
    settings: ServerSettingsValue,
    retentionCutoffMs: number,
    awaitRefresh: boolean,
    transcriptsFromMemory: boolean,
    scansFromMemory: boolean,
    startedAtMs: number,
    maxStaleMs: number | undefined,
  ) {
    let oldestReusedScanAtMs = startedAtMs;
    const scanReadersCouldReuse =
      !scansFromMemory &&
      maxStaleMs !== undefined &&
      maxStaleMs > 0 &&
      lastScanReaderFreshAtMs > 0 &&
      startedAtMs - lastScanReaderFreshAtMs <= maxStaleMs;
    if (scanReadersCouldReuse && lastScanReaderFreshAtMs < oldestReusedScanAtMs) {
      oldestReusedScanAtMs = lastScanReaderFreshAtMs;
    }

    const scans = Effect.forEach(
      scanReaders,
      ({ driver, reader }) =>
        usageInstances(driver, settings).pipe(
          Effect.flatMap((instances) =>
            reader.scan({
              instances,
              settings,
              windowStartMs,
              retentionCutoffMs,
              awaitRefresh,
              fromMemory: scansFromMemory,
              ...(scanReadersCouldReuse && maxStaleMs !== undefined ? { maxStaleMs } : {}),
              stateDir: config.stateDir,
            }),
          ),
          Effect.flatMap((sources) =>
            Effect.forEach(sources, ({ volumeId, ...source }) =>
              Effect.map(
                // A reader's own volumeId names a remote account, not a local directory.
                volumeId === undefined
                  ? Effect.all([
                      Effect.promise(() => readDirectoryVolumeId(source.dir)),
                      physicalSourceId(source.dir),
                    ])
                  : Effect.succeed<[string, string | undefined]>([volumeId, undefined]),
                ([resolved, sourceId]): ScannedDir => ({
                  ...source,
                  files: source.files?.map((file) => ({ ...file, malformedRecords: [] })) ?? null,
                  provider: reader.provider,
                  volumeId: resolved,
                  ...(sourceId === undefined ? {} : { physicalSourceId: sourceId }),
                  ...(volumeId === undefined ? {} : { account: true as const }),
                }),
              ),
            ),
          ),
          Effect.provideContext(readerContext),
        ),
      { concurrency: "unbounded" },
    );

    // Scan independent transcript directories concurrently with bounded concurrency; Effect.forEach preserves order.
    const [transcripts, scanDirs, archivedScans] = yield* Effect.all(
      [
        Effect.forEach(
          dirs,
          (dir) => {
            const freshAt =
              !transcriptsFromMemory &&
              maxStaleMs !== undefined &&
              maxStaleMs > 0 &&
              !dirs.some(
                (other) =>
                  other.provider !== dir.provider &&
                  (isWithinDirectory(other.dir, dir.dir) || isWithinDirectory(dir.dir, other.dir)),
              )
                ? freshFullScanAtMs(dir, windowStartMs, startedAtMs, maxStaleMs)
                : undefined;
            if (freshAt !== undefined && freshAt < oldestReusedScanAtMs) {
              oldestReusedScanAtMs = freshAt;
            }
            return scanTranscriptDir(
              dir,
              windowStartMs,
              transcriptsFromMemory || freshAt !== undefined,
            );
          },
          { concurrency: TRANSCRIPT_DIR_CONCURRENCY },
        ),
        scans,
        Effect.forEach(archivedCaches, (cache) => readArchivedCache(cache, windowStartMs)),
      ],
      { concurrency: "unbounded" },
    );
    const flattenedScanDirs = scanDirs.flat();
    if (
      !scansFromMemory &&
      !scanReadersCouldReuse &&
      !flattenedScanDirs.some(
        (source) =>
          source.refreshing === true || source.status === "partial" || source.status === "failed",
      )
    ) {
      lastScanReaderFreshAtMs = Math.max(lastScanReaderFreshAtMs, startedAtMs);
    }
    const scanned: readonly ScannedDir[] = [
      ...transcripts,
      ...pending,
      ...flattenedScanDirs,
      ...archivedScans.flat(),
    ];
    return { scanned, effectiveScannedAtMs: oldestReusedScanAtMs };
  });

  const usageWork = makeUsageWork({
    homeDir: yield* HostProcess.HomeDirectory,
    foldersCachePath: path.join(config.stateDir, USAGE_SESSION_FOLDERS_FILE_NAME),
  });
  const activeProjects = sql<{
    readonly id: ProjectId;
    readonly root: string;
    readonly title: string;
  }>`
    SELECT project_id AS id, workspace_root AS root, title
    FROM projection_projects
    WHERE deleted_at IS NULL
  `;
  const threadWorktrees = sql<WorkWorktree>`
    SELECT DISTINCT
      json_extract(payload_json, '$.worktreePath') AS path,
      project_id AS "projectId"
    FROM orchestration_v2_projection_threads
    WHERE CASE WHEN json_valid(payload_json) THEN json_extract(payload_json, '$.worktreePath') END
      IS NOT NULL
  `;
  // A session T3 ran counts to its thread's project, wherever it ran.
  const SESSION_OF_PROVIDER_THREAD = `CASE WHEN json_valid(provider_thread.payload_json)
    THEN json_extract(provider_thread.payload_json, '$.nativeThreadRef.nativeId') END`;
  const threadSessions = sql<WorkSession>`
    SELECT DISTINCT ${sql.literal(SESSION_OF_PROVIDER_THREAD)} AS "sessionId",
      thread.project_id AS "projectId"
    FROM orchestration_v2_projection_provider_threads AS provider_thread
    JOIN orchestration_v2_projection_threads AS thread
      ON thread.thread_id = provider_thread.thread_id
    WHERE ${sql.literal(SESSION_OF_PROVIDER_THREAD)} IS NOT NULL
  `;
  // A coordinator's turn claimed with a work thread (`fromThread`, else a cause in that thread)
  // counts with that thread; its other turns stay where the coordinator's folder places them.
  const claimedTurnRows = sql<{
    readonly sessionId: string;
    readonly startedAt: string;
    readonly completedAt: string | null;
    readonly projectId: ProjectId;
    readonly worktreePath: string | null;
  }>`
    SELECT ${sql.literal(SESSION_OF_PROVIDER_THREAD)} AS "sessionId",
      turn.started_at AS "startedAt",
      turn.completed_at AS "completedAt",
      work.project_id AS "projectId",
      json_extract(work.payload_json, '$.worktreePath') AS "worktreePath"
    FROM usage_claims AS claim
    JOIN orchestration_v2_projection_runs AS run ON run.run_id = claim.target
    JOIN orchestration_v2_projection_threads AS coordinator ON coordinator.thread_id = run.thread_id
    JOIN orchestration_v2_projection_threads AS work
      ON work.thread_id = coalesce(
        CASE WHEN json_valid(claim.bound_json) THEN json_extract(claim.bound_json, '$.threadId') END,
        claim.cause_thread_id
      )
    JOIN orchestration_v2_projection_run_attempts AS attempt ON attempt.run_id = run.run_id
    JOIN orchestration_v2_projection_provider_turns AS turn ON turn.run_attempt_id = attempt.attempt_id
    JOIN orchestration_v2_projection_provider_threads AS provider_thread
      ON provider_thread.provider_thread_id = turn.provider_thread_id
    WHERE claim.target_kind = 'run'
      AND json_extract(coordinator.payload_json, '$.coordinator') = 1
      AND coalesce(json_extract(work.payload_json, '$.coordinator'), 0) <> 1
      AND ${sql.literal(SESSION_OF_PROVIDER_THREAD)} IS NOT NULL
  `;
  const claimedTurns = claimedTurnRows.pipe(
    Effect.map((rows) =>
      rows.flatMap((row): WorkClaimedTurn[] => {
        const startedAtMs = Date.parse(row.startedAt);
        const completedAtMs = row.completedAt === null ? null : Date.parse(row.completedAt);
        return Number.isNaN(startedAtMs) || Number.isNaN(completedAtMs)
          ? []
          : [
              {
                sessionId: row.sessionId,
                startedAtMs,
                completedAtMs,
                thread: { projectId: row.projectId, worktreePath: row.worktreePath },
              },
            ];
      }),
    ),
  );
  // Projects' and folders' usage counts to their groups, the rest to the default group; with
  // none of these, every group is empty.
  const placeWork = Effect.fn("UsageService.placeWork")(function* (
    settings: ServerSettingsValue,
    seen: WorkFolders,
  ) {
    const groups = settings.usageWorkGroups;
    // Each read that fails only loses what it adds: threads and claims refine the folder rule.
    const orNone = <A, E>(read: Effect.Effect<readonly A[], E>, what: string) =>
      read.pipe(
        Effect.tapError((error) => Effect.logWarning(`Usage could not read ${what}`, error)),
        Effect.orElseSucceed((): readonly A[] => []),
      );
    const [[projects, worktrees], sessions, turns] = groupsPlaceWork(groups)
      ? yield* Effect.all([
          Effect.all([activeProjects, threadWorktrees]).pipe(
            Effect.tapError((error) => Effect.logWarning("Usage could not read projects", error)),
            Effect.orElseSucceed(() => [[], []] as const),
          ),
          orNone(threadSessions, "thread sessions"),
          orNone(claimedTurns, "claimed coordinator turns"),
        ])
      : [[[], []] as const, [], []];
    const nowMs = yield* Clock.currentTimeMillis;
    return yield* Effect.promise(() =>
      usageWork.attribution({
        groups,
        memberLabel: settings.usageWorkMemberLabel,
        projects,
        worktrees,
        sessions,
        claimedTurns: turns,
        seen,
        readAtMs: nowMs,
      }),
    );
  });

  const summaryCache = new Map<
    string,
    {
      readonly summary: UsageSummary;
      readonly originReasons: readonly UsageOriginReasonUsage[] | null;
      readonly scannedAtMs: number;
    }
  >();

  const summaryCacheKey = (
    input: UsageSummaryInput,
    settings: ServerSettingsValue,
    ratesVer: number,
    cacheVer: number,
  ) =>
    JSON.stringify([
      input.timeZone,
      input.sinceDay,
      input.untilDay,
      input.resolution ?? "day",
      input.sinceTime ?? null,
      input.untilTime ?? null,
      input.modelFilter ?? null,
      settings,
      ratesVer,
      cacheVer,
    ]);

  const rememberSummary = (
    key: string,
    summary: UsageSummary,
    originReasons: readonly UsageOriginReasonUsage[] | null,
    scannedAtMs: number,
  ) => {
    if (summaryCache.has(key)) summaryCache.delete(key);
    summaryCache.set(key, { summary, originReasons, scannedAtMs });
    if (summaryCache.size > SUMMARY_CACHE_CAPACITY) {
      const oldest = summaryCache.keys().next().value;
      if (oldest !== undefined) summaryCache.delete(oldest);
    }
  };

  const scanSummary = Effect.fn("UsageService.scanSummary")(function* (
    input: UsageSummaryInput,
    settings: ServerSettingsValue,
    provisional: boolean,
    withRecords: boolean,
  ) {
    if (input.sinceDay > input.untilDay) {
      return yield* new UsageReadError({
        reason: "invalidWindow",
        detail: `sinceDay '${input.sinceDay}' is after untilDay '${input.untilDay}'`,
      });
    }

    let hourlyWindow: { readonly sinceTimeMs: number; readonly untilTimeMs: number } | null = null;
    if (input.resolution === "hour") {
      const sinceTime =
        input.sinceTime === undefined ? Option.none() : DateTime.make(input.sinceTime);
      const untilTime =
        input.untilTime === undefined ? Option.none() : DateTime.make(input.untilTime);
      if (Option.isNone(sinceTime) || Option.isNone(untilTime)) {
        return yield* new UsageReadError({
          reason: "invalidWindow",
          detail: "Hourly usage requires valid sinceTime and untilTime instants",
        });
      }
      const sinceTimeMs = DateTime.toEpochMillis(sinceTime.value);
      const untilTimeMs = DateTime.toEpochMillis(untilTime.value);
      const durationMs = untilTimeMs - sinceTimeMs;
      if (durationMs <= 0 || durationMs > MAX_HOURLY_WINDOW_MS) {
        return yield* new UsageReadError({
          reason: "invalidWindow",
          detail: "Hourly usage window must be greater than zero and at most 24 hours",
        });
      }
      hourlyWindow = { sinceTimeMs, untilTimeMs };
    }

    const startedAtMs = yield* Clock.currentTimeMillis;

    const windowStart = DateTime.make(`${input.sinceDay}T00:00:00Z`);
    if (Option.isNone(windowStart)) {
      return yield* new UsageReadError({
        reason: "invalidWindow",
        detail: `sinceDay '${input.sinceDay}' is not a valid date`,
      });
    }

    // On a restarted server before the large scan cache is parsed, answer a provisional daily
    // read straight from the persisted summary snapshot (validated against scan/rates cache stat)
    // and warm the raw caches in the background for the follow-up exact scan.
    if (provisional && !withRecords && input.resolution !== "hour" && !scanCacheLoaded) {
      yield* ensurePersistedSummariesLoaded;
      const saved = persistedSummaries.get(persistedSummaryKey(input, settings))?.summary;
      if (saved !== undefined && persistedSummaryMeta !== null) {
        const [scanStat, ratesStat] = yield* Effect.all([
          statFingerprint(scanCachePath),
          statFingerprint(ratesCachePath),
        ]);
        if (
          scanStat.size > 0 &&
          scanStat.size === persistedSummaryMeta.scanCacheSize &&
          scanStat.mtimeMs === persistedSummaryMeta.scanCacheMtimeMs &&
          ratesStat.size === persistedSummaryMeta.ratesCacheSize &&
          ratesStat.mtimeMs === persistedSummaryMeta.ratesCacheMtimeMs
        ) {
          const countedSources = new Set<string>();
          for (const bucket of saved.buckets) {
            countedSources.add(`${bucket.provider}\0${bucket.sourcePath ?? ""}`);
          }
          let markedRefreshing = false;
          const markedSources = saved.sources.map((source) => {
            const hasBuckets =
              countedSources.has(
                `${source.fingerprint.provider}\0${source.fingerprint.resolvedHomePath}`,
              ) || countedSources.has(`${source.fingerprint.provider}\0`);
            if (hasBuckets) {
              markedRefreshing = true;
              return { ...source, refreshing: true as const };
            }
            return source;
          });
          if (markedRefreshing) {
            yield* Effect.all([ensureScanCacheLoaded, loadSavedRates], { concurrency: 2 }).pipe(
              Effect.forkIn(serviceScope),
            );
            const finishedAtMs = yield* Clock.currentTimeMillis;
            // readAt stays the scan time: clients let the newest read win when two servers share a directory.
            return {
              summary: {
                ...saved,
                sources: markedSources,
                scanDurationMs: Math.max(0, finishedAtMs - startedAtMs),
                revision: saved.revision ?? computeUsageSummaryRevision(input, saved.buckets),
              },
              originReasons: null,
              records: null,
              fromMemory: true,
              openRecords: null,
            };
          }
        }
      }
    }

    yield* ensureScanCacheLoaded;
    const maxStaleMs = provisional ? undefined : input.maxStaleMs;
    // Fork: a cached summary holds no records, so a read for records or a close always scans.
    if (maxStaleMs !== undefined && maxStaleMs > 0 && !withRecords) {
      yield* loadSavedRates;
      const cachedSummary = summaryCache.get(
        summaryCacheKey(input, settings, ratesVersion, fileCacheVersion),
      );
      if (cachedSummary !== undefined && startedAtMs - cachedSummary.scannedAtMs <= maxStaleMs) {
        return {
          summary: { ...cachedSummary.summary, scanDurationMs: 0 },
          originReasons: cachedSummary.originReasons,
          records: null,
          fromMemory: false,
          openRecords: null,
        };
      }
    }

    const windowStartMs =
      (hourlyWindow?.sinceTimeMs ?? DateTime.toEpochMillis(windowStart.value)) - MTIME_SLACK_MS;

    const retentionCutoffMs =
      settings.usageHistoryRetentionDays === "unlimited"
        ? 0
        : Math.max(0, startedAtMs - settings.usageHistoryRetentionDays * 24 * 60 * 60 * 1000);

    const inWindow = usageTimestampFilter({ ...input, ...hourlyWindow });
    const windowEndMs =
      hourlyWindow?.untilTimeMs ??
      Date.parse(`${input.untilDay}T00:00:00Z`) + 86400000 + MTIME_SLACK_MS;
    const strictTzMarginMs = 15 * 60 * 60 * 1000;
    const strictWindowMinMs =
      hourlyWindow?.sinceTimeMs ?? Date.parse(`${input.sinceDay}T00:00:00Z`) + strictTzMarginMs;
    const strictWindowMaxMs =
      hourlyWindow !== null
        ? hourlyWindow.untilTimeMs - 1
        : Date.parse(`${input.untilDay}T00:00:00Z`) + 86400000 - strictTzMarginMs;

    const awaitRefresh = input.awaitRefresh === true;
    const collect = Effect.gen(function* () {
      const resolved = yield* resolveTranscriptDirs(settings, retentionCutoffMs, awaitRefresh).pipe(
        Effect.provideContext(readerContext),
        Effect.flatMap((live) => addArchivedDirs(live, settings)),
      );
      // A window no complete scan has read would show partial totals, so every directory must cover it.
      // Saved files are keyed by path, so two providers reading one directory keep only one parse.
      const fromMemory =
        provisional &&
        resolved.dirs.length > 0 &&
        new Set(resolved.dirs.map((source) => source.dir)).size === resolved.dirs.length &&
        resolved.dirs.every(
          (source) => (coveredSince.get(coverageKey(source)) ?? Infinity) <= windowStartMs,
        );
      const [, collected] = yield* Effect.all(
        [
          fromMemory ? loadSavedRates : provisional ? ensureRates(false) : Effect.void,
          collectDirs(
            resolved,
            windowStartMs,
            settings,
            retentionCutoffMs,
            awaitRefresh,
            fromMemory,
            provisional,
            startedAtMs,
            maxStaleMs,
          ),
        ],
        { concurrency: 2 },
      );
      return {
        scannedDirs: collected.scanned,
        effectiveScannedAtMs: collected.effectiveScannedAtMs,
        fromMemory,
      };
    });
    // Usage still loads without origins; the summary then omits them.
    const unlessUnreadable = <A>(effect: Effect.Effect<A, UsageOrigins.UsageOriginsReadError>) =>
      effect.pipe(
        Effect.tapError((error) => Effect.logWarning(error.message, error.cause)),
        Effect.orElseSucceed(() => null),
      );
    // Labels a close wrote down are read as stored; only the open tail is worked out here.
    const closedSpan = yield* unlessUnreadable(usageOrigins.closedSpan);
    const isClosedAt = (atMs: number) => UsageClose.isClosed(closedSpan, atMs);
    const liveSinceMs =
      closedSpan === null || windowStartMs < closedSpan.fromMs
        ? windowStartMs
        : Math.max(windowStartMs, closedSpan.throughMs + 1);
    const [{ scannedDirs, effectiveScannedAtMs, fromMemory }, , liveOrigins] = yield* Effect.all(
      [
        collect,
        provisional ? Effect.void : ensureRates(false),
        liveSinceMs < windowEndMs
          ? unlessUnreadable(usageOrigins.read(liveSinceMs, windowEndMs))
          : Effect.succeed(UsageOrigins.EMPTY_SNAPSHOT),
      ],
      { concurrency: 3 },
    );
    const recordSources = new Map(
      scannedDirs.flatMap((scanned): [string, UsageOrigins.UsageRecordSource][] =>
        scanned.account === true
          ? [[scanned.dir, "account"]]
          : scanned.hostId === undefined
            ? []
            : [[scanned.dir, "archive"]],
      ),
    );

    const priceOverrides = createOverrideRateTable(settings.usagePriceOverrides);
    const modelAliases = resolveModelAliases(settings.usageModelAliases);
    const sources: UsageSource[] = [];
    const isDaily = input.resolution !== "hour";

    // Deleted transcripts' saved usage still aggregates and deduplicates normally.
    const retainedSinceMs = Math.max(windowStartMs, retentionCutoffMs);
    // Saved paths are files below a scanned root, so their folder decides; folders repeat thousands of times.
    const withinDir = (dir: string) => {
      const foldersWithin = new Map<string, boolean>();
      return (filePath: string) => {
        const folder = path.dirname(filePath);
        let within = foldersWithin.get(folder);
        if (within === undefined) {
          within = isWithinDirectory(folder, dir);
          foldersWithin.set(folder, within);
        }
        return within;
      };
    };

    interface DirFileEntry extends ScannedFile {
      readonly preFiltered: boolean;
    }

    const filesByDir: DirFileEntry[][] = scannedDirs.map(({ provider, dir, files }) => {
      const retainedFiles: ScannedFile[] = [...(files ?? [])];
      if (transcriptFormats.has(provider)) {
        const livePaths = new Set(retainedFiles.map((file) => file.path));
        const isRetained = withinDir(dir);
        for (const [filePath, entry] of fileCache) {
          if (
            entry.provider !== provider ||
            entry.mtimeMs < retainedSinceMs ||
            livePaths.has(filePath) ||
            !isRetained(filePath)
          )
            continue;
          retainedFiles.push({
            path: filePath,
            records:
              entry.tailRecords.length === 0
                ? entry.records
                : [...entry.records, ...entry.tailRecords],
            malformedRecords: entry.malformedRecords,
            cached: entry,
          });
        }
      }
      const kept: DirFileEntry[] = [];
      for (const file of retainedFiles) {
        if (isDaily && file.cached !== undefined) {
          const meta = getFileMeta(file.cached);
          if (
            !meta.hasDedupeKey &&
            (meta.maxTimestampMs < windowStartMs || meta.minTimestampMs > windowEndMs)
          ) {
            const malformed =
              file.malformedRecords.length === 0 ? [] : file.malformedRecords.filter(inWindow);
            if (malformed.length > 0) {
              kept.push({
                path: file.path,
                records: [],
                malformedRecords: malformed,
                preFiltered: true,
              });
            }
            continue;
          }
          if (isIsolatedCachedFile(file.cached)) {
            kept.push({ ...file, preFiltered: false });
            continue;
          }
        }
        // A keyed copy outside the window still claims its key, so a later copy is not counted.
        const records = file.records.filter(
          (record) => record.dedupeKey !== null || inWindow(record.timestampMs),
        );
        const malformedRecords =
          file.malformedRecords.length === 0 ? [] : file.malformedRecords.filter(inWindow);
        if (records.length > 0 || malformedRecords.length > 0) {
          kept.push({ ...file, records, malformedRecords, preFiltered: true });
        }
      }
      return kept;
    });
    // Usage two transcripts share counts in the first one, so saved files take the order an exact
    // scan reads them in: walked files in walk order, then the directory's deleted files.
    for (const { provider, dir, walked } of fromMemory ? [] : scannedDirs) {
      if (walked === undefined) continue;
      const within = withinDir(dir);
      const saved = [...fileCache.keys()];
      const members = new Set(
        saved.filter(
          (filePath) => fileCache.get(filePath)!.provider === provider && within(filePath),
        ),
      );
      if (members.size < 2) continue;
      const listed = new Set(walked);
      const target = [
        ...walked.filter((filePath) => members.has(filePath)),
        ...saved.filter((filePath) => members.has(filePath) && !listed.has(filePath)),
      ];
      let next = 0;
      const ordered = saved.map((filePath) => (members.has(filePath) ? target[next++]! : filePath));
      if (ordered.every((filePath, index) => filePath === saved[index])) continue;
      const entries = new Map(fileCache);
      fileCache.clear();
      for (const filePath of ordered) fileCache.set(filePath, entries.get(filePath)!);
      fileCacheVersion += 1;
      if (scanCacheLoaded) scanCacheChangedSinceBoot = true;
      cacheDirty = true;
    }

    // The models priced below, as UsageAggregator resolves them: an alias replaces rateModel.
    const rateModels = new Set<string>();
    // The folders the kind-of-work split places records by, gathered on the same walk.
    const placesWork = groupsPlaceWork(settings.usageWorkGroups);
    const workCwds = new Set<string>();
    const workFiles = new Map<
      string,
      { readonly provider: UsageProviderKind; readonly sourceDir: string }
    >();
    const addRateModel = (rawModel: string, rateModel: string | undefined) => {
      const alias = modelAliases.get(rawModel);
      const model = alias ?? rawModel;
      if (priceOverrides.has(model.trim())) return;
      rateModels.add(alias === undefined ? (rateModel ?? model) : model);
    };
    for (const [index, files] of filesByDir.entries()) {
      const sourceDir = scannedDirs[index]!.dir;
      for (const file of files) {
        if (placesWork) {
          for (const raw of file.records) {
            if (!file.preFiltered && raw.dedupeKey === null && !inWindow(raw.timestampMs)) {
              continue;
            }
            const record = correctedRecord(raw);
            if (record.cwd !== undefined) workCwds.add(record.cwd);
            else if (!workFiles.has(file.path)) {
              workFiles.set(file.path, { provider: record.provider, sourceDir });
            }
          }
        }
        if (
          file.cached !== undefined &&
          !file.preFiltered &&
          !getFileMeta(file.cached).hasUnresolvedTier
        ) {
          const meta = getFileMeta(file.cached);
          if (
            meta.allHaveDedupeKey ||
            (meta.minTimestampMs >= strictWindowMinMs && meta.maxTimestampMs <= strictWindowMaxMs)
          ) {
            for (const item of meta.models) addRateModel(item.model, item.rateModel);
            continue;
          }
          for (const record of file.records) {
            if (record.dedupeKey !== null || inWindow(record.timestampMs)) {
              addRateModel(record.model, record.rateModel);
            }
          }
          continue;
        }
        for (const record of file.records) addRateModel(record.model, record.rateModel);
      }
    }
    // Capture fileCacheVersion before refreshForUnlistedModels or resolveServiceTiers can yield
    // to concurrent scans that replace collected file snapshots.
    let scanFileCacheVersion = fileCacheVersion;
    // A saved answer prices with saved rates and the full scan after it refetches.
    if (!fromMemory) yield* refreshForUnlistedModels(rateModels);
    const work = yield* placeWork(settings, { cwds: workCwds, files: workFiles });

    const closedRecords: UsageRecord[] = [];
    if (liveOrigins !== null && closedSpan !== null) {
      for (const files of filesByDir) {
        for (const file of files) {
          for (const record of file.records) {
            if (
              record.timestampMs >= windowStartMs &&
              record.timestampMs < windowEndMs &&
              isClosedAt(record.timestampMs)
            )
              closedRecords.push(record);
          }
        }
      }
    }
    const overlapsClosed =
      closedSpan !== null &&
      windowStartMs <= closedSpan.throughMs &&
      windowEndMs > closedSpan.fromMs;
    const closed =
      liveOrigins === null || closedSpan === null || !overlapsClosed
        ? null
        : yield* unlessUnreadable(
            usageOrigins.readClosed({
              span: closedSpan,
              sessionIds: [...new Set(closedRecords.map((record) => record.sessionId))],
            }),
          );
    // A transcript found after its day closed has no stored label: it is worked out live.
    const orphaned =
      closed !== null &&
      liveSinceMs > windowStartMs &&
      closedRecords.some((record) => closed.labels.labelAt(record) === undefined);
    const orphanOrigins =
      orphaned && closedSpan !== null
        ? yield* unlessUnreadable(
            usageOrigins.read(windowStartMs, Math.min(windowEndMs, closedSpan.throughMs + 1)),
          )
        : liveOrigins;
    const liveIndex = liveOrigins === null ? null : new UsageOrigins.UsageOriginIndex(liveOrigins);
    const orphanIndex =
      orphanOrigins === liveOrigins
        ? liveIndex
        : orphanOrigins === null
          ? null
          : new UsageOrigins.UsageOriginIndex(orphanOrigins);
    const storedLabelOf = (record: UsageRecord) =>
      isClosedAt(record.timestampMs) ? closed?.labels.labelAt(record) : undefined;
    const labelOf =
      liveIndex === null || orphanIndex === null || (closed === null && overlapsClosed)
        ? null
        : (record: UsageRecord) =>
            storedLabelOf(record) ??
            (isClosedAt(record.timestampMs) ? orphanIndex : liveIndex).lookup(record);
    // What a close can write down next: this read's records after the last close.
    const openRecords: UsageOrigins.OriginRecord[] | null =
      labelOf === null || input.modelFilter !== undefined ? null : [];
    const closedThroughMs = closedSpan?.throughMs ?? UsageClose.CLOSE_FROM_MS - 1;

    // Snapshot rates and pricing metadata together before resolveServiceTiers can yield to a concurrent refresh.
    const scanRates = rates;
    const scanRatesVersion = ratesVersion;
    const summaryPricing = pricing();
    const counted: CountedRecord[] | null = withRecords ? [] : null;
    const rateModelResolver = (provider: UsageProviderKind, model: string) =>
      providerRateModels.get(provider)?.(model);

    const aggregator = new UsageAggregator({
      timeZone: input.timeZone,
      sinceDay: input.sinceDay,
      untilDay: input.untilDay,
      resolution: input.resolution ?? "day",
      ...hourlyWindow,
      rates: scanRates,
      priceOverrides,
      modelAliases,
      rateModel: rateModelResolver,
      ...(input.modelFilter === undefined ? {} : { modelFilter: input.modelFilter }),
      ...(counted === null ? {} : { onRecord: (entry: CountedRecord) => counted.push(entry) }),
      // With no project in a group, every bucket is Other and needs no split on the wire.
      ...(placesWork
        ? {
            attributeWork: (record: UsageRecord, filePath: string | undefined) =>
              work.placeOf(record, filePath),
          }
        : {}),
      ...(labelOf === null
        ? {}
        : {
            attributeOrigin: (record: UsageRecord, sourcePath: string | undefined) => {
              if (openRecords !== null && record.timestampMs > closedThroughMs) {
                const { sessionId, timestampMs, cwd } = record;
                openRecords.push({ sessionId, timestampMs, cwd });
              }
              return UsageOrigins.settleOrigin(
                labelOf(record),
                record.timestampMs,
                (sourcePath === undefined ? undefined : recordSources.get(sourcePath)) ?? "live",
              );
            },
          }),
    });

    let resolvedAny = false;
    for (const { reader } of transcriptReaders) {
      if (reader.resolveServiceTiers === undefined || fromMemory) continue;
      const pending = new Set<UsageRecord>();
      for (const [index, files] of filesByDir.entries()) {
        if (scannedDirs[index]?.provider !== reader.provider) continue;
        for (const file of files) {
          if (file.cached !== undefined && !getFileMeta(file.cached).hasUnresolvedTier) continue;
          for (const raw of file.records) {
            const record = correctedRecord(raw);
            if (
              record.provider === reader.provider &&
              record.unresolvedServiceTierTurnId !== undefined &&
              record.timestampMs >= windowStartMs &&
              record.timestampMs < windowEndMs
            ) {
              pending.add(record);
            }
          }
        }
      }
      if (pending.size === 0) continue;
      const resolved = yield* reader
        .resolveServiceTiers([...pending])
        .pipe(Effect.provideContext(readerContext));
      for (const [record, speed] of resolved) {
        const { unresolvedServiceTierTurnId: _turnId, ...rest } = record;
        resolvedRecords.set(record, { ...rest, speed });
        resolvedAny = true;
      }
    }
    const replacedCachedEntries = new Map<CachedFile, CachedFile>();
    if (resolvedAny) {
      for (const [filePath, entry] of fileCache) {
        const records = correctedBatch(entry.records);
        const tailRecords = correctedBatch(entry.tailRecords);
        if (records === entry.records && tailRecords === entry.tailRecords) continue;
        // Update the current entry by identity; a slow resolver cannot restore an older file.
        const updated: CachedFile = { ...entry, records, tailRecords };
        setFileCache(filePath, updated);
        scanFileCacheVersion += 1;
        replacedCachedEntries.set(entry, updated);
        cacheDirty = true;
      }
    }

    const allFiles: DirFileEntry[] = [];
    const activeCachedFiles = new Map<DirFileEntry, CachedFile>();
    const seenCachedFiles = new Set<CachedFile>();
    const duplicateCachedFiles = new Set<CachedFile>();
    const externalCollisions = new Set<string>();
    let staleFileSnapshot = false;
    for (const [dirIndex, files] of filesByDir.entries()) {
      const dirProvider = scannedDirs[dirIndex]!.provider;
      const isTranscriptProvider = transcriptFormats.has(dirProvider);
      for (const file of files) {
        allFiles.push(file);
        const resolvedCached =
          file.cached === undefined
            ? undefined
            : (replacedCachedEntries.get(file.cached) ?? file.cached);
        const currentCached = fileCache.get(file.path);
        // If a concurrent scan replaced or removed this file in fileCache while yields ran,
        // treat this snapshot as uncached so dedupe keys collide safely and skip summary caching.
        const activeCached =
          resolvedCached !== undefined && currentCached === resolvedCached
            ? resolvedCached
            : undefined;
        if (activeCached !== undefined) {
          activeCachedFiles.set(file, activeCached);
          if (seenCachedFiles.has(activeCached)) duplicateCachedFiles.add(activeCached);
          else seenCachedFiles.add(activeCached);
        } else {
          const overwrittenBySameProvider =
            currentCached === undefined || currentCached.provider === dirProvider;
          if (
            (resolvedCached !== undefined && overwrittenBySameProvider) ||
            (isTranscriptProvider && file.records.length > 0 && overwrittenBySameProvider)
          ) {
            staleFileSnapshot = true;
          }
          for (const record of file.records) {
            if (record.dedupeKey !== null && dedupeKeyCounts.has(record.dedupeKey)) {
              externalCollisions.add(record.dedupeKey);
            }
          }
        }
      }
    }
    const crossFileSessions = sharedSessions(allFiles);
    // Fork: a file's rollup skips the per-record origin, kind-of-work and export callbacks.
    const rollupsKeepSplits = counted === null && !placesWork && labelOf === null;

    const rollupContextKey = isDaily
      ? encodeUsageRecordKey([
          input.timeZone,
          scanRatesVersion,
          settings.usagePriceOverrides,
          settings.usageModelAliases,
          input.modelFilter ?? null,
        ])
      : "";
    const rollupDayFormatter = isDaily ? makeUsageDayFormatter(input.timeZone) : undefined;
    const getOrBuildRollup = (entry: CachedFile): PreAggregatedFileRollup => {
      let byContext = fileRollupCache.get(entry);
      const existing = byContext?.get(rollupContextKey);
      if (existing !== undefined) return existing;
      const rollup = preAggregateFileRecords(
        entry.records,
        {
          timeZone: input.timeZone,
          rates: scanRates,
          priceOverrides,
          modelAliases,
          rateModel: rateModelResolver,
          ...(input.modelFilter === undefined ? {} : { modelFilter: input.modelFilter }),
        },
        rollupDayFormatter,
      );
      if (byContext === undefined) {
        byContext = new Map();
        fileRollupCache.set(entry, byContext);
      } else if (byContext.size >= FILE_ROLLUP_CONTEXT_LIMIT) {
        const oldestKey = byContext.keys().next().value;
        if (oldestKey !== undefined) byContext.delete(oldestKey);
      }
      byContext.set(rollupContextKey, rollup);
      return rollup;
    };

    for (const [
      index,
      {
        provider,
        dir,
        volumeId,
        physicalSourceId,
        files,
        status,
        message,
        refreshing,
        hostId: sourceHostId,
      },
    ] of scannedDirs.entries()) {
      let scannedFiles = 0;
      let skippedFiles = 0;
      let malformedRecords = 0;
      // Distinct per directory. Buckets carry per-cell session counts, but a
      // session spans days and models, so clients total this figure instead.
      const sessionIds = new Set<string>();
      let counted = false;

      for (const file of filesByDir[index] ?? []) {
        const cached = activeCachedFiles.get(file);
        const canUseRollup =
          rollupsKeepSplits &&
          isDaily &&
          cached !== undefined &&
          isIsolatedCachedFile(cached) &&
          !duplicateCachedFiles.has(cached) &&
          (externalCollisions.size === 0 ||
            !getFileMeta(cached).uniqueDedupeKeys.some((key) => externalCollisions.has(key))) &&
          !(
            sharedSessionProviders.has(provider) &&
            getFileMeta(cached).sessionIds.some((id) => crossFileSessions.has(id))
          );

        if (canUseRollup) {
          const rollup = getOrBuildRollup(cached);
          const malformedInWindow = file.preFiltered
            ? file.malformedRecords.length
            : file.malformedRecords.length === 0
              ? 0
              : file.malformedRecords.filter(inWindow).length;
          const hasRelevant =
            getFileMeta(cached).hasDedupeKey ||
            rollup.rawDays.some((day) => day >= input.sinceDay && day <= input.untilDay);
          if (!hasRelevant && malformedInWindow === 0) continue;
          malformedRecords += malformedInWindow;
          if (!hasRelevant) {
            skippedFiles += 1;
            continue;
          }
          scannedFiles += 1;
          for (const bucket of rollup.buckets) {
            if (aggregator.addPreAggregated(bucket, dir)) {
              counted = true;
              for (const sessionId of bucket.sessionIds) sessionIds.add(sessionId);
            }
          }
          continue;
        }

        const records = file.preFiltered
          ? file.records
          : file.records.filter(
              (record) => record.dedupeKey !== null || inWindow(record.timestampMs),
            );
        const fileMalformed = file.preFiltered
          ? file.malformedRecords
          : file.malformedRecords.length === 0
            ? []
            : file.malformedRecords.filter(inWindow);
        if (records.length === 0 && fileMalformed.length === 0) continue;

        malformedRecords += fileMalformed.length;
        if (records.length === 0) {
          skippedFiles += 1;
          continue;
        }
        scannedFiles += 1;
        const eventOccurrences = new Map<string, number>();
        for (const rawRecord of records) {
          const record = correctedRecord(rawRecord);
          let dedupeKey = record.dedupeKey;
          if (
            dedupeKey === null &&
            sharedSessionProviders.has(record.provider) &&
            crossFileSessions.has(record.sessionId)
          ) {
            // A record with the provider's own id dedupes on it. Others dedupe moved copies but
            // retain repeated equal events within a file, including second-precision timestamps.
            const key = encodeUsageRecordKey([
              record.provider,
              record.sessionId,
              record.timestampMs,
              record.model,
              record.totals,
            ]);
            const occurrence = (eventOccurrences.get(key) ?? 0) + 1;
            eventOccurrences.set(key, occurrence);
            dedupeKey = key + ":" + occurrence;
          }
          if (aggregator.add(record, dir, file.path, dedupeKey)) {
            counted = true;
            if (record.sessionId.length > 0) sessionIds.add(record.sessionId);
          }
        }
      }

      const sourceMessage =
        message ?? (files === null ? "No transcript directory on this environment." : null);
      sources.push({
        fingerprint: {
          hostId: sourceHostId ?? hostId,
          provider,
          resolvedHomePath: dir,
          volumeId,
          ...(physicalSourceId === undefined ? {} : { physicalSourceId }),
        },
        status:
          files === null && scannedFiles === 0
            ? "missing"
            : malformedRecords > 0
              ? status === undefined || status === "ok"
                ? "partial"
                : status
              : (status ?? "ok"),
        scannedFiles,
        skippedFiles,
        malformedRecords,
        distinctSessions: sessionIds.size,
        message:
          malformedRecords > 0
            ? [sourceMessage, formatMalformedUsageWarning(malformedRecords)]
                .filter(Boolean)
                .join(" ")
            : sourceMessage,
        // A saved answer misses what changed since its scan, so the client must ask again. An
        // empty source stays unmarked: it would only flash a loading row.
        ...(refreshing || (fromMemory && counted && transcriptFormats.has(provider))
          ? { refreshing: true }
          : {}),
      });
    }

    yield* settingsService
      .withSettingsSnapshot((currentSettings) =>
        Effect.sync(() => {
          if (settings.usageHistoryRetentionDays === currentSettings.usageHistoryRetentionDays) {
            let pruned = 0;
            for (const [filePath, entry] of fileCache) {
              if (entry.mtimeMs < retentionCutoffMs && deleteFileCache(filePath)) {
                pruned += 1;
                scanFileCacheVersion += 1;
              }
            }
            if (pruned > 0) {
              cacheDirty = true;
              // Pruned files are no longer saved, so nothing before the cutoff stays covered.
              for (const [key, since] of coveredSince) {
                if (since < retentionCutoffMs) coveredSince.set(key, retentionCutoffMs);
              }
              for (const [key, entries] of lastFullScans) {
                lastFullScans.set(
                  key,
                  entries.map((entry) =>
                    entry.windowStartMs < retentionCutoffMs
                      ? { ...entry, windowStartMs: retentionCutoffMs }
                      : entry,
                  ),
                );
              }
            }
          }
        }),
      )
      .pipe(
        Effect.catchCause((cause) =>
          Effect.logWarning("failed to read settings before pruning the usage cache", { cause }),
        ),
      );

    const aggregated = aggregator.finish();
    // Reused scans keep their scan time: clients let the newest read win when two servers share a directory.
    const readAt =
      effectiveScannedAtMs < startedAtMs
        ? DateTime.makeUnsafe(effectiveScannedAtMs)
        : yield* DateTime.now;
    const finishedAtMs = yield* Clock.currentTimeMillis;
    const sharedWork = sharedWorkOf(settings.usageWorkGroups, settings.usageWorkShareOther);
    const workGroupColors = workGroupColorsOf(settings.usageWorkGroups);
    const pendingAccessRequests = yield* accessRequests(settings).pipe(
      Effect.provideContext(readerContext),
    );
    const revision = computeUsageSummaryRevision(input, aggregated.buckets);

    const summary = {
      contractVersion: USAGE_CONTRACT_VERSION,
      readAt: DateTime.formatIso(readAt),
      timeZone: input.timeZone,
      sinceDay: input.sinceDay,
      untilDay: input.untilDay,
      buckets: aggregated.buckets,
      ...(labelOf === null ? {} : { devices: true as const }),
      workGroups: work.groups,
      ...(Object.keys(workGroupColors).length === 0 ? {} : { workGroupColors }),
      ...(sharedWork.length === 0 ? {} : { sharedWork }),
      ...(work.members.length === 0 ? {} : { workMembers: work.members }),
      sources,
      pricing: summaryPricing,
      scanDurationMs: Math.max(0, finishedAtMs - startedAtMs),
      ...(input.modelFilter === undefined ? {} : { modelFilter: input.modelFilter }),
      accessRequests: pendingAccessRequests,
      revision,
    } satisfies UsageSummary;
    const memberByKey = new Map(work.members.map((member) => [member.key, member]));
    const records =
      counted === null
        ? null
        : counted
            .toSorted((a, b) => a.record.timestampMs - b.record.timestampMs)
            .map((entry) =>
              toUsageExportRecord(
                entry,
                entry.origin !== null && storedLabelOf(entry.record) !== undefined,
                memberByKey,
              ),
            );

    const isSettledSummary =
      !fromMemory &&
      !staleFileSnapshot &&
      scanFileCacheVersion === fileCacheVersion &&
      pendingAccessRequests.length === 0 &&
      !sources.some(
        (source) =>
          source.refreshing === true || source.status === "partial" || source.status === "failed",
      );
    if (isSettledSummary) {
      rememberSummary(
        summaryCacheKey(input, settings, scanRatesVersion, scanFileCacheVersion),
        summary,
        aggregated.originReasons ?? null,
        effectiveScannedAtMs,
      );
      if (isDaily) {
        rememberPersistedSummary(
          persistedSummaryKey(input, settings),
          summary,
          scanRatesVersion,
          scanFileCacheVersion,
        );
      }
    }

    return {
      summary,
      originReasons: aggregated.originReasons ?? null,
      records,
      fromMemory,
      openRecords,
    };
  });

  const readWindow = Effect.fn("UsageService.readWindow")(function* (
    input: UsageSummaryInput,
    settings: ServerSettingsValue,
    provisional: boolean,
    withRecords: boolean,
  ) {
    const scanned = yield* scanSummary(input, settings, provisional, withRecords);
    // With nothing marked refreshing the client would keep a saved answer as final.
    return scanned.fromMemory &&
      !scanned.summary.sources.some((source) => source.refreshing === true)
      ? yield* scanSummary(input, settings, false, withRecords)
      : scanned;
  });

  type WindowRead = Effect.Success<ReturnType<typeof readWindow>>;
  const inflightScans = new Map<string, Deferred.Deferred<WindowRead, UsageReadError>>();

  const scanKey = (
    input: UsageSummaryInput,
    settings: ServerSettingsValue,
    provisional: boolean,
    withRecords: boolean,
  ): string =>
    JSON.stringify([
      input.timeZone,
      input.sinceDay,
      input.untilDay,
      input.resolution ?? "day",
      input.sinceTime ?? null,
      input.untilTime ?? null,
      settings,
      input.awaitRefresh === true,
      provisional,
      input.modelFilter ?? null,
      withRecords,
      !provisional ? (input.maxStaleMs ?? 0) : 0,
    ]);

  const readShared = Effect.fn("UsageService.readShared")(function* (
    requested: UsageSummaryInput,
    withRecords = false,
  ) {
    const { modelFilter: requestedFilter, ifRevision: _ifRevision, ...unfiltered } = requested;
    const modelFilter = canonicalModelFilter(requestedFilter);
    const input = modelFilter === undefined ? unfiltered : { ...unfiltered, modelFilter };
    const settings = yield* readSettings;
    const provisional = input.provisional === true && input.awaitRefresh !== true;
    const key = scanKey(input, settings, provisional, withRecords);
    const deferred = yield* Effect.uninterruptible(
      Effect.gen(function* () {
        const existing = inflightScans.get(key);
        if (existing !== undefined) return existing;

        // Register and fork atomically so cancellation cannot leave a Deferred without a scan.
        const created = Deferred.makeUnsafe<WindowRead, UsageReadError>();
        inflightScans.set(key, created);
        // Detach so caller departure cannot cancel shared scans; finished scans warm the cache.
        // Register writes before releasing waiters, but start writing after delivering their summary.
        yield* readWindow(input, settings, provisional, withRecords).pipe(
          Effect.onExit((exit) =>
            Effect.sync(() => inflightScans.delete(key)).pipe(
              Effect.andThen(
                Exit.isSuccess(exit) ? Effect.andThen(schedulePersist, scheduleClose) : Effect.void,
              ),
              Effect.andThen(Deferred.done(created, exit)),
            ),
          ),
          Effect.forkDetach,
        );
        return created;
      }),
    );
    return yield* Deferred.await(deferred);
  });

  const utcDay = (ms: number) =>
    UsageDay.make(DateTime.formatIso(DateTime.makeUnsafe(ms)).slice(0, 10));
  /**
   * The records a close after `afterMs` through `throughMs` labels. It reads the UTC days the span
   * covers, so it does not depend on which window a client asked for. Undefined while a source is
   * still refreshing, since it has not given all its records yet.
   */
  const closingRecords = Effect.fn("UsageService.closingRecords")(function* (
    afterMs: number,
    throughMs: number,
  ) {
    const read = yield* readShared({
      timeZone: "UTC",
      sinceDay: utcDay(afterMs + 1),
      untilDay: utcDay(throughMs),
      awaitRefresh: true,
    });
    if (read.openRecords === null) return "unreadable" as const;
    return read.summary.sources.some((source) => source.refreshing)
      ? ("refreshing" as const)
      : read.openRecords;
  });

  /** Writes down every label older than a day once the open tail is longer than two days. */
  const closeDue = Effect.gen(function* () {
    const span = yield* usageOrigins.closedSpan;
    const nowMs = yield* Clock.currentTimeMillis;
    const afterMs = span?.throughMs ?? UsageClose.CLOSE_FROM_MS - 1;
    if (nowMs - afterMs <= UsageClose.CLOSE_DUE_MS) return;
    const throughMs = nowMs - UsageClose.CLOSE_AGE_MS;
    const records = yield* closingRecords(afterMs, throughMs);
    if (typeof records === "string") return;
    const outcome = yield* usageOrigins.close(throughMs, records);
    if (outcome.closed) yield* Effect.logInfo("Usage closed its labels", outcome);
  });
  const closeLock = yield* Semaphore.make(1);
  const layerScope = yield* Effect.scope;
  // The read that triggers a close returns first; a close already running is not queued again.
  const scheduleClose: Effect.Effect<void> = closeDue.pipe(
    closeLock.withPermitsIfAvailable(1),
    Effect.catchCause((cause) => Effect.logWarning("Usage could not close its labels", cause)),
    Effect.asVoid,
    Effect.withSpan("UsageService.closeDue"),
    Effect.forkIn(layerScope),
    Effect.map(trackPending),
  );

  const isoAt = (ms: number) => DateTime.formatIso(DateTime.makeUnsafe(ms));
  const closeBackupDir = path.join(config.stateDir, "usage-closes");
  const refuse = (reason: UsageClose.UsageCloseError["reason"], detail: string) =>
    new UsageClose.UsageCloseError({ reason, detail });
  // Waits for a daily close already running, and keeps one from starting meanwhile.
  const closeThrough = Effect.fn("UsageService.closeThrough")(
    function* (input: { readonly throughMs: number; readonly dryRun: boolean }) {
      const { throughMs, dryRun } = input;
      const nowMs = yield* Clock.currentTimeMillis;
      if (throughMs > nowMs - UsageClose.SETTLE_MS)
        return yield* refuse(
          "unsettled",
          throughMs > nowMs
            ? `${isoAt(throughMs)} is in the future.`
            : `${isoAt(throughMs)} is under ${UsageClose.SETTLE_MS / 60_000} minutes ago, so its labels may still change.`,
        );
      const span = yield* usageOrigins.closedSpan;
      const afterMs = span?.throughMs ?? UsageClose.CLOSE_FROM_MS - 1;
      if (throughMs <= afterMs)
        return yield* refuse(
          "alreadyClosed",
          `labels are already closed through ${isoAt(afterMs)}; a close never moves back.`,
        );
      const records = yield* closingRecords(afterMs, throughMs);
      if (records === "unreadable")
        return yield* refuse("failed", "the server could not read T3's usage origins.");
      if (records === "refreshing")
        return yield* refuse("refreshing", "a usage source is still refreshing; try again.");
      let backupPath: string | null = null;
      if (!dryRun) {
        const takenAt = DateTime.formatIso(yield* DateTime.now);
        backupPath = yield* UsageClose.backupClosedTables({
          dir: closeBackupDir,
          id: `close-${takenAt.replace(/[-:.]/g, "").slice(0, 18)}`,
          takenAt,
        }).pipe(
          Effect.provideService(SqlClient.SqlClient, sql),
          Effect.provideService(FileSystem.FileSystem, fileSystem),
          Effect.provideService(Path.Path, path),
        );
      }
      const outcome = yield* usageOrigins.close(throughMs, records, { dryRun });
      if (outcome.closed) yield* Effect.logInfo("Usage closed its labels on request", outcome);
      if (!outcome.closed && outcome.why !== "dryRun")
        return yield* outcome.why === "differs"
          ? refuse(
              "differs",
              "labels read back differently, so nothing was written (see the server log).",
            )
          : refuse("superseded", "another close moved the closed span meanwhile; try again.");
      return {
        dryRun,
        closedThrough: span === null ? null : isoAt(span.throughMs),
        through: isoAt(throughMs),
        records: outcome.records,
        sessionRows: outcome.sessionRows,
        promptRows: outcome.promptRows,
        born: outcome.born,
        backupPath,
      } satisfies UsageCloseResult;
    },
    closeLock.withPermits(1),
    Effect.mapError((error) =>
      error._tag === "UsageCloseError" ? error : refuse("failed", error.message),
    ),
  );

  const annotationsPath = path.join(config.stateDir, USAGE_ANNOTATIONS_FILE_NAME);
  const readSummary = Effect.fn("UsageService.readSummary")(function* (
    requested: UsageSummaryInput,
  ) {
    const { summary: read } = yield* readShared(requested);
    const summary: UsageSummary =
      requested.ifRevision !== undefined &&
      read.revision !== undefined &&
      requested.ifRevision === read.revision
        ? { ...read, buckets: [], notModified: true }
        : read;
    const annotations = yield* readUsageAnnotations(annotationsPath).pipe(
      Effect.provideService(FileSystem.FileSystem, fileSystem),
    );
    return annotations.length === 0 ? summary : { ...summary, annotations };
  });

  const readOriginReasons = Effect.fn("UsageService.readOriginReasons")(function* (
    window: Pick<UsageSummaryInput, "sinceDay" | "untilDay" | "timeZone">,
  ) {
    const { originReasons } = yield* readShared(window);
    if (originReasons === null) {
      return yield* new UsageReadError({
        reason: "scanFailed",
        detail: "Could not read the origins of T3 prompts.",
      });
    }
    return originReasons;
  });

  const readRecords = Effect.fn("UsageService.readRecords")(function* (
    window: Pick<UsageSummaryInput, "sinceDay" | "untilDay" | "timeZone">,
  ) {
    // Waits for every source, as a close does, so an export never holds part of a day.
    const { records } = yield* readShared({ ...window, awaitRefresh: true }, true);
    return records ?? [];
  });

  return {
    readSummary,
    readOriginReasons,
    readRecords,
    refreshRates,
    closeThrough,
    awaitPersisted,
  } as const;
});

const encodeRevisionPayload = Schema.encodeSync(Schema.fromJsonString(Schema.Unknown));

function computeUsageSummaryRevision(input: UsageSummaryInput, buckets: unknown): string {
  return NodeCrypto.createHash("sha256")
    .update(
      encodeRevisionPayload([
        USAGE_CONTRACT_VERSION,
        input.timeZone,
        input.sinceDay,
        input.untilDay,
        input.resolution ?? "day",
        input.sinceTime ?? null,
        input.untilTime ?? null,
        input.modelFilter ?? null,
        buckets,
      ]),
    )
    .digest("base64url");
}

export const layer = Layer.effect(UsageService, make);
