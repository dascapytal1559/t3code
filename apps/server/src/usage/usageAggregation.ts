// oxlint-disable effecttsgo/global-date -- pure aggregation that formats record timestamps with Date and Intl; it never reads the current time
import {
  usageOriginCountsByDefault,
  usageProcessOf,
  type UsageBucket,
  type UsageCategoryCost,
  type UsageDay,
  type UsageDeviceBand,
  type UsageExportRecord,
  type UsageWorkMember,
  type UsageModelFilter,
  type UsageModelSelector,
  type UsageOriginReasonUsage,
  type UsageProcessBand,
  type UsageResolution,
  type UsageSplit,
  type UsageSplitAmount,
  type UsageTokenTotals,
} from "@t3tools/contracts";

import { EMPTY_TOTALS, type UsageRecord } from "@t3tools/provider-core/server/usage";
import type { UsageOriginKey } from "./UsageOrigins.ts";
import {
  lookupRate,
  priceUsageWithCacheSavings,
  type PricedUsage,
  type RateTable,
} from "./usagePricing.ts";

// en-CA gives ISO-ordered parts in the requested zone; Date getters are host-local.
function makeDayFormatter(timeZone: string): (timestampMs: number) => string | null {
  let format: Intl.DateTimeFormat;
  try {
    format = new Intl.DateTimeFormat("en-CA", {
      timeZone,
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
    });
  } catch {
    format = new Intl.DateTimeFormat("en-CA", {
      timeZone: "UTC",
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
    });
  }
  // Cache quarter-hour slots to avoid per-record Intl calls; fixed-offset midnight can split slots and needs exact formatting.
  const days = new Map<number, string | null>();
  return (timestampMs) => {
    if (!Number.isFinite(timestampMs) || Math.abs(timestampMs) > MAX_DATE_MS) {
      return null;
    }
    const slot = Math.floor(timestampMs / QUARTER_HOUR_MS);
    let day = days.get(slot);
    if (day === undefined) {
      const first = format.format(new Date(Math.max(-MAX_DATE_MS, slot * QUARTER_HOUR_MS)));
      const last = format.format(new Date(Math.min(MAX_DATE_MS, (slot + 1) * QUARTER_HOUR_MS - 1)));
      day = first === last ? first : null;
      days.set(slot, day);
    }
    return day ?? format.format(new Date(timestampMs));
  };
}

const MAX_DATE_MS = 8_640_000_000_000_000;
const QUARTER_HOUR_MS = 15 * 60 * 1000;
const HOUR_MS = 60 * 60 * 1000;

interface MutableBucket {
  totals: { -readonly [K in keyof UsageTokenTotals]: number };
  costUsd: number;
  cacheSavingsUsd: number;
  categoryCostUsd: UsageCategoryCost | null;
  fastCostUsd: number;
  ultrafastCostUsd: number;
  speedPremiumUsd: number;
  records: number;
  unpricedRecords: number;
  unpricedTokens: number;
  providerReportedRecords: number;
  sessions: Set<string>;
  devices: Map<UsageDeviceBand, SplitCell> | null;
  processes: Map<UsageProcessBand, SplitCell> | null;
  /** Keyed by group name, `""` for no group. */
  work: Map<string, SplitCell> | null;
  /** Keyed by member, for usage in groups that open into members. */
  workMembers: Map<string, SplitCell> | null;
}

interface SplitCell {
  tokens: number;
  costUsd: number;
}

export interface AggregateOptions {
  readonly timeZone: string;
  readonly sinceDay: string;
  readonly untilDay: string;
  readonly rates: RateTable;
  readonly priceOverrides?: RateTable;
  readonly modelAliases?: ReadonlyMap<string, string>;
  readonly rateModel?: (provider: UsageRecord["provider"], model: string) => string | undefined;
  readonly modelFilter?: UsageModelFilter;
  readonly resolution?: UsageResolution;
  readonly sinceTimeMs?: number;
  readonly untilTimeMs?: number;
  /** Splits kept records by origin after dedupe and filtering, so the origins partition the totals. */
  readonly attributeOrigin?: (
    record: UsageRecord,
    sourcePath: string | undefined,
  ) => UsageOriginKey | null;
  /** Places kept records in a kind-of-work group by their folder, or else their transcript's. */
  readonly attributeWork?: (
    record: UsageRecord,
    filePath: string | undefined,
  ) => { readonly group: string; readonly member: string | null } | null;
  /** Sees each counted record once, after its copies merge, with its price and origin. */
  readonly onRecord?: (counted: CountedRecord) => void;
}

