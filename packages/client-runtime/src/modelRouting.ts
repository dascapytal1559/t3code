import type { EnvironmentId, RoutingEffort, RoutingRule, ServerSettings } from "@t3tools/contracts";
import { formatModelSlugName } from "@t3tools/shared/model";
import * as DateTime from "effect/DateTime";
import { mFallback, msg, type Msg } from "gt-i18n";
import type { M } from "gt-i18n";

/**
 * Fork: what the Model routing page draws, on web and on the phone. Work runs down the left, each
 * model appears once on the right, and a line joins them.
 */

export interface RoutedModel {
  readonly id: string;
  /** What people call it: `Opus`. */
  readonly name: string;
  /** Its version, in brackets when that repeats the maker's name: `5.5`, `(Gemini 4)`. */
  readonly version: string | null;
  readonly app: string;
}

/** Splits a model id into the name people use and the version behind it. */
function routedModelName(slug: string): Pick<RoutedModel, "name" | "version"> {
  const formatted = formatModelSlugName(slug.slice(slug.lastIndexOf("/") + 1));
  const words = formatted.split(/[\s-]+/);
  const at = words.findIndex((word) => /^[\d.]+$/.test(word));
  if (at < 1) return { name: formatted, version: null };
  const maker = words.slice(0, at);
  const name = words.slice(at + 1).join(" ");
  if (name === "") {
    return {
      name: maker.filter((word) => word !== "Claude").join(" ") || formatted,
      version: words[at]!,
    };
  }
  return { name, version: `(${maker.join(" ")}${maker[0] === "GPT" ? "-" : " "}${words[at]!})` };
}

export interface RoutingRow {
  readonly rule: RoutingRule;
  /** The rule's models, as places in `RoutingBoard.models`. */
  readonly models: ReadonlyArray<number>;
}

export interface RoutingBoard {
  readonly rows: ReadonlyArray<RoutingRow>;
  readonly models: ReadonlyArray<RoutedModel & { readonly rows: ReadonlyArray<number> }>;
}

const average = (values: ReadonlyArray<number>) =>
  values.reduce((sum, value) => sum + value, 0) / values.length;

/**
 * Orders rows and models so that lines do not cross while no model shares work with more than two
 * others: models that share a rule sit next to each other, and the rule sits between their own.
 */
export function routingBoard(rules: ReadonlyArray<RoutingRule>): RoutingBoard {
  const found = new Map<string, RoutedModel & { readonly partners: Set<string> }>();
  const targets = rules.map((rule) => {
    const ids = [...new Set(rule.models.map(({ app, model }) => `${app}\n${model}`))];
    for (const { app, model } of rule.models) {
      const id = `${app}\n${model}`;
      if (!found.has(id))
        found.set(id, { id, app, ...routedModelName(model), partners: new Set() });
    }
    for (const id of ids) {
      for (const other of ids) if (other !== id) found.get(id)!.partners.add(other);
    }
    return { rule, ids };
  });

  const place = new Map<string, number>();
  const visit = (id: string) => {
    if (place.has(id)) return;
    place.set(id, place.size);
    for (const partner of found.get(id)!.partners) visit(partner);
  };
  for (const first of found.keys()) {
    if (place.has(first)) continue;
    const group = new Set([first]);
    for (const id of group) for (const partner of found.get(id)!.partners) group.add(partner);
    // A chain of shared models starts at one of its ends.
    visit(
      [...group].reduce((end, id) =>
        found.get(id)!.partners.size < found.get(end)!.partners.size ? id : end,
      ),
    );
  }

  const rows = targets
    .map(({ rule, ids }) => ({
      rule,
      models: ids.map((id) => place.get(id)!).sort((a, b) => a - b),
    }))
    .sort((a, b) => average(a.models) - average(b.models));
  const models = [...found.values()]
    .sort((a, b) => place.get(a.id)! - place.get(b.id)!)
    .map(({ partners: _, ...model }, index) => ({
      ...model,
      rows: rows.flatMap((row, at) => (row.models.includes(index) ? [at] : [])),
    }));
  return { rows, models };
}

/**
 * Where each model sits: level with the middle of its own rows, and at least `gap` from the next.
 * Models pushed apart move evenly, so a crowded group stays centred on its rows.
 */
