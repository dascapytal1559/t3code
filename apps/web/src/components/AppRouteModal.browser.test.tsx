import { redirect, useLocation } from "@tanstack/react-router";
import { useState } from "react";
import { describe, expect, it, vi } from "vite-plus/test";
import { page, userEvent } from "vite-plus/test/browser";

import "~/index.css";

import { act, render } from "../../test/render";
import { useCommitOnBlur } from "../hooks/useCommitOnBlur";
import { AppRouteModal } from "./AppRouteModal";

vi.mock("./chat/GlobalVoiceInputIndicator", () => ({ GlobalVoiceInputIndicator: () => null }));

function CommitOnBlurField({ onCommit }: { onCommit: (next: string) => void }) {
  return <input aria-label="Instructions" {...useCommitOnBlur("", onCommit)} />;
}

describe("AppRouteModal", () => {
  it("drags its height from the bottom edge, within the window", async () => {
    await page.viewport(1200, 900);
    const onHeightChange = vi.fn();
    function ResizableModal() {
      const [height, setHeight] = useState(500);
      return (
        <AppRouteModal
          label="Usage"
          short
          height={height}
          onHeightChange={(next) => {
            onHeightChange(next);
            setHeight(next);
          }}
        >
          <div className="h-[2000px]" />
        </AppRouteModal>
      );
    }
    await using _screen = await render(<ResizableModal />, { router: "/usage" });
    const dialog = page.getByRole("dialog", { name: "Usage" }).element();
    const handle = page.getByRole("separator", { name: "Resize height" }).element();
    expect(dialog.getBoundingClientRect().height).toBe(500);

    const { left, width, top } = handle.getBoundingClientRect();
    const x = left + width / 2;
    const y = top + 4;
    await act(async () => {
      handle.dispatchEvent(
        new PointerEvent("pointerdown", {
          bubbles: true,
          clientX: x,
          clientY: y,
          pointerId: 1,
          button: 0,
        }),
      );
      handle.dispatchEvent(
        new PointerEvent("pointermove", {
          bubbles: true,
          clientX: x,
          clientY: y + 50,
          pointerId: 1,
        }),
      );
      handle.dispatchEvent(
        new PointerEvent("pointerup", { bubbles: true, clientX: x, clientY: y + 50, pointerId: 1 }),
      );
    });
    expect(onHeightChange).toHaveBeenLastCalledWith(600);
    expect(dialog.getBoundingClientRect().height).toBe(600);

    await act(async () => {
      handle.dispatchEvent(
        new PointerEvent("pointerdown", {
          bubbles: true,
          clientX: x,
          clientY: 0,
          pointerId: 1,
          button: 0,
        }),
      );
      handle.dispatchEvent(
        new PointerEvent("pointermove", { bubbles: true, clientX: x, clientY: 5000, pointerId: 1 }),
      );
      handle.dispatchEvent(
        new PointerEvent("pointermove", {
          bubbles: true,
          clientX: x,
          clientY: -5000,
          pointerId: 1,
        }),
      );
      handle.dispatchEvent(
        new PointerEvent("pointerup", { bubbles: true, clientX: x, clientY: -5000, pointerId: 1 }),
      );
    });
    expect(onHeightChange).toHaveBeenCalledWith(820);
    expect(onHeightChange).toHaveBeenLastCalledWith(384);
  });

  it("commits a focused field when Esc closes it", async () => {
    const onCommit = vi.fn();
    await using _screen = await render(
      <AppRouteModal label="Settings">
        <CommitOnBlurField onCommit={onCommit} />
      </AppRouteModal>,
      { router: "/settings/general" },
    );

    await page.getByRole("textbox", { name: "Instructions" }).fill("Keep titles short");
    await userEvent.keyboard("{Escape}");

    expect(onCommit).toHaveBeenCalledWith("Keep titles short");
  });

  // regression: #42075. Navigation: Back (mod+[) leaves the Settings route without closing the dialog.
  it("commits a focused field when the route goes back", async () => {
    const onCommit = vi.fn();
    function SettingsRoute() {
      const pathname = useLocation({ select: (location) => location.pathname });
      return pathname.startsWith("/settings") ? (
        <AppRouteModal label="Settings">
          <CommitOnBlurField onCommit={onCommit} />
        </AppRouteModal>
      ) : null;
    }
    await using screen = await render(<SettingsRoute />, { router: "/" });
    // The app redirects /settings, and the router skips onBeforeNavigate after a redirect.
    screen.router!.routeTree.update({
      beforeLoad: ({ location }: { location: { pathname: string } }) => {
        if (location.pathname === "/settings") throw redirect({ to: "/settings/general" });
      },
    });
    await screen.router!.navigate({ to: "/settings" });

    await page.getByRole("textbox", { name: "Instructions" }).fill("Keep titles short");
    screen.router!.history.back();

    await expect.element(page.getByRole("dialog", { name: "Settings" })).not.toBeInTheDocument();
    expect(onCommit).toHaveBeenCalledWith("Keep titles short");
  });
});
