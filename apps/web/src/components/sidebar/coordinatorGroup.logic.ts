import { CREW_LABEL_WAITING_FOR_USER } from "@t3tools/client-runtime/coordinator-group";

/** The colour of a crew label, or null to keep the status slot's gray. */
export function crewStatusLabelColorClass(label: string): string | null {
  return label === CREW_LABEL_WAITING_FOR_USER ? "text-orange-600 dark:text-orange-400" : null;
}
