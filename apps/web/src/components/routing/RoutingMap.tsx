import {
  type RoutingBoard,
  type RoutingRow,
  formatRoutingDay,
  routedModelCentres,
  routingLines,
  routingThinking,
} from "@t3tools/client-runtime/model-routing";
import { T, useGT, useMessages } from "gt-react";
import { PlusIcon } from "lucide-react";
import { type CSSProperties, useState } from "react";

import { observeResize } from "../../lib/observeResize";
import { cn } from "../../lib/utils";
import { timestampLocale } from "../../timestampFormat";
import { Dialog, DialogPopup } from "../ui/dialog";
import { accentStyle, ModelEmblem } from "./RoutedModelLabel";
import { ModelDetails, NeedsYes, ROUTING_SERIF, RuleDetails } from "./RoutingDetails";

type Place = { readonly kind: "row" | "model"; readonly index: number };
type PlaceKey = { readonly kind: "row" | "model"; readonly key: string };

const placeOf = (board: RoutingBoard, at: PlaceKey | null): Place | null => {
  if (at === null) return null;
  const index =
    at.kind === "row"
      ? board.rows.findIndex((row) => row.rule.work === at.key)
      : board.models.findIndex((model) => model.id === at.key);
  return index === -1 ? null : { kind: at.kind, index };
};

interface RowGeometry {
  readonly linkWidth: number;
  readonly height: number;
  readonly centres: ReadonlyArray<number>;
}

const MODEL_GAP = 44;

const rowTraced = (traced: Place, row: RoutingRow, index: number) =>
  traced.kind === "row" ? traced.index === index : row.models.includes(traced.index);

// The design's sizes, in steps of the page's own width: a phone, a phone's width turned, a page
// with the Thinks and Since columns, and a full page.
const SIZES = cn(
  "[--edge:4.7cqw] [--glyph:clamp(20px,5.65cqw,28px)] [--glyph-gap:clamp(5px,1.6cqw,9px)] [--indent:clamp(16px,4.6cqw,19px)] [--link:clamp(42px,calc(26cqw-48px),92px)] [--model:22.7cqw] [--small:clamp(11.8px,3cqw,13px)] [--text:clamp(13px,3.4cqw,15.5px)] [--title:clamp(14.5px,3.85cqw,18px)]",
  "@min-[571px]:[--edge:4.1cqw] @min-[571px]:[--glyph-gap:10px] @min-[571px]:[--glyph:28px] @min-[571px]:[--indent:23px] @min-[571px]:[--link:clamp(70px,14cqw,108px)] @min-[571px]:[--model:clamp(143px,26cqw,175px)] @min-[571px]:[--small:13.5px] @min-[571px]:[--text:15.5px] @min-[571px]:[--title:18px]",
  "@min-[780px]:[--glyph:30px] @min-[780px]:[--link:clamp(80px,calc(34cqw-178px),140px)] @min-[780px]:[--model:184px] @min-[780px]:[--since:62px] @min-[780px]:[--thinks:95px]",
  "@min-[936px]:[--edge:clamp(28px,5.1cqw,70px)] @min-[936px]:[--glyph-gap:14px] @min-[936px]:[--glyph:35px] @min-[936px]:[--indent:28px] @min-[936px]:[--link:clamp(86px,calc(24cqw-86px),202px)] @min-[936px]:[--model:clamp(204px,21.6cqw,264px)] @min-[936px]:[--since:clamp(66px,7cqw,80px)] @min-[936px]:[--small:clamp(13px,1.29cqw,15px)] @min-[936px]:[--text:clamp(15px,1.49cqw,17px)] @min-[936px]:[--thinks:clamp(96px,11cqw,134px)] @min-[936px]:[--title:clamp(18px,1.86cqw,21px)]",
);

const COLUMNS =
  "w-[calc(100%-var(--link)-var(--model))] @min-[780px]:grid @min-[780px]:pe-1.5 @min-[780px]:grid-cols-[minmax(0,1fr)_var(--thinks)_var(--since)]";

/** Reports where each row sits whenever the map changes size, and once when `board` changes. */
function observeRows(
  map: HTMLElement,
  board: RoutingBoard,
  report: (geometry: RowGeometry) => void,
) {
  return observeResize(map, () => {
    const top = map.getBoundingClientRect().top;
    const rows = [...map.querySelectorAll("[data-routing-row]")].slice(0, board.rows.length);
    const last = rows.at(-1)?.getBoundingClientRect();
    report({
      linkWidth: map.querySelector("[data-routing-lines]")?.getBoundingClientRect().width ?? 0,
      height: last === undefined ? 0 : last.bottom - top,
      centres: rows.map((row) => {
        const { top: rowTop, height } = row.getBoundingClientRect();
        return rowTop - top + height / 2;
      }),
    });
  });
}