export interface CountedRecord {
  readonly record: UsageRecord;
  readonly priced: PricedUsage;
  readonly origin: UsageOriginKey | null;
  readonly group: string | null;
  /** Its member key in `group`; null outside a group that opens into members. */
  readonly member: string | null;
}

/**
 * A counted record in the export's shape; `final` says its origin label is written down, and
 * `members` names its member as the summary's `workMembers` do.
 */
export function toUsageExportRecord(
  { record, priced, origin, group, member }: CountedRecord,
  final: boolean,
  members: ReadonlyMap<string, UsageWorkMember>,
): UsageExportRecord {
  const named = member === null ? undefined : members.get(member);
  return {
    at: new Date(record.timestampMs).toISOString(),
    provider: record.provider,
    model: record.model,
    sessionId: record.sessionId,
    callId: record.dedupeKey,
    tokens: {
      input: record.totals.uncachedInputTokens,
      cacheRead: record.totals.cachedInputTokens,
      cacheWrite: record.totals.cacheCreationTokens,
      output: record.totals.outputTokens,
    },
    costUsd: priced.costSource === "unpriced" ? null : priced.costUsd,
    origin:
      origin === null
        ? null
        : {
            device: origin.origin,
            started: startedOf(origin),
            ...(origin.via === undefined ? {} : { via: origin.via }),
            basis: origin.basis,
            reason: origin.reason,
            process: usageProcessOf(origin),
            ...(origin.claim === undefined ? {} : { claim: origin.claim }),
            ...(origin.folder === true ? { folder: true as const } : {}),
            ...(origin.registered === true ? { registered: true as const } : {}),
            ...(origin.cause === true ? { cause: true as const } : {}),
            ...(origin.root === undefined ? {} : { promptThreadId: origin.root.threadId }),
          },
    final,
    group,
    member:
      named === undefined
        ? null
        : {
            key: named.key,
            name: named.name,
            ...(named.hidden === true ? { hidden: true as const } : {}),
          },
  };
}

/** Orchestrated when an agent sent the prompt on behalf of the device's typed one. */
const startedOf = (key: UsageOriginKey) => (key.via === undefined ? "direct" : "orchestrated");

/** The band a settled origin draws in; history from before origins, or archived, is unlabelled. */
function deviceBand(key: UsageOriginKey): UsageDeviceBand {
  const started = startedOf(key) === "direct" ? "Direct" : "Orchestrated";
  if (key.origin === "phone") return `phone${started}`;
  return key.basis === "beforeOrigins" || key.basis === "archive"
    ? "unlabelled"
    : `computer${started}`;
}

type MutableOriginReasonUsage = {
  -readonly [K in keyof UsageOriginReasonUsage]: UsageOriginReasonUsage[K];
};

export function usageTimestampFilter(
  options: Pick<
    AggregateOptions,
    "timeZone" | "sinceDay" | "untilDay" | "sinceTimeMs" | "untilTimeMs"
  >,
) {
  const toDay = makeDayFormatter(options.timeZone);
  return (timestampMs: number) => {
    if (options.sinceTimeMs !== undefined && options.untilTimeMs !== undefined) {
      return timestampMs >= options.sinceTimeMs && timestampMs < options.untilTimeMs;
    }
    const day = toDay(timestampMs);
    return day !== null && day >= options.sinceDay && day <= options.untilDay;
  };
}

export function resolveModelAliases(
  aliases: Readonly<Record<string, string>>,
): ReadonlyMap<string, string> {
  const models = Object.keys(aliases);
  const memo = new Map<string, string | null>();
  for (const model of models) {
    if (memo.has(model)) continue;
    const path: string[] = [];
    let target = model;
    while (Object.hasOwn(aliases, target) && !memo.has(target)) {
      path.push(target);
      // Null marks both the active walk and paths that end in a cycle.
      memo.set(target, null);
      target = aliases[target]!;
    }
    const terminal = Object.hasOwn(aliases, target) ? (memo.get(target) ?? null) : target;
    for (const alias of path) memo.set(alias, terminal);
  }

  const resolved = new Map<string, string>();
  for (const model of models) {
    const target = memo.get(model);
    if (target !== null && target !== undefined) resolved.set(model, target);
  }
  return resolved;
}