export function routedModelCentres(
  board: RoutingBoard,
  rowCentres: ReadonlyArray<number>,
  gap: number,
): ReadonlyArray<number> {
  const blocks: Array<{ sum: number; count: number }> = [];
  for (const [index, { rows }] of board.models.entries()) {
    const middle =
      (rowCentres[rows[Math.floor((rows.length - 1) / 2)]!]! +
        rowCentres[rows[Math.floor(rows.length / 2)]!]!) /
      2;
    let block = { sum: middle - index * gap, count: 1 };
    while (
      blocks.length > 0 &&
      blocks.at(-1)!.sum / blocks.at(-1)!.count > block.sum / block.count
    ) {
      const above = blocks.pop()!;
      block = { sum: above.sum + block.sum, count: above.count + block.count };
    }
    blocks.push(block);
  }
  return blocks
    .flatMap(({ sum, count }) =>
      Array.from({ length: count }, () => Math.max(gap / 2, sum / count)),
    )
    .map((offset, index) => offset + index * gap);
}

export interface RoutingLines {
  readonly routes: ReadonlyArray<{
    readonly row: number;
    readonly model: number;
    readonly path: string;
    readonly end: { readonly x: number; readonly y: number };
  }>;
  /** Rows with more than one model: a stem, then "or" where the lines part. */
  readonly forks: ReadonlyArray<{
    readonly row: number;
    readonly stem: string | null;
    readonly or: { readonly x: number; readonly y: number };
  }>;
}

/** The lines across a strip `width` wide between the work and the models. */
export function routingLines(
  board: RoutingBoard,
  input: {
    readonly width: number;
    readonly rowCentres: ReadonlyArray<number>;
    readonly modelCentres: ReadonlyArray<number>;
    /** Room the word "or" takes. */
    readonly orWidth: number;
  },
): RoutingLines {
  const { width, orWidth } = input;
  const start = Math.min(width * 0.12, 21);
  const end = width - Math.min(width * 0.12, 16);
  const stem = Math.max(0, (end - start - 76) * 0.39);
  return {
    routes: board.rows.flatMap(({ models }, row) =>
      models.map((model) => {
        const from = {
          x: models.length > 1 ? start + orWidth + stem : start,
          y: input.rowCentres[row]!,
        };
        const to = { x: end, y: input.modelCentres[model]! };
        const reach = end - from.x;
        return {
          row,
          model,
          path: `M${from.x} ${from.y}C${from.x + reach * 0.52} ${from.y} ${from.x + reach * 0.48} ${to.y} ${to.x} ${to.y}`,
          end: to,
        };
      }),
    ),
    forks: board.rows.flatMap(({ models }, row) =>
      models.length > 1
        ? [
            {
              row,
              stem: stem > 9 ? `M${start} ${input.rowCentres[row]!}h${stem - 8}` : null,
              or: { x: start + stem + orWidth * 0.27, y: input.rowCentres[row]! },
            },
          ]
        : [],
    ),
  };
}

const EFFORT_LABELS: Readonly<Record<RoutingEffort, string | Msg>> = {
  low: msg({ context: "how hard a model thinks" })`Light`,
  medium: msg({ context: "how hard a model thinks" })`Normal`,
  high: msg({ context: "how hard a model thinks" })`Hard`,
  xhigh: msg({ context: "how hard a model thinks" })`Extra hard`,
  max: msg({ context: "how hard a model thinks" })`Maximum`,
  ultra: msg({ context: "how hard a model thinks" })`Ultra`,
};

const OWN_EFFORT = msg({
  context: "how hard a model thinks: as the model does by default",
})`Default`;

/** How hard a rule's models think, once when they all think alike. */
export function routingThinking(rule: RoutingRule, resolve: M = mFallback): string {
  return [
    ...new Set(
      rule.models.map(({ effort }) =>
        resolve(effort === undefined ? OWN_EFFORT : EFFORT_LABELS[effort]),
      ),
    ),
  ].join(" / ");
}

/** A rule's day, with its year once that is not this year. */
export function formatRoutingDay(since: string, locale: string | undefined): string {
  const thisYear = DateTime.getPart(
    DateTime.makeZonedUnsafe(DateTime.nowUnsafe(), { timeZone: DateTime.zoneMakeLocal() }),
    "year",
  );
  return new Intl.DateTimeFormat(locale, {
    day: "numeric",
    month: "short",
    ...(since.startsWith(`${thisYear}-`) ? {} : { year: "numeric" }),
    timeZone: "UTC",
  }).format(DateTime.toEpochMillis(DateTime.makeUnsafe(since)));
}