/** The routing table as a map: follow a line from the work to its model, or back from a model. */
export function RoutingMap({ board }: { board: RoutingBoard }) {
  const gt = useGT();
  const [geometry, setGeometry] = useState<RowGeometry | null>(null);
  const [tracedKey, setTraced] = useState<PlaceKey | null>(null);
  const [openedKey, setOpened] = useState<PlaceKey | null>(null);
  const traced = placeOf(board, tracedKey);
  const opened = placeOf(board, openedKey);
  // A place a new table dropped stays forgotten when a later table brings it back.
  if (tracedKey !== null && traced === null) setTraced(null);
  if (openedKey !== null && opened === null) setOpened(null);

  const measured = geometry?.centres.length === board.rows.length ? geometry : null;
  const modelCentres =
    measured === null ? [] : routedModelCentres(board, measured.centres, MODEL_GAP);
  const modelTraced = (index: number) =>
    traced?.kind === "model"
      ? traced.index === index
      : traced !== null && board.rows[traced.index]!.models.includes(index);
  const place = (next: PlaceKey) => ({
    "aria-haspopup": "dialog" as const,
    onPointerEnter: (event: React.PointerEvent) => {
      if (event.pointerType !== "touch") setTraced(next);
    },
    onPointerLeave: () => setTraced(null),
    onFocus: (event: React.FocusEvent) => {
      if (event.currentTarget.matches(":focus-visible")) setTraced(next);
    },
    onBlur: () => setTraced(null),
    onClick: () => {
      setTraced(null);
      setOpened(next);
    },
  });

  return (
    <div className="@container">
      <div className={cn("mx-auto max-w-[1230px] px-(--edge) pt-7 pb-8 @min-[571px]:pt-9", SIZES)}>
        <div className="flex items-baseline justify-between border-b pb-3.5">
          <div className={cn("items-baseline", COLUMNS)}>
            <h2
              id="routing-work"
              className={cn("text-2xl leading-tight @min-[936px]:text-3xl", ROUTING_SERIF)}
            >
              <T>Kind of work</T>
            </h2>
            <span className="hidden text-sm font-medium text-muted-foreground @min-[780px]:block">
              <T context="column heading, how hard the model thinks">Thinks</T>
            </span>
            <span className="hidden text-right text-sm font-medium text-muted-foreground @min-[780px]:block">
              <T context="column heading, the day a rule was made">Since</T>
            </span>
          </div>
          <h2
            id="routing-model"
            className={cn(
              "w-(--model) text-2xl leading-tight @min-[936px]:text-3xl",
              ROUTING_SERIF,
            )}
          >
            <T context="column heading, an AI model">Model</T>
          </h2>
        </div>
        <div
          ref={(map) => (map === null ? undefined : observeRows(map, board, setGeometry))}
          className="relative mt-2"
          style={
            {
              // The whole table fits the first view where the window allows it.
              "--pitch": `clamp(45px, calc((min(60rem, 100svh - 5rem) - 13.5rem) / ${board.rows.length}), 60px)`,
              minHeight: (modelCentres.at(-1) ?? 0) + MODEL_GAP / 2,
            } as CSSProperties
          }
        >
          <section aria-labelledby="routing-work">
            {board.rows.map((row, index) => (
              <WorkRow
                key={row.rule.work}
                row={row}
                modelNames={row.models.map((model) => board.models[model]!.name).join(" / ")}
                state={
                  traced === null ? "idle" : rowTraced(traced, row, index) ? "traced" : "faded"
                }
                accent={
                  traced?.kind === "model"
                    ? board.models[traced.index]!.name
                    : row.models.length === 1
                      ? board.models[row.models[0]!]!.name
                      : null
                }
                handlers={place({ kind: "row", key: row.rule.work })}
              />
            ))}
          </section>
          <svg
            aria-hidden
            data-routing-lines
            className="pointer-events-none absolute inset-y-0 right-(--model) h-full w-(--link) overflow-visible"
          >
            {measured === null ? null : (
              <Lines
                board={board}
                geometry={measured}
                modelCentres={modelCentres}
                traced={traced}
              />
            )}
          </svg>
          <section
            aria-labelledby="routing-model"
            className="pointer-events-none absolute inset-y-0 right-0 w-(--model)"
          >
            {modelCentres.map((centre, index) => {
              const model = board.models[index]!;
              const on = modelTraced(index);
              return (
                <button
                  key={model.id}
                  type="button"
                  aria-label={gt({
                    context: "button, opens the kinds of work a model does",
                  })`${{ model: [model.name, model.version].filter(Boolean).join(" ") }}, ${{ app: model.app }}`}
                  className="pointer-events-auto absolute left-0 flex min-h-11 w-full -translate-y-1/2 cursor-pointer items-center gap-(--glyph-gap) rounded-md text-left outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset"
                  style={{ ...accentStyle(model.name), top: centre }}
                  {...place({ kind: "model", key: model.id })}
                >
                  <ModelEmblem
                    name={model.name}
                    className={cn("size-(--glyph)", traced !== null && !on && "opacity-55")}
                  />
                  <span className="min-w-0 leading-tight">
                    <span className="line-clamp-2">
                      <span
                        className={cn(
                          "text-(length:--title) font-semibold tracking-tight",
                          on && "text-(--model-ink) underline underline-offset-4",
                        )}
                      >
                        {model.name}
                      </span>
                      {model.version === null ? null : (
                        <span className="ms-1.5 hidden text-(length:--small) whitespace-nowrap text-muted-foreground @min-[780px]:inline">
                          {model.version}
                        </span>
                      )}
                    </span>
                    <span className="hidden truncate text-(length:--small) leading-tight text-muted-foreground @min-[571px]:block">
                      {model.app}
                    </span>
                  </span>
                </button>
              );
            })}
          </section>
        </div>
      </div>
      <Dialog open={opened !== null} onOpenChange={(open) => (open ? undefined : setOpened(null))}>
        <DialogPopup>
          {opened === null ? null : opened.kind === "row" ? (
            <RuleDetails board={board} row={board.rows[opened.index]!} />
          ) : (
            <ModelDetails board={board} index={opened.index} />
          )}
        </DialogPopup>
      </Dialog>
    </div>
  );
}