/** Matches original IDs, so an alias cannot pull excluded usage into a kept model. */
function keepsUsageRecord(filter: UsageModelFilter | undefined, record: UsageRecord): boolean {
  if (filter === undefined) return true;
  const model = record.model.trim();
  const matches = (selector: UsageModelSelector) =>
    selector.model === model &&
    (selector.provider === undefined || selector.provider === record.provider);
  return (filter.include?.some(matches) ?? true) && !(filter.exclude?.some(matches) ?? false);
}

const selectorKey = (selector: UsageModelSelector) =>
  JSON.stringify([selector.provider ?? null, selector.model]);

const canonicalSelectors = (selectors: readonly UsageModelSelector[]) =>
  [...new Map(selectors.map((selector) => [selectorKey(selector), selector]))]
    // Code-unit order, so servers in different locales echo the same form.
    .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
    .map(([, selector]) => selector);

/** Equal filters get one form, so they share scans and clients can compare echoed filters. */
export function canonicalModelFilter(
  filter: UsageModelFilter | undefined,
): UsageModelFilter | undefined {
  if (filter === undefined) return undefined;
  const exclude = filter.exclude?.length ? canonicalSelectors(filter.exclude) : undefined;
  if (filter.include === undefined && exclude === undefined) return undefined;
  return {
    ...(filter.include === undefined ? {} : { include: canonicalSelectors(filter.include) }),
    ...(exclude === undefined ? {} : { exclude }),
  };
}

export interface PreAggregatedDayBucket {
  readonly day: UsageDay;
  readonly provider: UsageRecord["provider"];
  readonly model: string;
  readonly totals: UsageTokenTotals;
  readonly costUsd: number;
  readonly cacheSavingsUsd: number;
  readonly categoryCostUsd: UsageCategoryCost | null;
  readonly fastCostUsd: number;
  readonly ultrafastCostUsd: number;
  readonly speedPremiumUsd: number;
  readonly records: number;
  readonly unpricedRecords: number;
  readonly unpricedTokens: number;
  readonly providerReportedRecords: number;
  readonly sessionIds: readonly string[];
}

export interface PreAggregatedFileRollup {
  readonly buckets: readonly PreAggregatedDayBucket[];
  /** Distinct days of all raw records in the file, before modelFilter, for exact scannedFiles counts. */
  readonly rawDays: readonly string[];
}

export type PreAggregateOptions = Pick<
  AggregateOptions,
  "timeZone" | "rates" | "priceOverrides" | "modelAliases" | "rateModel" | "modelFilter"
>;

/**
 * Pre-aggregates an isolated file's records into per-(day, provider, model) buckets independent of
 * the date window, so repeated scans across windows or unchanged historical files skip per-record pricing.
 */
export function preAggregateFileRecords(
  records: readonly UsageRecord[],
  options: PreAggregateOptions,
  toDay: (timestampMs: number) => string | null = makeDayFormatter(options.timeZone),
): PreAggregatedFileRollup {
  const buckets = new Map<
    string,
    {
      readonly day: UsageDay;
      readonly provider: UsageRecord["provider"];
      readonly model: string;
      readonly bucket: MutableBucket;
    }
  >();
  const rawDays = new Set<string>();
  for (const input of records) {
    const day = toDay(input.timestampMs);
    if (day === null) continue;
    rawDays.add(day);
    if (!keepsUsageRecord(options.modelFilter, input)) continue;
    const aliasedModel = options.modelAliases?.get(input.model);
    let record = input;
    if (aliasedModel !== undefined) {
      const { rateModel: _rateModel, ...rest } = input;
      const rateModel =
        lookupRate(options.rates, aliasedModel) === null
          ? options.rateModel?.(input.provider, aliasedModel)
          : undefined;
      record =
        rateModel === undefined
          ? { ...rest, model: aliasedModel }
          : { ...rest, model: aliasedModel, rateModel };
    }
    const key = `${day}\u0000${record.provider}\u0000${record.model}`;
    let entry = buckets.get(key);
    if (entry === undefined) {
      entry = {
        day: day as UsageDay,
        provider: record.provider,
        model: record.model,
        bucket: {
          totals: { ...EMPTY_TOTALS },
          costUsd: 0,
          cacheSavingsUsd: 0,
          categoryCostUsd: null,
          fastCostUsd: 0,
          ultrafastCostUsd: 0,
          speedPremiumUsd: 0,
          records: 0,
          unpricedRecords: 0,
          unpricedTokens: 0,
          providerReportedRecords: 0,
          sessions: new Set<string>(),
          // A file's rollup carries no per-record splits; the fork's splits read records one by one.
          devices: null,
          processes: null,
          work: null,
          workMembers: null,
        },
      };
      buckets.set(key, entry);
    }
    accumulateRecord(entry.bucket, record, options.rates, options.priceOverrides);
    if (record.sessionId.length > 0) entry.bucket.sessions.add(record.sessionId);
  }
  const result: PreAggregatedDayBucket[] = [];
  for (const { day, provider, model, bucket } of buckets.values()) {
    result.push({
      day,
      provider,
      model,
      totals: { ...bucket.totals },
      costUsd: bucket.costUsd,
      cacheSavingsUsd: bucket.cacheSavingsUsd,
      categoryCostUsd: bucket.categoryCostUsd,
      fastCostUsd: bucket.fastCostUsd,
      ultrafastCostUsd: bucket.ultrafastCostUsd,
      speedPremiumUsd: bucket.speedPremiumUsd,
      records: bucket.records,
      unpricedRecords: bucket.unpricedRecords,
      unpricedTokens: bucket.unpricedTokens,
      providerReportedRecords: bucket.providerReportedRecords,
      sessionIds: [...bucket.sessions],
    });
  }
  return { buckets: result, rawDays: [...rawDays] };
}

