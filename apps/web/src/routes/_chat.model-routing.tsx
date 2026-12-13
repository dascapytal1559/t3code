import { createFileRoute } from "@tanstack/react-router";

import { ModelRoutingPage } from "../components/routing/ModelRoutingPage";

export const Route = createFileRoute("/_chat/model-routing")({
  component: ModelRoutingPage,
});