function WorkRow(props: {
  row: RoutingRow;
  modelNames: string;
  state: "idle" | "traced" | "faded";
  accent: string | null;
  handlers: React.ComponentProps<"button">;
}) {
  const m = useMessages();
  const { rule } = props.row;
  const traced = props.state === "traced";
  return (
    <button
      type="button"
      data-routing-row
      className={cn(
        "relative block cursor-pointer rounded-sm text-left text-(length:--text) tracking-tight outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset",
        "not-first:before:pointer-events-none not-first:before:absolute not-first:before:inset-x-0 not-first:before:top-0 not-first:before:ms-(--indent) not-first:before:h-px not-first:before:bg-border/60",
        "min-h-(--pitch) items-center",
        COLUMNS,
      )}
      style={props.accent === null ? undefined : accentStyle(props.accent)}
      {...props.handlers}
    >
      <span className="grid min-h-(--pitch) grid-cols-[var(--indent)_minmax(0,1fr)] items-center py-2 pe-2">
        <PlusIcon
          aria-hidden
          className={cn(
            "size-3.5 text-muted-foreground/80 @min-[571px]:size-4",
            traced && "text-(--model-accent,var(--foreground))",
          )}
          strokeWidth={traced ? 2.5 : 1.5}
        />
        <span
          className={cn(
            "leading-tight font-medium",
            props.state === "faded" && "text-muted-foreground",
            traced && props.accent !== null && "text-(--model-ink)",
          )}
        >
          {rule.work}
          <span className="sr-only">. {props.modelNames}. </span>
          {rule.note === undefined ? null : (
            <span className="mt-0.75 block text-(length:--small) font-normal text-muted-foreground">
              {rule.note}
            </span>
          )}
          {rule.needsYes ? <NeedsYes className="mt-0.75 text-(length:--small)" /> : null}
        </span>
      </span>
      <span className="hidden text-(length:--small) text-muted-foreground @min-[780px]:block">
        {routingThinking(rule, m)}
      </span>
      <span className="hidden justify-self-end whitespace-nowrap text-(length:--small) text-muted-foreground tabular-nums @min-[780px]:block">
        {rule.since === undefined ? null : formatRoutingDay(rule.since, timestampLocale)}
      </span>
    </button>
  );
}

function Lines(props: {
  board: RoutingBoard;
  geometry: RowGeometry;
  modelCentres: ReadonlyArray<number>;
  traced: Place | null;
}) {
  const { board, geometry, traced } = props;
  const small = geometry.linkWidth < 70;
  const { routes, forks } = routingLines(board, {
    width: geometry.linkWidth,
    rowCentres: geometry.centres,
    modelCentres: props.modelCentres,
    orWidth: small ? 16 : 22,
  });
  return (
    <>
      {routes.map(({ row, model, path, end }) => {
        const on = traced !== null && traced.index === (traced.kind === "row" ? row : model);
        const opacity = traced === null ? 0.8 : on ? 1 : 0.23;
        return (
          <g
            key={`${row}:${model}`}
            className="text-(--model-accent)"
            style={accentStyle(board.models[model]!.name)}
          >
            <path
              d={path}
              fill="none"
              stroke="currentColor"
              strokeLinecap="round"
              strokeWidth={on ? 2.5 : small ? 1.5 : 1.65}
              opacity={opacity}
            />
            <circle
              cx={end.x}
              cy={end.y}
              r={small ? 2.3 : 2.8}
              fill="currentColor"
              opacity={traced === null || on ? 1 : 0.4}
            />
          </g>
        );
      })}
      {forks.map(({ row, stem, or }) => (
        <g key={row} className="text-muted-foreground">
          {stem === null ? null : (
            <path
              d={stem}
              fill="none"
              stroke="currentColor"
              strokeLinecap="round"
              strokeWidth={1.5}
              opacity={traced === null || rowTraced(traced, board.rows[row]!, row) ? 0.7 : 0.23}
            />
          )}
          <text
            x={or.x}
            y={or.y + (small ? 4 : 5)}
            textAnchor="middle"
            fill="currentColor"
            className={cn("italic", small ? "text-sm" : "text-lg", ROUTING_SERIF)}
          >
            <T context="between two models, either of which may do the work">or</T>
          </text>
        </g>
      ))}
    </>
  );
}