export function makeUsageDayFormatter(timeZone: string): (timestampMs: number) => string | null {
  return makeDayFormatter(timeZone);
}

function accumulateRecord(
  bucket: MutableBucket,
  record: UsageRecord,
  rates: RateTable,
  priceOverrides?: RateTable,
): PricedUsage {
  const priced = priceUsageWithCacheSavings(rates, record, priceOverrides);

  const totals = bucket.totals;
  totals.uncachedInputTokens += record.totals.uncachedInputTokens;
  totals.cachedInputTokens += record.totals.cachedInputTokens;
  totals.cacheCreationTokens += record.totals.cacheCreationTokens;
  totals.outputTokens += record.totals.outputTokens;
  totals.reasoningTokens += record.totals.reasoningTokens;
  bucket.costUsd += priced.costUsd;
  if (priced.categoryCostUsd !== null) {
    const sum = bucket.categoryCostUsd;
    const add = priced.categoryCostUsd;
    bucket.categoryCostUsd =
      sum === null
        ? add
        : {
            input: sum.input + add.input,
            cacheRead: sum.cacheRead + add.cacheRead,
            cacheWrite: sum.cacheWrite + add.cacheWrite,
            output: sum.output + add.output,
          };
  }
  if (record.speed === "fast") bucket.fastCostUsd += priced.costUsd;
  if (record.speed === "ultrafast") bucket.ultrafastCostUsd += priced.costUsd;
  bucket.speedPremiumUsd += priced.speedPremiumUsd;
  bucket.cacheSavingsUsd += priced.cacheSavingsUsd;
  bucket.records += 1;
  if (priced.costSource === "unpriced") {
    bucket.unpricedRecords += 1;
    bucket.unpricedTokens +=
      record.totals.uncachedInputTokens +
      record.totals.cachedInputTokens +
      record.totals.cacheCreationTokens +
      record.totals.outputTokens;
  }
  if (priced.costSource === "providerReported") bucket.providerReportedRecords += 1;
  return priced;
}

export interface AggregateResult {
  readonly buckets: readonly UsageBucket[];
  /** Usage by why it counts where it does, with `attributeOrigin`; kept on the server. */
  readonly originReasons?: readonly UsageOriginReasonUsage[];
  readonly duplicatesDropped: number;
  readonly outOfWindow: number;
}

/**
 * Partial copies share a billed message's key: keep each token channel's maximum and the larger
 * reported cost, and the first copy's time, model, session and speed so it stays in its bucket.
 */
