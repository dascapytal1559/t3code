import type { ReactNode } from "react";
import { act } from "react";
import { createRoot } from "react-dom/client";
import { expect, it, vi } from "vite-plus/test";

type Children = { readonly children?: ReactNode };

vi.mock("react-native", () => ({
  Platform: { OS: "ios" },
  View: ({ children }: Children) => <div>{children}</div>,
  Pressable: (props: Children & { readonly accessibilityLabel?: string }) => (
    <button type="button" aria-label={props.accessibilityLabel}>
      {props.children}
    </button>
  ),
}));
vi.mock("react-native-reanimated", () => ({
  default: { View: ({ children }: Children) => <div>{children}</div> },
  FadeIn: { duration: () => undefined },
  useReducedMotion: () => false,
}));
vi.mock("./ui/AppText", () => ({
  AppText: ({ children }: Children) => <span>{children}</span>,
}));
vi.mock("./ui/AppSymbol", () => ({
  SymbolView: (props: { readonly name: string }) => <i data-symbol={props.name} />,
}));
vi.mock("./ui/useAndroidControlSizing", () => ({
  useAndroidControlSizing: () => ({ scale: 1, smallIconSize: 16 }),
}));
vi.mock("./ProviderIcon", () => ({
  ProviderIcon: () => <i data-provider-icon />,
  ProviderInstanceIcon: (props: { readonly accountNumber?: number | null }) => (
    <i data-provider-icon data-account={props.accountNumber ?? undefined} />
  ),
}));

import { ProviderDriverKind, ProviderInstanceId } from "@t3tools/contracts";

import { ComposerModelControl } from "./ComposerModelControl";

const selection = { instanceId: ProviderInstanceId.make("claudeAgent"), model: "claude-opus-5-5" };

it("shows only the model's icon and account badge, never its name, effort or a caret", async () => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  const container = document.createElement("div");
  const root = createRoot(container);
  try {
    await act(async () =>
      root.render(
        <ComposerModelControl
          modelOption={{
            key: "claudeAgent:claude-opus-5-5",
            slug: "claude-opus-5-5",
            label: "Claude Opus 5.5",
            shortName: "Opus 5.5",
            subtitle: "",
            providerKey: "claudeAgent",
            providerLabel: "Claude",
            providerDriver: "claudeAgent",
            providerBadge: { displayName: "Work", showBadge: true, accountNumber: 2 },
            isDefault: true,
            isLegacy: false,
            capabilities: {
              optionDescriptors: [
                {
                  id: "effort",
                  label: "Effort",
                  type: "select",
                  options: [
                    { id: "low", label: "Low" },
                    { id: "high", label: "High", isDefault: true },
                  ],
                },
              ],
            },
            selection,
          }}
          selection={selection}
          provider={ProviderDriverKind.make("claudeAgent")}
          prompt=""
          surfaceColor="#fff"
          onPress={() => {}}
        />,
      ),
    );
    const button = container.querySelector("button");
    expect(button?.getAttribute("aria-label")).toBe(
      "Model and reasoning settings, Claude Opus 5.5, Work, High",
    );
    expect(button?.textContent).toBe("");
    expect(container.querySelector("[data-account='2']")).not.toBeNull();
    expect(container.querySelector("[data-symbol]")).toBeNull();
  } finally {
    await act(async () => root.unmount());
  }
});
