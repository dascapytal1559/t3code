import { afterEach, beforeEach, describe, expect, it } from "@effect/vitest";
import { vi } from "vite-plus/test";

import { ProviderInstanceId, type ProviderOptionSelection } from "@t3tools/contracts";
import { getProviderOptionDescriptors } from "@t3tools/shared/model";

import type { ModelOption } from "../../lib/modelOptions";
import { appAtomRegistry } from "../../state/atom-registry";
import { modelOptionMemoryAtom } from "../../state/use-composer-drafts";
import {
  rememberModelOptions,
  withRememberedModelOptions,
} from "../../state/use-model-option-memory";
import {
  backendSectionKey,
  canCommitPendingModel,
  catalogSectionIsOpen,
  initialCatalogSection,
  modelMatchesCatalogQuery,
  openCatalogSectionAfterPress,
  pendingModelAfterPress,
} from "./thread-settings-sheet-state";

function modelOption(
  model: string,
  options: ReadonlyArray<ProviderOptionSelection> = [],
): ModelOption {
  return {
    key: `codex:${model}`,
    slug: model,
    label: model,
    subtitle: "",
    providerKey: "codex",
    providerLabel: "Codex",
    providerDriver: "codex",
    isDefault: false,
    isLegacy: false,
    capabilities: {
      optionDescriptors: [
        {
          id: "effort",
          label: "Reasoning",
          type: "select",
          options: [
            { id: "medium", label: "Medium", isDefault: true },
            { id: "high", label: "High" },
          ],
          currentValue: "medium",
        },
        {
          id: "serviceTier",
          label: "Service Tier",
          type: "select",
          options: [
            { id: "default", label: "Standard", isDefault: true },
            { id: "priority", label: "Fast" },
          ],
          currentValue: "default",
        },
      ],
    },
    selection: {
      instanceId: ProviderInstanceId.make("codex"),
      model,
      options,
    },
  };
}

beforeEach(() => {
  vi.useFakeTimers();
});

afterEach(() => {
  vi.clearAllTimers();
  vi.useRealTimers();
  appAtomRegistry.set(modelOptionMemoryAtom, {});
});

describe("thread settings sheet state", () => {
  it("finds a model whose name and query encode the same accent differently", () => {
    const model = { ...modelOption("cafe-pro"), label: "Caf\u00e9 Pro" };
    expect(modelMatchesCatalogQuery({ model, providerLabel: "Pi", query: "Cafe\u0301 Pro" })).toBe(
      true,
    );
  });

  it("previews remembered options before Save when switching models", () => {
    const remembered = [
      { id: "effort", value: "high" },
      { id: "serviceTier", value: "priority" },
    ];
    rememberModelOptions("codex", "gpt-other", remembered);
    const pressed = modelOption("gpt-other");

    const pending = pendingModelAfterPress({
      current: modelOption("gpt-next"),
      pressed,
      pressedIsApplied: false,
      restoreSelection: withRememberedModelOptions,
    });

    expect(pending?.selection).toEqual({ ...pressed.selection, options: remembered });
    const preview = getProviderOptionDescriptors({
      caps: pressed.capabilities!,
      selections: pending?.selection.options,
    });
    expect(preview.map(({ id, currentValue }) => ({ id, value: currentValue }))).toEqual(
      remembered,
    );
    expect(pending?.selection).toEqual(withRememberedModelOptions(pressed.selection));
  });

  it("opens one catalog section at a time, starting at the thread's model", () => {
    const groups = [
      { providerKey: "codex", providerLabel: "Codex", models: [modelOption("sol")] },
      {
        providerKey: "fx",
        providerLabel: "fx",
        models: [{ ...modelOption("opus"), subtitle: "Claude" }],
        subProviders: [{ name: "Claude" }, { name: "Grok" }],
      },
    ];
    const claude = backendSectionKey("fx", "Claude");
    const grok = backendSectionKey("fx", "Grok");
    const isOpen = (openKey: string | null) =>
      ["codex", "fx", claude, grok].filter((key) => catalogSectionIsOpen(openKey, key));

    const first = initialCatalogSection(
      groups,
      (model) => model.slug === "opus",
      () => true,
    );
    expect(isOpen(first)).toEqual(["fx", claude]);
    // With the thread's model in no section, the first section that lists models opens.
    expect(
      initialCatalogSection(
        groups,
        () => false,
        (group) => group.providerKey !== "codex",
      ),
    ).toBe("fx");
    const second = openCatalogSectionAfterPress(first, grok);
    expect(isOpen(second)).toEqual(["fx", grok]);
    expect(isOpen(openCatalogSectionAfterPress(second, grok))).toEqual(["fx"]);
    const third = openCatalogSectionAfterPress(second, "codex");
    expect(isOpen(third)).toEqual(["codex"]);
    expect(isOpen(openCatalogSectionAfterPress(third, "codex"))).toEqual([]);
  });

  it("cannot save a staged model after sign-out removes it from the catalog", () => {
    const pending = modelOption("gemini-native");
    const group = { providerKey: "codex", providerLabel: "Codex", models: [pending] };

    expect(canCommitPendingModel(pending, [group])).toBe(true);
    expect(canCommitPendingModel(pending, [])).toBe(false);
    expect(
      canCommitPendingModel(pending, [
        {
          ...group,
          models: [{ ...pending, isUnavailable: true }],
        },
      ]),
    ).toBe(false);
  });
});
