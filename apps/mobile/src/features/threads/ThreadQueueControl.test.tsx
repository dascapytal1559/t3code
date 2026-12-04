import type { ReactNode } from "react";
import { act } from "react";
import { createRoot } from "react-dom/client";
import { expect, it, vi } from "vite-plus/test";

type Children = { readonly children?: ReactNode };

const harness = vi.hoisted(() => ({
  shells: new Map<string, unknown>(),
  workflow: null as unknown,
  restartRequest: null as unknown,
  missingWorkspace: null as unknown,
  beginEdit: vi.fn(),
  goBack: vi.fn(),
}));

vi.mock("@react-navigation/native", () => ({ useNavigation: () => ({ goBack: harness.goBack }) }));
vi.mock("@effect/atom-react", () => ({
  useAtomValue: (atom: unknown) => (atom === "queueWorkflow" ? harness.workflow : null),
}));
vi.mock("react-native", () => {
  const Container = ({ children }: Children) => <div>{children}</div>;
  return {
    Pressable: (
      props: Children & {
        accessibilityLabel?: string;
        disabled?: boolean;
        onPress?: () => void;
      },
    ) => (
      <button
        type="button"
        aria-label={props.accessibilityLabel}
        disabled={props.disabled}
        onClick={props.onPress}
      >
        {props.children}
      </button>
    ),
    ScrollView: Container,
    View: Container,
  };
});
vi.mock("react-native-gesture-handler", () => ({
  GestureHandlerRootView: ({ children }: Children) => <div>{children}</div>,
}));
vi.mock("react-native-gesture-handler/ReanimatedSwipeable", () => ({
  default: ({ children }: Children) => <div>{children}</div>,
}));
vi.mock("react-native-safe-area-context", () => ({ useSafeAreaInsets: () => ({ bottom: 0 }) }));
vi.mock("expo-image", () => ({ Image: () => null }));
vi.mock("expo-haptics", () => ({ selectionAsync: vi.fn() }));
vi.mock("../../lib/useUniwindTheme", () => ({ useUniwindTheme: () => ({}) }));
vi.mock("../../lib/assetImageSource", () => ({ assetImageSource: () => null }));
vi.mock("../../components/ui/Button", () => ({ Button: () => null }));
vi.mock("../../components/ui/Dialog", () => ({ alert: vi.fn() }));
vi.mock("../../components/ui/FilePreviewModal", () => ({ FilePreviewModal: () => null }));
vi.mock("../../components/ui/SheetHeader", () => ({ SheetHeader: () => null }));
vi.mock("../../components/ui/AppText", () => ({
  AppText: ({ children }: Children) => <span>{children}</span>,
}));
vi.mock("../../components/ui/AppSymbol", () => ({ SymbolView: () => null }));
vi.mock("../../components/ui/Menu", () => ({
  Menu: (
    props: Children & {
      actions: ReadonlyArray<{ id: string; title: string; attributes?: { disabled?: boolean } }>;
      onPressAction: (event: { nativeEvent: { event: string } }) => void;
    },
  ) => (
    <div>
      {props.actions.map((action) => (
        <button
          key={action.id}
          type="button"
          data-menu-action={action.title}
          disabled={action.attributes?.disabled}
          onClick={() => props.onPressAction({ nativeEvent: { event: action.id } })}
        />
      ))}
      {props.children}
    </div>
  ),
}));
vi.mock("../../components/ui/ScreenContent", () => ({
  ScreenContent: ({ children }: Children) => <div>{children}</div>,
}));
vi.mock("../../state/assets", () => ({ useAssetUrl: () => null }));
vi.mock("../../state/entities", () => ({
  useQuietThreadShell: (ref: { threadId: string } | null) =>
    ref === null ? null : (harness.shells.get(ref.threadId) ?? null),
}));
vi.mock("../../state/query", () => ({ useEnvironmentQuery: () => ({ data: null }) }));
vi.mock("../../state/server", () => ({ serverEnvironment: {} }));
vi.mock("../../state/restart-request", () => ({ useRestartRequest: () => harness.restartRequest }));
vi.mock("./useThreadWorkspace", () => ({ useMissingWorkspace: () => harness.missingWorkspace }));
vi.mock("../../state/atom-registry", () => ({ appAtomRegistry: { get: () => null } }));
vi.mock("../../state/queued-run-edit", () => ({
  beginQueuedRunEdit: harness.beginEdit,
  useQueuedRunEdit: () => null,
}));
vi.mock("../../state/threads", () => ({
  environmentThreadDetails: {
    queueWorkflowAtom: () => "queueWorkflow",
    pendingRequestsAtom: () => "pendingRequests",
    quietThreadAtom: () => "quietThread",
    statusAtom: () => "status",
  },
  threadEnvironment: { snapshotAtom: () => "snapshot" },
}));
vi.mock("../../state/use-atom-command", () => ({ useAtomCommand: () => vi.fn() }));