export function mergeUsageCopies(held: UsageRecord, copy: UsageRecord): UsageRecord {
  const a = held.totals;
  const b = copy.totals;
  const reportedCostUsd =
    held.reportedCostUsd === null || copy.reportedCostUsd === null
      ? (held.reportedCostUsd ?? copy.reportedCostUsd)
      : Math.max(held.reportedCostUsd, copy.reportedCostUsd);
  const heldModelCalls = held.modelCalls ?? 0;
  const copyModelCalls = copy.modelCalls ?? 0;
  const modelCalls = Math.max(heldModelCalls, copyModelCalls);
  if (
    b.uncachedInputTokens <= a.uncachedInputTokens &&
    b.cachedInputTokens <= a.cachedInputTokens &&
    b.cacheCreationTokens <= a.cacheCreationTokens &&
    b.outputTokens <= a.outputTokens &&
    b.reasoningTokens <= a.reasoningTokens &&
    (copy.cacheCreation1hTokens ?? 0) <= (held.cacheCreation1hTokens ?? 0) &&
    copyModelCalls <= heldModelCalls &&
    reportedCostUsd === held.reportedCostUsd
  ) {
    return held;
  }
  const cacheCreation1hTokens = Math.max(
    held.cacheCreation1hTokens ?? 0,
    copy.cacheCreation1hTokens ?? 0,
  );
  return {
    ...held,
    ...(cacheCreation1hTokens > 0 ? { cacheCreation1hTokens } : {}),
    ...(modelCalls > 1 ? { modelCalls } : {}),
    totals: {
      uncachedInputTokens: Math.max(a.uncachedInputTokens, b.uncachedInputTokens),
      cachedInputTokens: Math.max(a.cachedInputTokens, b.cachedInputTokens),
      cacheCreationTokens: Math.max(a.cacheCreationTokens, b.cacheCreationTokens),
      outputTokens: Math.max(a.outputTokens, b.outputTokens),
      reasoningTokens: Math.max(a.reasoningTokens, b.reasoningTokens),
    },
    reportedCostUsd,
  };
}

/**
 * Grok reports each turn once, complete, so real copies are equal. A larger one is a deleted
 * transcript's pre-v17 maximum over turns that shared a prompt id, whichever source it came from.
 */
function smallestGrokCopy(held: UsageRecord, copy: UsageRecord): UsageRecord {
  const a = held.totals;
  const b = copy.totals;
  const reportedCostUsd =
    held.reportedCostUsd === null || copy.reportedCostUsd === null
      ? (held.reportedCostUsd ?? copy.reportedCostUsd)
      : Math.min(held.reportedCostUsd, copy.reportedCostUsd);
  const modelCalls =
    held.modelCalls !== undefined && copy.modelCalls !== undefined
      ? Math.min(held.modelCalls, copy.modelCalls)
      : (held.modelCalls ?? copy.modelCalls);
  return {
    ...held,
    ...(modelCalls !== undefined && modelCalls > 1 ? { modelCalls } : {}),
    totals: {
      uncachedInputTokens: Math.min(a.uncachedInputTokens, b.uncachedInputTokens),
      cachedInputTokens: Math.min(a.cachedInputTokens, b.cachedInputTokens),
      cacheCreationTokens: Math.min(a.cacheCreationTokens, b.cacheCreationTokens),
      outputTokens: Math.min(a.outputTokens, b.outputTokens),
      reasoningTokens: Math.min(a.reasoningTokens, b.reasoningTokens),
    },
    reportedCostUsd,
  };
}

interface Contribution {
  record: UsageRecord;
  /** Null when the first copy fell outside the window. */
  readonly bucket: MutableBucket | null;
  readonly sourcePath: string | undefined;
  readonly filePath: string | undefined;
}

