import { expect, it, vi } from "vite-plus/test";
import { page, userEvent } from "vite-plus/test/browser";

import { render } from "../../../test/render";
import {
  type AgentContextPolicyControl,
  AgentContextPolicySection,
} from "./AgentContextPolicySection";

const control = (
  overrides: Partial<AgentContextPolicyControl> = {},
): AgentContextPolicyControl => ({
  policy: {
    contextFull: {
      choice: "compact",
      compactAtTokens: 367_000,
      autoCompactOff: false,
      newSessionAtTokens: 337_000,
    },
    cacheCold: {
      choice: "newSession",
      after: "cache",
      compactLeadMinutes: 2,
      compactMinTokens: 50_000,
      newSessionMinTokens: 130_000,
    },
  },
  projectTitle: "firstmate",
  disabledReason: null,
  onContextFullChange: () => {},
  onCacheColdChange: () => {},
  ...overrides,
});

it("shows each choice in a select and reports a new pick", async () => {
  const onContextFullChange = vi.fn();
  const onCacheColdChange = vi.fn();
  await using _screen = await render(
    <AgentContextPolicySection control={control({ onContextFullChange, onCacheColdChange })} />,
    { router: false }, // a lone component, no routes involved
  );
  const contextFull = page.getByRole("combobox", { name: "When context fills" });
  const cacheCold = page.getByRole("combobox", { name: "When the cache goes cold" });
  await expect.element(contextFull).toHaveTextContent("Compact");
  await expect.element(cacheCold).toHaveTextContent("New session");

  await userEvent.click(contextFull);
  await userEvent.click(page.getByRole("option", { name: "New session" }));
  expect(onContextFullChange).toHaveBeenCalledExactlyOnceWith("newSession");

  await userEvent.click(cacheCold);
  await expect.element(page.getByRole("option", { name: "Nothing" })).toBeVisible();
  expect(
    page
      .getByRole("option")
      .elements()
      .map((option) => option.textContent),
  ).toEqual(["Compact", "New session", "Nothing"]);
  await userEvent.click(page.getByRole("option", { name: "Nothing" }));
  expect(onCacheColdChange).toHaveBeenCalledExactlyOnceWith("nothing");
});

it("disables both selects with the reason when the choice cannot change", async () => {
  await using _screen = await render(
    <AgentContextPolicySection
      control={control({ disabledReason: "Changing this is unavailable right now" })}
    />,
    { router: false }, // a lone component, no routes involved
  );
  await expect
    .element(page.getByRole("combobox", { name: "When context fills" }))
    .toHaveAttribute("data-disabled");
  await expect
    .element(page.getByRole("combobox", { name: "When the cache goes cold" }))
    .toHaveAttribute("data-disabled");
  await expect.element(page.getByText("Changing this is unavailable right now")).toBeVisible();
});

it.each([
  ["cache", "A new session starts when the cache expires, once past 130k."],
  [10, "A new session starts after 10 min quiet, once past 130k."],
] as const)("names the new-session floor when cold means %s", async (after, line) => {
  const base = control();
  await using _screen = await render(
    <AgentContextPolicySection
      control={{
        ...base,
        policy: { ...base.policy, cacheCold: { ...base.policy.cacheCold, after } },
      }}
    />,
    { router: false }, // a lone component, no routes involved
  );
  await expect.element(page.getByText(line)).toBeVisible();
});