/** FirstMate sets the table on one environment: the preferred one's, else the first that has one. */
export function findRoutingRules(
  settingsByEnvironment: ReadonlyMap<
    EnvironmentId,
    { readonly settings: Pick<ServerSettings, "routingRules"> }
  >,
  preferred: EnvironmentId | null,
): ReadonlyArray<RoutingRule> {
  const own = preferred === null ? undefined : settingsByEnvironment.get(preferred);
  return (
    [...(own ? [own] : []), ...settingsByEnvironment.values()].find(
      ({ settings }) => settings.routingRules.length > 0,
    )?.settings.routingRules ?? []
  );
}

interface EmblemShape {
  readonly path: string;
  /** Drawn this many times, turned evenly around the middle. */
  readonly spin?: number;
  /** Turned once, in degrees. */
  readonly turn?: number;
  /** Drawn as an outline this wide, not filled. */
  readonly stroke?: number;
}

export interface RoutedModelMark {
  readonly light: string;
  readonly dark: string;
  /** Shapes in a 40 by 40 box. */
  readonly emblem: ReadonlyArray<EmblemShape>;
}

const MARKS: Readonly<Record<string, RoutedModelMark>> = {
  Opus: {
    light: "#ce522f",
    dark: "#ff9267",
    emblem: [
      {
        path: "M18.85 1h2.3a1 1 0 0 1 1 1v12.6a1 1 0 0 1-1 1h-2.3a1 1 0 0 1-1-1V2a1 1 0 0 1 1-1z",
        spin: 12,
      },
    ],
  },
  Neon: {
    light: "#10836b",
    dark: "#50d3aa",
    emblem: [{ path: "M2 28 14 5h7L9 28zm7 7L25 5h7L16 35zm11.5 0L33 12h6L27.5 35z" }],
  },
  Sonnet: {
    light: "#8955b7",
    dark: "#c199f0",
    emblem: [
      {
        path: "m20 1 18 10-18 10L2 11zM2 16l18 10 18-10v5L20 31 2 21zm0 10 18 10 18-10v4L20 40 2 30z",
      },
    ],
  },
  Fable: {
    light: "#c24465",
    dark: "#f37e9a",
    emblem: [{ path: "M20 20C-3 24-2 2 10 2c7 0 10 8 10 18Z", spin: 4 }],
  },
  Astra: {
    light: "#4567ce",
    dark: "#8da8ff",
    emblem: [
      {
        path: "M20 0C22.4 14.6 25.4 17.6 40 20 25.4 22.4 22.4 25.4 20 40 17.6 25.4 14.6 22.4 0 20 14.6 17.6 17.6 14.6 20 0Z",
      },
    ],
  },
  Sol: {
    light: "#b87500",
    dark: "#f1ba50",
    emblem: [
      { path: "M10.7 20a9.3 9.3 0 1 0 18.6 0 9.3 9.3 0 1 0-18.6 0z" },
      { path: "M18.55 2.15a1.45 1.45 0 0 1 2.9 0v3.8a1.45 1.45 0 0 1-2.9 0z", spin: 12 },
    ],
  },
  Grok: {
    light: "#424657",
    dark: "#d2d5e2",
    emblem: [
      {
        path: "M16.5 2A18.3 18.3 0 0 0 11 36V8Zm7 36A18.3 18.3 0 0 0 29 4v28Z M23.5-2 16.5 5v37l7-7Z",
        turn: 42,
      },
    ],
  },
  Terra: {
    light: "#157e99",
    dark: "#64c4df",
    emblem: [
      {
        path: "M3.2 20a16.8 16.8 0 1 0 33.6 0 16.8 16.8 0 1 0-33.6 0zM12.3 20a7.7 16.8 0 1 0 15.4 0 7.7 16.8 0 1 0-15.4 0zM3.5 20h33M6.5 10.3q13.5 4 27 0M6.5 29.7q13.5-4 27 0",
        stroke: 2.7,
        turn: 24,
      },
    ],
  },
};

const OTHER_MARK: RoutedModelMark = {
  light: "#5f6470",
  dark: "#b9bdc9",
  emblem: [{ path: "M6 20a14 14 0 1 0 28 0 14 14 0 1 0-28 0z", stroke: 6 }],
};

/** A model family's colour and emblem; one the page has not met gets a plain ring. */
export const routedModelMark = (name: string): RoutedModelMark => MARKS[name] ?? OTHER_MARK;

/** Each turn, in degrees, at which a shape is drawn. */
export const emblemTurns = ({ spin = 1, turn = 0 }: EmblemShape): ReadonlyArray<number> =>
  Array.from({ length: spin }, (_, index) => turn + (360 * index) / spin);
