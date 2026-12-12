import type {
  ExperimentSwitchRow,
  ExperimentTermRow,
  ScheduleRow,
  ScheduleRunRow,
  TaskRow,
  WaitRow,
} from "../model.ts";

interface ExperimentFacts {
  readonly terms: ReadonlyArray<ExperimentTermRow>;
  readonly switches: ReadonlyArray<ExperimentSwitchRow>;
}
interface ReviewFacts {
  readonly schedule: ScheduleRow | undefined;
  readonly runs: ReadonlyArray<ScheduleRunRow>;
}

const oneLine = (text: string) => text.replace(/\s+/g, " ").trim();

const experimentLines = ({ terms, switches }: ExperimentFacts) => {
  const last = terms[terms.length - 1];
  if (last === undefined) return [];
  return [
    `Experiment, on since ${terms[0]!.set_at}.`,
    `Now: ${last.now}`,
    `The user's words, ${last.set_at}: "${oneLine(last.words)}"`,
    ...terms
      .slice(0, -1)
      .reverse()
      .map(
        (term) =>
          `Before, ${term.set_at} to ${term.ended_at}: ${term.now} (their words: "${oneLine(term.words)}")`,
      ),
    ...switches.map(
      (row) =>
        `Switch: ${row.path} ${row.must}${row.text === null ? "" : `, the text: ${oneLine(row.text)}`}`,
    ),
    ...(last.outcome === null
      ? []
      : [`Ended ${last.ended_at}, ${last.outcome}: "${oneLine(last.end_words ?? "")}"`]),
  ];
};

const reviewLines = ({ schedule, runs }: ReviewFacts) =>
  schedule === undefined
    ? []
    : [
        `Review, ${schedule.every === null ? "once" : `every ${schedule.every} ${schedule.unit}`}, due ${schedule.next_on}.`,
        ...runs.map(
          (run) =>
            `Ran ${run.ran_on}${run.planned_on === null ? ", an extra look" : `, owed ${run.planned_on}`}: ${run.found}`,
        ),
        ...(schedule.end_words === null ? [] : [`Stopped: "${oneLine(schedule.end_words)}"`]),
      ];

const withLines = (task: TaskRow, kind: "ops" | "scout", lines: ReadonlyArray<string>) => ({
  ...task,
  kind,
  notes: [task.notes, lines.join("\n")].filter((part) => part !== "").join("\n\n"),
});

/**
 * The two kinds the old format has no word for, as FirstMate wrote them before the record had
 * them: an experiment as work in flight, a review as a scout held until its date, and every fact
 * as a line of the notes.
 */
export const asOldTask = <Task extends TaskRow>(
  task: Task,
  waits: ReadonlyArray<WaitRow>,
  facts: ExperimentFacts & ReviewFacts,
): { readonly task: Task; readonly waits: ReadonlyArray<WaitRow> } => {
  if (task.kind === "experiment") {
    return { task: { ...task, ...withLines(task, "ops", experimentLines(facts)) }, waits };
  }
  if (task.kind !== "review") return { task, waits };
  return {
    task: { ...task, ...withLines(task, "scout", reviewLines(facts)) },
    waits:
      task.state === "done" || facts.schedule === undefined
        ? waits
        : [
            ...waits,
            {
              id: -task.id,
              task_id: task.id,
              kind: "not-before",
              reason: "Review due",
              until: facts.schedule.next_on,
              set_at: null,
              parked_at: null,
              words: null,
              cleared_at: null,
            },
          ],
  };
};
