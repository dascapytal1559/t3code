import { findRoutingRules, routingBoard } from "@t3tools/client-runtime/model-routing";
import { T, useGT } from "gt-react";
import type { ReactNode } from "react";

import { useServerConfigs } from "../../state/entities";
import { usePrimaryEnvironmentId } from "../../state/environments";
import { AppRouteModal, AppRouteModalClose } from "../AppRouteModal";
import { ScrollArea } from "../ui/scroll-area";
import { RoutingMap } from "./RoutingMap";

/**
 * Fork: the read-only page of FirstMate's model routing table. FirstMate changes the table; the
 * user asks it to in a chat.
 */
export function ModelRoutingPage() {
  const gt = useGT();
  const serverConfigs = useServerConfigs();
  const rules = findRoutingRules(serverConfigs, usePrimaryEnvironmentId());
  const board = routingBoard(rules);
  return (
    <AppRouteModal label={gt`Model routing`}>
      <div className="flex min-h-0 min-w-0 flex-1 flex-col">
        <header className="flex min-h-12 shrink-0 items-center gap-1 border-b ps-5 pe-2">
          <h1 className="min-w-0 flex-1 truncate text-sm font-medium">
            <T>Model routing</T>
          </h1>
          <AppRouteModalClose />
        </header>
        <ScrollArea className="min-h-0 flex-1" observeContent>
          {serverConfigs.size === 0 ? (
            <Notice>
              <T>Connect an environment to see its model routing.</T>
            </Notice>
          ) : rules.length === 0 ? (
            <Notice>
              <T>No model routing yet. It shows here once FirstMate sends its table.</T>
            </Notice>
          ) : (
            <RoutingMap board={board} />
          )}
        </ScrollArea>
      </div>
    </AppRouteModal>
  );
}

function Notice({ children }: { readonly children: ReactNode }) {
  return <p className="px-5 py-12 text-center text-sm text-muted-foreground">{children}</p>;
}
