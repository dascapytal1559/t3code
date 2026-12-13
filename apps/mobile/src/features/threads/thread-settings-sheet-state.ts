import type { ModelOption, ProviderGroup } from "../../lib/modelOptions";
import type { ModelSelection, ProviderInstanceId } from "@t3tools/contracts";

export function modelFavoriteKey(provider: ProviderInstanceId, model: string): string {
  return `${provider}:${model}`;
}

export function favoritesFirst(
  models: ReadonlyArray<ModelOption>,
  favoriteKeys: ReadonlySet<string>,
): ReadonlyArray<ModelOption> {
  const favorites: ModelOption[] = [];
  const others: ModelOption[] = [];
  for (const model of models) {
    (favoriteKeys.has(model.key) ? favorites : others).push(model);
  }
  return [...favorites, ...others];
}

export function modelMatchesCatalogQuery(input: {
  readonly model: ModelOption;
  readonly providerLabel: string;
  readonly query: string;
}): boolean {
  const query = input.query.trim().toLocaleLowerCase().normalize("NFC");
  if (query.length === 0) {
    return true;
  }

  return [
    input.model.label,
    input.model.subtitle,
    input.model.selection.model,
    input.providerLabel,
  ].some((value) => value.toLocaleLowerCase().normalize("NFC").includes(query));
}

export function favoriteCatalogModels(
  providerGroups: ReadonlyArray<ProviderGroup>,
  favoriteKeys: ReadonlySet<string>,
): ReadonlyArray<ModelOption> {
  if (favoriteKeys.size === 0) {
    return [];
  }
  return providerGroups.flatMap((group) =>
    group.models.filter(
      (model) =>
        favoriteKeys.has(model.key) &&
        !group.subProviders?.some(
          (subProvider) =>
            subProvider.name === model.subtitle && subProvider.unavailableReason !== undefined,
        ),
    ),
  );
}

export function visibleCatalogModels(input: {
  readonly models: ReadonlyArray<ModelOption>;
  readonly providerLabel: string;
  readonly query: string;
  readonly favoriteKeys: ReadonlySet<string>;
  readonly favoritesOnly: boolean;
  readonly showLegacy: boolean;
  readonly isDisplayed: (model: ModelOption) => boolean;
}): ReadonlyArray<ModelOption> {
  const catalogModels =
    input.showLegacy || input.favoritesOnly || input.query.trim().length > 0
      ? input.models
      : input.models.filter(
          (model) =>
            !model.isLegacy || input.isDisplayed(model) || input.favoriteKeys.has(model.key),
        );
  return favoritesFirst(
    catalogModels.filter(
      (model) =>
        (!input.favoritesOnly || input.favoriteKeys.has(model.key)) &&
        modelMatchesCatalogQuery({
          model,
          providerLabel: input.providerLabel,
          query: input.query,
        }),
    ),
    input.favoriteKeys,
  );
}

export function pendingModelAfterPress(input: {
  readonly current: ModelOption | null;
  readonly pressed: ModelOption;
  readonly pressedIsApplied: boolean;
  readonly restoreSelection?: (selection: ModelSelection) => ModelSelection;
}): ModelOption | null {
  if (input.pressedIsApplied) {
    return null;
  }
  if (input.current?.key === input.pressed.key) {
    return input.current;
  }
  return input.restoreSelection
    ? { ...input.pressed, selection: input.restoreSelection(input.pressed.selection) }
    : input.pressed;
}

export function canCommitPendingModel(
  pending: ModelOption,
  groups: ReadonlyArray<ProviderGroup>,
): boolean {
  return groups.some((group) =>
    group.models.some(
      (model) => model.key === pending.key && !model.isUnavailable && !model.isHidden,
    ),
  );
}

const BACKEND_SECTION_SEPARATOR = ":sub-provider:";

/** One of the backends inside a provider's section, such as one of fx's. */
export function backendSectionKey(providerKey: string, backend: string): string {
  return `${providerKey}${BACKEND_SECTION_SEPARATOR}${backend}`;
}

/** An open backend keeps the provider around it open. */
export function catalogSectionIsOpen(openKey: string | null, key: string): boolean {
  return openKey === key || openKey?.startsWith(`${key}${BACKEND_SECTION_SEPARATOR}`) === true;
}

/** Sections open one at a time: opening one closes the other, and closing a backend its own only. */
export function openCatalogSectionAfterPress(
  openKey: string | null,
  pressedKey: string,
): string | null {
  if (!catalogSectionIsOpen(openKey, pressedKey)) return pressedKey;
  const separator = pressedKey.lastIndexOf(BACKEND_SECTION_SEPARATOR);
  return separator === -1 ? null : pressedKey.slice(0, separator);
}

/** The section the sheet opens with: the one holding the thread's model, else the first. */
export function initialCatalogSection(
  groups: ReadonlyArray<ProviderGroup>,
  isApplied: (model: ModelOption) => boolean,
  isListed: (group: ProviderGroup) => boolean,
): string | null {
  for (const group of groups) {
    const applied = group.models.find(isApplied);
    if (!applied) continue;
    const backend = group.subProviders?.find(({ name }) => name === applied.subtitle);
    return backend ? backendSectionKey(group.providerKey, backend.name) : group.providerKey;
  }
  return groups.find(isListed)?.providerKey ?? null;
}
