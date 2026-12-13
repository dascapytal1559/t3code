import {
  emblemTurns,
  type RoutedModel,
  routedModelMark,
} from "@t3tools/client-runtime/model-routing";
import type { CSSProperties } from "react";

/** A model family's colour for either theme: `--model-accent`, and `--model-ink` for text. */
export function accentStyle(name: string): CSSProperties {
  const { light, dark } = routedModelMark(name);
  return {
    "--model-accent": `light-dark(${light}, ${dark})`,
    "--model-ink": `light-dark(color-mix(in srgb, ${light} 58%, var(--foreground)), ${dark})`,
  } as CSSProperties;
}

export function ModelEmblem({ name, className }: { name: string; className: string }) {
  return (
    <svg
      aria-hidden
      viewBox="0 0 40 40"
      className={`shrink-0 overflow-visible text-(--model-accent) ${className}`}
    >
      {routedModelMark(name).emblem.map((shape) =>
        emblemTurns(shape).map((turn) => (
          <path
            key={`${shape.path}:${turn}`}
            d={shape.path}
            fill={shape.stroke === undefined ? "currentColor" : "none"}
            stroke={shape.stroke === undefined ? undefined : "currentColor"}
            strokeWidth={shape.stroke}
            transform={turn === 0 ? undefined : `rotate(${turn} 20 20)`}
          />
        )),
      )}
    </svg>
  );
}

/** A model as the details show it: emblem, name, version and app. */
export function RoutedModelLabel({ model }: { model: RoutedModel }) {
  return (
    <span className="flex items-center gap-3 text-left" style={accentStyle(model.name)}>
      <ModelEmblem name={model.name} className="size-8.5" />
      <span className="leading-tight">
        <span className="text-lg font-semibold tracking-tight">{model.name}</span>
        {model.version === null ? null : (
          <span className="ms-1.5 text-sm whitespace-nowrap text-muted-foreground">
            {model.version}
          </span>
        )}
        <span className="mt-0.5 block text-sm text-muted-foreground">{model.app}</span>
      </span>
    </span>
  );
}
