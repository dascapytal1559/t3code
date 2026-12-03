import { workspaceRoutesOf } from "../layout/workspace-overlay-routes";

type RouteLike = { readonly name: string; readonly key?: string; readonly params?: object };

/**
 * Fork: the root stack after the bottom nav opens a thread: Home, then that thread alone. It takes
 * the key of the thread the workspace shows, or else of the one it showed last, so the thread
 * changes in place as a tab's page does instead of being pushed. Open sheets stay on top.
 */
export function bottomNavThreadState<
  State extends { readonly index: number; readonly routes: readonly RouteLike[] },
>(
  state: State,
  params: { readonly environmentId: string; readonly threadId: string },
  options: { readonly rememberedKey: string | undefined; readonly newKey: () => string },
) {
  const { workspace, overlays } = workspaceRoutesOf(state.routes.slice(0, state.index + 1));
  const home = workspace.find((route) => route.name === "Home") ?? { name: "Home" };
  const key =
    workspace.find((route) => route.name === "Thread")?.key ??
    options.rememberedKey ??
    options.newKey();
  const thread = { key, name: "Thread", params };
  const routes = [home, thread, ...overlays];
  return { state: { ...state, index: routes.length - 1, routes }, threadKey: key };
}