import { ThreadQueueSheet } from "./ThreadQueueControl";

const shell = (id: string, fields: Record<string, unknown> = {}) => ({
  environmentId: "env-1",
  id,
  archivedAt: null,
  coordinator: false,
  ...fields,
});

function renderQueue(threadId: string) {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  const container = document.createElement("div");
  const root = createRoot(container);
  const route = { params: { environmentId: "env-1", threadId } } as never;
  act(() => root.render(<ThreadQueueSheet route={route} />));
  return {
    menu: () =>
      [...container.querySelectorAll<HTMLButtonElement>("[data-menu-action]")].map((entry) => ({
        title: entry.dataset.menuAction,
        enabled: !entry.disabled,
      })),
    text: () => container.textContent ?? "",
    sendNowButtons: () => container.querySelectorAll('button[aria-label^="Send now"]').length,
    pressRow: () =>
      act(() =>
        container
          .querySelector<HTMLButtonElement>('button[aria-label="Use the other branch"]')!
          .click(),
      ),
    [Symbol.dispose]: () => act(() => root.unmount()),
  };
}

it.each([
  { name: "an ordinary thread", threadId: "plain", editable: true },
  { name: "a FirstMate worker's thread", threadId: "worker", editable: false },
])("$name offers Edit on a queued message: $editable", ({ threadId, editable }) => {
  harness.beginEdit.mockReset();
  harness.shells = new Map([
    ["firstmate", shell("firstmate", { coordinator: true })],
    ["worker", shell("worker", { crewOf: "firstmate" })],
    ["plain", shell("plain")],
  ]);
  harness.workflow = {
    activeRun: { id: "run-active" },
    canPromoteToSteer: true,
    canSendNow: false,
    queuedRuns: [
      {
        run: { id: "run-queued" },
        messageId: "message-queued",
        text: "Use the other branch",
        attachments: [],
      },
    ],
  };
  using queue = renderQueue(threadId);

  expect(queue.menu()).toEqual([
    { title: "Send now", enabled: true },
    ...(editable ? [{ title: "Edit", enabled: true }] : []),
    { title: "Remove", enabled: true },
  ]);
  queue.pressRow();
  expect(harness.beginEdit).toHaveBeenCalledTimes(editable ? 1 : 0);
});

// 3 Dec: on an idle FirstMate thread the phone offered Send now on messages a pending restart held.
// Each tap only re-held the queue, so nothing happened; the desktop offers neither Send now nor Resume.
it("offers no Send now or Resume queue while a restart is pending", () => {
  harness.shells = new Map([["plain", shell("plain")]]);
  harness.workflow = {
    activeRun: null,
    canPromoteToSteer: false,
    canSendNow: true,
    isHeld: true,
    queuedRuns: [
      {
        run: { id: "run-queued" },
        messageId: "message-queued",
        text: "Use the other branch",
        attachments: [],
      },
    ],
  };
  harness.restartRequest = { reason: "install build 0.1.8" };
  using pending = renderQueue("plain");
  expect(pending.sendNowButtons()).toBe(0);
  expect(pending.menu().map(({ title }) => title)).not.toContain("Send now");
  expect(pending.text()).toContain("Queue paused until T3 Code restarts");

  harness.restartRequest = null;
  using released = renderQueue("plain");
  expect(released.sendNowButtons()).toBe(1);
  expect(released.menu()).toContainEqual({ title: "Send now", enabled: true });
});

it("offers no Send now while the thread's workspace folder is missing", () => {
  harness.shells = new Map([["plain", shell("plain")]]);
  harness.restartRequest = null;
  harness.workflow = {
    activeRun: { id: "run-active" },
    canPromoteToSteer: true,
    canSendNow: true,
    queuedRuns: [
      {
        run: { id: "run-queued" },
        messageId: "message-queued",
        text: "Use the other branch",
        attachments: [],
      },
    ],
  };
  harness.missingWorkspace = { path: "/gone" };
  using missing = renderQueue("plain");
  expect(missing.sendNowButtons()).toBe(0);
  expect(missing.menu().map(({ title }) => title)).not.toContain("Send now");

  harness.missingWorkspace = null;
  using found = renderQueue("plain");
  expect(found.sendNowButtons()).toBe(1);
  expect(found.menu()).toContainEqual({ title: "Send now", enabled: true });
});
