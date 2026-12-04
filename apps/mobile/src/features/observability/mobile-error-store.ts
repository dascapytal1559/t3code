import type { MobileErrorKind } from "@t3tools/contracts";
import * as Application from "expo-application";
import { randomUUID } from "expo-crypto";
import { Directory, File, Paths } from "expo-file-system";
import { Platform } from "react-native";

import { buildMobileErrorReport } from "./mobile-error-report";

// Fork: every JavaScript error is saved here before React Native can abort the app, and sent to
// the connected T3 server later (connection/mobile-error-reporter.ts). A loop of errors keeps
// only the first ones, which are the ones that explain it.
const DIRECTORY_NAME = "mobile-errors";
export const MOBILE_ERRORS_MAX_SAVED = 100;

export interface SavedMobileError {
  readonly name: string;
  readonly text: string;
}

export interface MobileErrorStore {
  /** Oldest first. */
  readonly list: () => ReadonlyArray<SavedMobileError>;
  readonly remove: (name: string) => void;
}

function directory(): Directory {
  const folder = new Directory(Paths.document, DIRECTORY_NAME);
  folder.create({ idempotent: true, intermediates: true });
  return folder;
}

function savedFiles(): File[] {
  return directory()
    .list()
    .filter((entry): entry is File => entry instanceof File && entry.name.endsWith(".json"))
    .sort((left, right) => left.name.localeCompare(right.name));
}

export const mobileErrorStore: MobileErrorStore = {
  list: () => savedFiles().map((file) => ({ name: file.name, text: file.textSync() })),
  remove: (name) => {
    const file = new File(directory(), name);
    if (file.exists) file.delete();
  },
};

let currentScreen: string | null = null;
const savedListeners = new Set<() => void>();

/** The navigation route on screen, recorded with each error. */
export function setMobileErrorScreen(screen: string | null): void {
  currentScreen = screen;
}

export function onMobileErrorSaved(listener: () => void): () => void {
  savedListeners.add(listener);
  return () => savedListeners.delete(listener);
}

/** Synchronous, so a fatal error is on disk before the app aborts. Never throws. */
export function recordMobileError(
  error: unknown,
  options: { readonly kind: MobileErrorKind; readonly fatal: boolean },
): void {
  try {
    if (savedFiles().length >= MOBILE_ERRORS_MAX_SAVED) return;
    const occurredAt = new Date();
    const report = buildMobileErrorReport({
      id: randomUUID(),
      error,
      ...options,
      occurredAt,
      context: {
        appVersion: Application.nativeApplicationVersion,
        build: __DEV__ ? "dev" : Application.nativeBuildVersion,
        platform: Platform.OS,
        osVersion: String(Platform.Version),
        screen: currentScreen,
      },
    });
    const name = `${occurredAt.getTime()}-${report.id}.json`;
    new File(directory(), name).writeSync(JSON.stringify(report));
  } catch (cause) {
    console.warn("[mobile-errors] could not save an error", cause);
    return;
  }
  for (const listener of savedListeners) listener();
}