/** Deduplicates across the whole scan; Claude copies records into resumed/forked transcripts. */
export class UsageAggregator {
  readonly #buckets = new Map<string, MutableBucket>();
  readonly #seen = new Map<string, Contribution>();
  readonly #toDay: (timestampMs: number) => string | null;
  readonly #hourlyWindow: { readonly sinceTimeMs: number; readonly untilTimeMs: number } | null;
  readonly #options: AggregateOptions;
  #lastBucket: {
    readonly day: string;
    readonly hourIndex: number;
    readonly provider: string;
    readonly model: string;
    readonly source: string;
    readonly bucket: MutableBucket;
  } | null = null;
  #duplicatesDropped = 0;
  #outOfWindow = 0;
  readonly #originReasons = new Map<string, MutableOriginReasonUsage>();

  constructor(options: AggregateOptions) {
    this.#options = options;
    this.#toDay = makeDayFormatter(options.timeZone);
    if (options.resolution === "hour") {
      if (options.sinceTimeMs === undefined || options.untilTimeMs === undefined) {
        throw new Error("Hourly usage aggregation requires exact time bounds");
      }
      this.#hourlyWindow = {
        sinceTimeMs: options.sinceTimeMs,
        untilTimeMs: options.untilTimeMs,
      };
    } else {
      this.#hourlyWindow = null;
    }
  }

  add(
    input: UsageRecord,
    sourcePath?: string,
    filePath?: string,
    dedupeKey: string | null = input.dedupeKey,
  ): boolean {
    if (!keepsUsageRecord(this.#options.modelFilter, input)) return false;
    const record = this.#mapModel(input);
    if (dedupeKey !== null) {
      const held = this.#seen.get(dedupeKey);
      if (held !== undefined) {
        this.#duplicatesDropped += 1;
        if (held.bucket !== null) {
          held.record =
            record.provider === "grok"
              ? smallestGrokCopy(held.record, record)
              : mergeUsageCopies(held.record, record);
        }
        return false;
      }
    }

    const bucket = this.#placeInWindow(record, sourcePath ?? "");
    if (dedupeKey !== null) {
      this.#seen.set(dedupeKey, { record, bucket, sourcePath, filePath });
    }
    if (bucket === null) {
      this.#outOfWindow += 1;
      return false;
    }
    // Keyed usage is counted in finish(), once all its copies are merged.
    if (dedupeKey === null) this.#accumulate(bucket, record, sourcePath, filePath);
    if (record.sessionId.length > 0) bucket.sessions.add(record.sessionId);
    return true;
  }

  addPreAggregated(entry: PreAggregatedDayBucket, sourcePath?: string): boolean {
    if (
      this.#hourlyWindow !== null ||
      entry.day < this.#options.sinceDay ||
      entry.day > this.#options.untilDay
    ) {
      return false;
    }
    const bucket = this.#bucketFor(entry.day, -1, entry.provider, entry.model, sourcePath ?? "");
    const totals = bucket.totals;
    totals.uncachedInputTokens += entry.totals.uncachedInputTokens;
    totals.cachedInputTokens += entry.totals.cachedInputTokens;
    totals.cacheCreationTokens += entry.totals.cacheCreationTokens;
    totals.outputTokens += entry.totals.outputTokens;
    totals.reasoningTokens += entry.totals.reasoningTokens;
    bucket.costUsd += entry.costUsd;
    if (entry.categoryCostUsd !== null) {
      const sum = bucket.categoryCostUsd;
      const add = entry.categoryCostUsd;
      bucket.categoryCostUsd =
        sum === null
          ? add
          : {
              input: sum.input + add.input,
              cacheRead: sum.cacheRead + add.cacheRead,
              cacheWrite: sum.cacheWrite + add.cacheWrite,
              output: sum.output + add.output,
            };
    }
    bucket.fastCostUsd += entry.fastCostUsd;
    bucket.ultrafastCostUsd += entry.ultrafastCostUsd;
    bucket.speedPremiumUsd += entry.speedPremiumUsd;
    bucket.cacheSavingsUsd += entry.cacheSavingsUsd;
    bucket.records += entry.records;
    bucket.unpricedRecords += entry.unpricedRecords;
    bucket.unpricedTokens += entry.unpricedTokens;
    bucket.providerReportedRecords += entry.providerReportedRecords;
    for (const sessionId of entry.sessionIds) bucket.sessions.add(sessionId);
    return true;
  }

  #placeInWindow(record: UsageRecord, source: string): MutableBucket | null {
    const day = this.#windowDay(record.timestampMs);
    if (day === null) return null;

    const hourIndex =
      this.#hourlyWindow === null
        ? -1
        : Math.floor((record.timestampMs - this.#hourlyWindow.sinceTimeMs) / HOUR_MS);
    return this.#bucketFor(day, hourIndex, record.provider, record.model, source);
  }

  #accumulate(
    bucket: MutableBucket,
    record: UsageRecord,
    sourcePath: string | undefined,
    filePath: string | undefined,
  ): void {
    const priced = accumulateRecord(
      bucket,
      record,
      this.#options.rates,
      this.#options.priceOverrides,
    );
    const key = this.#options.attributeOrigin?.(record, sourcePath) ?? null;
    const place = this.#options.attributeWork?.(record, filePath) ?? null;
    const group = place?.group ?? null;
    this.#options.onRecord?.({
      record,
      priced,
      origin: key,
      group,
      member: place?.member ?? null,
    });
    const tokens =
      record.totals.uncachedInputTokens +
      record.totals.cachedInputTokens +
      record.totals.cacheCreationTokens +
      record.totals.outputTokens;
    if (bucket.devices !== null && key !== null) {
      addToCell(bucket.devices, deviceBand(key), tokens, priced.costUsd);
    }
    if (bucket.processes !== null && key !== null) {
      addToCell(bucket.processes, usageProcessOf(key), tokens, priced.costUsd);
    }
    if (bucket.work !== null) addToCell(bucket.work, group ?? "", tokens, priced.costUsd);
    if (place?.member != null) {
      bucket.workMembers ??= new Map();
      addToCell(bucket.workMembers, place.member, tokens, priced.costUsd);
    }
    if (key !== null) {
      this.#tallyReason(key, record, priced.costUsd);
    }
  }

  #tallyReason(key: UsageOriginKey, record: UsageRecord, costUsd: number): void {
    const link = `${key.claim ?? ""}\u0000${key.folder === true ? "f" : ""}${key.registered === true ? "r" : ""}${key.cause === true ? "c" : ""}`;
    const reasonKey = `${key.origin}\u0000${key.reason}\u0000${link}\u0000${record.provider}`;
    let row = this.#originReasons.get(reasonKey);
    if (row === undefined) {
      row = {
        origin: key.origin,
        reason: key.reason,
        ...(key.claim === undefined ? {} : { claim: key.claim }),
        ...(key.folder === true ? { folder: true as const } : {}),
        ...(key.registered === true ? { registered: true as const } : {}),
        ...(key.cause === true ? { cause: true as const } : {}),
        byDefault: usageOriginCountsByDefault(key.reason),
        provider: record.provider,
        tokens: 0,
        costUsd: 0,
        records: 0,
      };
      this.#originReasons.set(reasonKey, row);
    }
    // reasoningTokens is a subset of outputTokens.
    row.tokens +=
      record.totals.uncachedInputTokens +
      record.totals.cachedInputTokens +
      record.totals.cacheCreationTokens +
      record.totals.outputTokens;
    row.costUsd += costUsd;
    row.records += 1;
  }

  #windowDay(timestampMs: number): string | null {
    const window = this.#hourlyWindow;
    if (window !== null) {
      return timestampMs < window.sinceTimeMs || timestampMs >= window.untilTimeMs
        ? null
        : this.#toDay(timestampMs);
    }
    const day = this.#toDay(timestampMs);
    return day === null || day < this.#options.sinceDay || day > this.#options.untilDay
      ? null
      : day;
  }

  // Aliases use the target's rate. Only an unpriced target goes through the provider's own rate naming.
  #mapModel(record: UsageRecord): UsageRecord {
    const model = this.#options.modelAliases?.get(record.model);
    if (model === undefined) return record;
    const { rateModel: _rateModel, ...rest } = record;
    const rateModel =
      lookupRate(this.#options.rates, model) === null
        ? this.#options.rateModel?.(record.provider, model)
        : undefined;
    return rateModel === undefined ? { ...rest, model } : { ...rest, model, rateModel };
  }

  // Time-ordered records usually reuse the previous bucket; avoid rebuilding its key.
  #bucketFor(
    day: string,
    hourIndex: number,
    provider: string,
    model: string,
    source: string,
  ): MutableBucket {
    const last = this.#lastBucket;
    if (
      last !== null &&
      last.day === day &&
      last.hourIndex === hourIndex &&
      last.provider === provider &&
      last.model === model &&
      last.source === source
    ) {
      return last.bucket;
    }
    const window = this.#hourlyWindow;
    const hourStart =
      window === null ? "" : new Date(window.sinceTimeMs + hourIndex * HOUR_MS).toISOString();
    const key = `${day}\u0000${hourStart}\u0000${provider}\u0000${model}\u0000${source}`;
    let bucket = this.#buckets.get(key);
    if (bucket === undefined) {
      bucket = {
        totals: { ...EMPTY_TOTALS },
        costUsd: 0,
        cacheSavingsUsd: 0,
        categoryCostUsd: null,
        fastCostUsd: 0,
        ultrafastCostUsd: 0,
        speedPremiumUsd: 0,
        records: 0,
        unpricedRecords: 0,
        unpricedTokens: 0,
        providerReportedRecords: 0,
        sessions: new Set<string>(),
        devices: this.#options.attributeOrigin === undefined ? null : new Map(),
        processes: this.#options.attributeOrigin === undefined ? null : new Map(),
        work: this.#options.attributeWork === undefined ? null : new Map(),
        workMembers: null,
      };
      this.#buckets.set(key, bucket);
    }
    this.#lastBucket = { day, hourIndex, provider, model, source, bucket };
    return bucket;
  }

  finish(): AggregateResult {
    for (const { record, bucket, sourcePath, filePath } of this.#seen.values()) {
      if (bucket !== null) this.#accumulate(bucket, record, sourcePath, filePath);
    }
    this.#seen.clear();
    const buckets: UsageBucket[] = [];
    for (const [key, bucket] of this.#buckets) {
      const [day = "", hourStart = "", provider = ""] = key.split("\u0000", 3);
      const modelStart = day.length + hourStart.length + provider.length + 3;
      const sourceSeparator = key.lastIndexOf("\u0000");
      const model = key.slice(modelStart, sourceSeparator);
      const sourcePath = key.slice(sourceSeparator + 1);
      const category = bucket.categoryCostUsd;
      const fastCostUsd = roundUsd(bucket.fastCostUsd);
      const ultrafastCostUsd = roundUsd(bucket.ultrafastCostUsd);
      const speedPremiumUsd = roundUsd(bucket.speedPremiumUsd);
      buckets.push({
        day: day as UsageDay,
        ...(hourStart === "" ? {} : { hourStart }),
        provider: provider as UsageBucket["provider"],
        model,
        ...(sourcePath === "" ? {} : { sourcePath }),
        totals: { ...bucket.totals },
        costUsd: bucket.costUsd,
        cacheSavingsUsd: bucket.cacheSavingsUsd,
        ...(category === null
          ? {}
          : {
              categoryCostUsd: {
                input: roundUsd(category.input),
                cacheRead: roundUsd(category.cacheRead),
                cacheWrite: roundUsd(category.cacheWrite),
                output: roundUsd(category.output),
              },
            }),
        ...(fastCostUsd === 0 ? {} : { fastCostUsd }),
        ...(ultrafastCostUsd === 0 ? {} : { ultrafastCostUsd }),
        ...(speedPremiumUsd === 0 ? {} : { speedPremiumUsd }),
        costSource: resolveCostSource(bucket),
        records: bucket.records,
        unpricedRecords: bucket.unpricedRecords,
        unpricedTokens: bucket.unpricedTokens,
        sessions: bucket.sessions.size,
        ...(bucket.devices === null ? {} : { devices: splitAmounts(bucket.devices) }),
        // Clients count a bucket with no process split as other, the usual case, so none is sent.
        ...(bucket.processes === null ||
        [...bucket.processes.keys()].every((process) => process === "other")
          ? {}
          : { processes: splitAmounts(bucket.processes) }),
        ...(bucket.work === null ? {} : { work: splitAmounts(bucket.work) }),
        // Members cover only part of a bucket, so even one member is sent with its amount.
        ...(bucket.workMembers === null
          ? {}
          : { workMembers: splitAmounts(bucket.workMembers, false) }),
      });
    }
    buckets.sort(
      (a, b) =>
        a.day.localeCompare(b.day) ||
        (a.hourStart ?? "").localeCompare(b.hourStart ?? "") ||
        a.provider.localeCompare(b.provider) ||
        a.model.localeCompare(b.model),
    );

    return {
      buckets,
      ...(this.#options.attributeOrigin === undefined
        ? {}
        : { originReasons: [...this.#originReasons.values()].map((row) => ({ ...row })) }),
      duplicatesDropped: this.#duplicatesDropped,
      outOfWindow: this.#outOfWindow,
    };
  }
}

function addToCell<K>(cells: Map<K, SplitCell>, key: K, tokens: number, costUsd: number): void {
  const cell = cells.get(key);
  if (cell === undefined) cells.set(key, { tokens, costUsd });
  else {
    cell.tokens += tokens;
    cell.costUsd += costUsd;
  }
}

function splitAmounts(cells: ReadonlyMap<string, SplitCell>, compact = true): UsageSplit {
  if (compact && cells.size === 1) return cells.keys().next().value!;
  const amounts: Record<string, UsageSplitAmount> = {};
  // A micro-dollar keeps a year of buckets' splits small on the wire.
  for (const [key, cell] of cells) amounts[key] = [cell.tokens, roundUsd(cell.costUsd)];
  return amounts;
}

function roundUsd(value: number): number {
  return Math.round(value * 1e6) / 1e6;
}

function resolveCostSource(bucket: MutableBucket): UsageBucket["costSource"] {
  if (bucket.unpricedRecords === bucket.records) return "unpriced";
  if (bucket.providerReportedRecords === bucket.records) return "providerReported";
  return "modelPriced";
}
