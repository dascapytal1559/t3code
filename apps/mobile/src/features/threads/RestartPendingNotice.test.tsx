import type { ReactNode } from "react";
import { act } from "react";
import { createRoot } from "react-dom/client";
import { expect, it, vi } from "vite-plus/test";

type Children = { readonly children?: ReactNode };

const harness = vi.hoisted(() => ({
  request: null as unknown,
  permitted: true,
  cancel: vi.fn(async () => ({ _tag: "Success" })),
}));

vi.mock("@effect/atom-react", () => ({
  useAtomValue: (atom: string) => (atom === "permission" ? harness.permitted : null),
}));
vi.mock("react-native", () => ({
  View: ({ children }: Children) => <div>{children}</div>,
}));
vi.mock("../../components/ui/AppText", () => ({
  AppText: ({ children }: Children) => <span>{children}</span>,
}));
vi.mock("../../components/ui/AppSymbol", () => ({ SymbolView: () => null }));
vi.mock("../../components/ui/Button", () => ({
  Button: (props: { label: string; onPress: () => void }) => (
    <button type="button" onClick={props.onPress}>
      {props.label}
    </button>
  ),
}));
vi.mock("../../components/ui/Dialog", () => ({ alert: vi.fn() }));
vi.mock("../../state/restart-request", () => ({ useRestartRequest: () => harness.request }));
vi.mock("../../state/server", () => ({
  serverEnvironment: { cancelRestartRequest: { permissionAtom: () => "permission" } },
}));
vi.mock("../../state/threads", () => ({
  environmentThreadDetails: { queueWorkflowAtom: () => "queue" },
}));
vi.mock("../../state/use-atom-command", () => ({ useAtomCommand: () => harness.cancel }));

import { RestartPendingNotice } from "./RestartPendingNotice";

function renderNotice() {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  const container = document.createElement("div");
  const root = createRoot(container);
  act(() =>
    root.render(
      <RestartPendingNotice environmentId={"env-1" as never} threadId={"thread-1" as never} />,
    ),
  );
  return {
    text: () => container.textContent ?? "",
    cancelButton: () =>
      [...container.querySelectorAll("button")].find(
        (button) => button.textContent === "Cancel restart",
      ),
    [Symbol.dispose]: () => act(() => root.unmount()),
  };
}

it("shows nothing while no restart is pending", () => {
  harness.request = null;
  using notice = renderNotice();
  expect(notice.text()).toBe("");
});

it("names the restart and its reason, and cancels it", async () => {
  harness.request = { reason: "install build 0.1.8" };
  harness.permitted = true;
  using notice = renderNotice();
  expect(notice.text()).toContain("T3 will restart when running turns finish");
  expect(notice.text()).toContain(
    "install build 0.1.8. New messages queue and send after the restart.",
  );
  await act(async () => notice.cancelButton()!.click());
  expect(harness.cancel).toHaveBeenCalledWith({ environmentId: "env-1", input: {} });
});

it("offers no Cancel restart to a client that may not cancel it", () => {
  harness.request = { reason: "install build 0.1.8" };
  harness.permitted = false;
  using notice = renderNotice();
  expect(notice.text()).toContain("T3 will restart when running turns finish");
  expect(notice.cancelButton()).toBeUndefined();
});
