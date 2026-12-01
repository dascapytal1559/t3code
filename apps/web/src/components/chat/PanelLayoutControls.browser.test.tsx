import "~/index.css";

import { useState } from "react";
import { describe, expect, it } from "vite-plus/test";
import { userEvent } from "vite-plus/test/browser";

import { act, render } from "../../../test/render";
import { getWorkspaceFocusRequestVersion, startWorkspaceFocus } from "../../lib/workspaceFocus";
import { PanelLayoutControls, WorkspaceTitlebarControls } from "./PanelLayoutControls";

function controls(options: { rightPanelOpen: boolean; maximized: boolean }) {
  return (
    <WorkspaceTitlebarControls
      showMaximizeControl
      rightPanelOpen={options.rightPanelOpen}
      animationsActive={false}
      maximized={options.maximized}
      onToggleMaximized={() => undefined}
      maximizeShortcutLabel={null}
    >
      <PanelLayoutControls
        showThreadPanelControl={!options.rightPanelOpen}
        terminalAvailable
        terminalOpen={false}
        terminalShortcutLabel={null}
        threadPanelOpen={false}
        threadPanelPresentation="inline"
        threadPanelShortcutLabel={null}
        rightPanelAvailable
        rightPanelOpen={options.rightPanelOpen}
        rightPanelShortcutLabel={null}
        onToggleTerminal={() => undefined}
        onToggleThreadPanel={() => undefined}
        onToggleRightPanel={() => undefined}
      />
    </WorkspaceTitlebarControls>
  );
}

function rect(screen: Awaited<ReturnType<typeof render>>, name: string) {
  return screen.getByRole("button", { name, exact: true }).element().getBoundingClientRect();
}

describe("WorkspaceTitlebarControls", () => {
  it.each([
    { maximized: false, name: "Maximize panel" },
    { maximized: true, name: "Restore panel size" },
  ])("puts the $name toggle right of every other control", async ({ maximized, name }) => {
    await using screen = await render(controls({ rightPanelOpen: true, maximized }));

    const maximize = rect(screen, name);
    for (const other of ["Toggle terminal drawer", "Toggle right panel"]) {
      expect(rect(screen, other).right).toBeLessThanOrEqual(maximize.left);
    }
  });

  it("parks the hidden toggle left of the controls, clear of the visible ones", async () => {
    await using screen = await render(controls({ rightPanelOpen: false, maximized: false }));

    const hidden = screen
      .getByRole("button", { name: "Maximize panel", exact: true, includeHidden: true })
      .element()
      .getBoundingClientRect();
    for (const other of ["Toggle thread details panel", "Toggle terminal drawer"]) {
      expect(hidden.right).toBeLessThanOrEqual(rect(screen, other).left);
    }
  });
});

function Workspace() {
  const [open, setOpen] = useState(true);
  return (
    <div>
      <div data-workspace-area="composer">
        <input aria-label="Message main thread" />
      </div>
      <PanelLayoutControls
        showThreadPanelControl={false}
        showTerminalControl={false}
        terminalAvailable={false}
        terminalOpen={false}
        terminalShortcutLabel={null}
        threadPanelOpen={false}
        threadPanelPresentation="inline"
        threadPanelShortcutLabel={null}
        rightPanelAvailable
        rightPanelOpen={open}
        rightPanelShortcutLabel={null}
        onToggleTerminal={() => {}}
        onToggleThreadPanel={() => {}}
        onToggleRightPanel={() => setOpen((value) => !value)}
      />
      {open ? (
        <div data-workspace-area="panel">
          <input aria-label="Message side chat" />
        </div>
      ) : null}
    </div>
  );
}

describe("PanelLayoutControls right panel toggle", () => {
  it("focuses the chat composer when a click closes the panel from inside it", async () => {
    using _focus = {
      [Symbol.dispose]: startWorkspaceFocus({ subscribe: () => () => {} } as never),
    };
    await using screen = await render(<Workspace />);
    await userEvent.click(screen.getByRole("textbox", { name: "Message side chat" }));

    await userEvent.click(screen.getByRole("button", { name: "Toggle right panel" }));

    await expect
      .element(screen.getByRole("textbox", { name: "Message main thread" }))
      .toHaveFocus();
  });

  it("keeps focus on the toggle when a keyboard close follows a press released off it", async () => {
    using _focus = {
      [Symbol.dispose]: startWorkspaceFocus({ subscribe: () => () => {} } as never),
    };
    await using screen = await render(<Workspace />);
    const toggle = screen.getByRole("button", { name: "Toggle right panel" });
    await userEvent.click(screen.getByRole("textbox", { name: "Message side chat" }));
    await act(() =>
      toggle.element().dispatchEvent(new PointerEvent("pointerdown", { bubbles: true })),
    );
    await userEvent.keyboard("{Shift>}{Tab}{/Shift}");
    await expect.element(toggle).toHaveFocus();

    const focusRequests = getWorkspaceFocusRequestVersion();

    await userEvent.keyboard("{Enter}");

    await expect
      .element(screen.getByRole("textbox", { name: "Message side chat" }))
      .not.toBeInTheDocument();
    expect(getWorkspaceFocusRequestVersion()).toBe(focusRequests);
    await expect.element(toggle).toHaveFocus();
  });
});
