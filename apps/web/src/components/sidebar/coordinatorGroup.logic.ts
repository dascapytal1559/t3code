import {
  CREW_LABEL_FAILED,
  CREW_LABEL_WAITING_FOR_USER,
} from "@t3tools/client-runtime/coordinator-group";

/** The colour of a crew label, or null to keep the status slot's gray. */
export function crewStatusLabelColorClass(label: string): string | null {
  if (label === CREW_LABEL_WAITING_FOR_USER) return "text-orange-600 dark:text-orange-400";
  if (label === CREW_LABEL_FAILED) return "text-red-600 dark:text-red-300/90";
  return null;
}
