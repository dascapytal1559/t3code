import type { WorkWaitKind } from "@t3tools/contracts/work";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";
import type * as SqlError from "effect/sql/SqlError";

import { applyAttemptCommand, closeAttemptOfTask, hasAttempts } from "./attempts.ts";
import { sha256 } from "./backlog/holdRecords.ts";
import { importBacklog } from "./backlog/importBacklog.ts";
import {
  type CommandMeta,
  decodeCommand,
  doorAllows,
  type WorkCommand,
  WorkRefused,
} from "./commands.ts";
import { scheduleDay } from "./day.ts";
import { applyExperimentCommand, checkOwnCommand } from "./experiments.ts";
import { findViolations, isRuleKey } from "./invariants.ts";
import { type EventRow, instantText, type TaskRow } from "./model.ts";
import { applyReportCommand } from "./reports.ts";
import { applySeatCommand } from "./seat.ts";
import {
  activeWaits,
  addLink,
  checkTitle,
  closeTask,
  type CommandContext,
  type CommandResult,
  dropLayoutHints,
  ensureProject,
  insertTask,
  nextRank,
  openDecision,
  openTask,
  refuse,
  resolveSlug,
  trimNotes,
} from "./tasks.ts";

const JsonText = Schema.fromJsonString(Schema.Unknown);
const encodeJson = Schema.encodeEffect(JsonText);
const decodeJson = Schema.decodeEffect(JsonText);

const apply = Effect.fnUntraced(function* (
  ctx: CommandContext,
  command: WorkCommand,
): Effect.fn.Return<CommandResult, WorkRefused | SqlError.SqlError> {
  const { sql } = ctx;
  switch (command.type) {
    case "task.add": {
      const taken = yield* sql`
        SELECT 1 FROM tasks WHERE slug = ${command.slug} AND state != 'done'
      `;
      if (taken.length > 0) {
        return yield* refuse("slug-taken", `An open task is already called "${command.slug}".`);
      }
      yield* checkOwnCommand(command.slug, command.kind, command.type);
      const task = yield* insertTask(ctx, command);
      for (const blocker of command.blockedBy ?? []) {
        yield* addLink(ctx, task, "blocked-by", blocker, null);
      }
      return { slug: task.slug, id: task.id };
    }
    case "task.update": {
      const task = yield* openTask(ctx, command.slug);
      if (command.notes !== undefined && command.appendNotes !== undefined) {
        return yield* refuse("notes-twice", "Give notes or appendNotes, not both.");
      }
      if (command.title !== undefined) yield* checkTitle(command.title);
      if (command.kind !== undefined && command.kind !== task.kind) {
        yield* checkOwnCommand(task.slug, task.kind, "kind");
        yield* checkOwnCommand(task.slug, command.kind, "task.add");
      }
      if (command.kind === "idea" && task.state === "in_flight") {
        return yield* refuse(
          "idea-in-flight",
          `"${task.slug}" is in flight, and an idea never starts. Finish or reopen it first.`,
        );
      }
      yield* ensureProject(ctx, command.project);
      const notes =
        command.notes !== undefined
          ? trimNotes(command.notes)
          : command.appendNotes !== undefined
            ? trimNotes(
                [task.notes, command.appendNotes].filter((part) => part !== "").join("\n\n"),
              )
            : task.notes;
      yield* sql`
        UPDATE tasks SET
          title = ${command.title ?? task.title},
          kind = ${command.kind ?? task.kind},
          project = ${command.project === undefined ? task.project : command.project},
          priority = ${command.priority === undefined ? task.priority : command.priority},
          notes = ${notes}
        WHERE id = ${task.id}
      `;
      if (notes !== task.notes) yield* dropLayoutHints(ctx, task.id);
      return { slug: task.slug, id: task.id };
    }
    case "task.start": {
      const task = yield* openTask(ctx, command.slug);
      if (task.state === "in_flight") {
        return yield* refuse("already-started", `"${task.slug}" is already in flight.`);
      }
      if (task.kind === "idea") {
        return yield* refuse(
          "idea-never-starts",
          `"${task.slug}" is an idea. Change its kind once the user asks for it, then start it.`,
        );
      }
      if ((yield* activeWaits(ctx, task.id)).some((wait) => wait.kind === "parked")) {
        return yield* refuse("parked", `"${task.slug}" is parked. Unpark it before starting it.`);
      }
      yield* sql`
        UPDATE tasks SET state = 'in_flight', rank = ${yield* nextRank(ctx)} WHERE id = ${task.id}
      `;
      return { slug: task.slug, id: task.id };
    }
    case "task.done": {
      const task = yield* openTask(ctx, command.slug);
      yield* checkOwnCommand(task.slug, task.kind, command.type);
      yield* closeTask(ctx, task.id, command.closedOn);
      yield* closeAttemptOfTask(ctx, task.id);
      return { slug: task.slug, id: task.id };
    }
    case "task.reopen": {
      const open = yield* sql`
        SELECT 1 FROM tasks WHERE slug = ${command.slug} AND state != 'done'
      `;
      if (open.length > 0) {
        return yield* refuse("already-open", `"${command.slug}" is already open.`);
      }
      const done = yield* sql<TaskRow>`
        SELECT * FROM tasks WHERE slug = ${command.slug} ORDER BY id DESC LIMIT 1
      `;
      const task = done[0];
      if (task === undefined) {
        return yield* refuse("no-such-task", `There is no task "${command.slug}".`);
      }
      yield* checkOwnCommand(task.slug, task.kind, command.type);
      yield* sql`
        UPDATE tasks
        SET state = 'queued', closed_on = NULL, rank = ${yield* nextRank(ctx)},
            opened_on = ${task.opened_on ?? ctx.today}
        WHERE id = ${task.id}
      `;
      // Reopened, it leaves the place it was imported at and lays out like a task added since.
      yield* sql`DELETE FROM import_layout WHERE task_id = ${task.id}`;
      return { slug: task.slug, id: task.id };
    }
    case "task.remove": {
      const task = yield* openTask(ctx, command.slug);
      yield* checkOwnCommand(task.slug, task.kind, command.type);
      if (yield* hasAttempts(ctx, task.id)) {
        return yield* refuse(
          "had-a-worker",
          `"${task.slug}" has had a worker, so it is not a mistake to take back. Close it with task.done.`,
        );
      }
      const blocked = yield* sql<{ readonly slug: string }>`
        SELECT tasks.slug FROM links JOIN tasks ON tasks.id = links.task_id
        WHERE links.target_id = ${task.id} AND tasks.state != 'done'
      `;
      if (blocked.length > 0) {
        return yield* refuse(
          "others-link-to-it",
          `Open tasks link to "${task.slug}": ${blocked.map((row) => row.slug).join(", ")}. Remove those links first.`,
        );
      }
      yield* sql`DELETE FROM tasks WHERE id = ${task.id}`;
      return { slug: task.slug, id: task.id, removed: task };
    }
    case "task.park": {
      const task = yield* openTask(ctx, command.slug);
      yield* checkOwnCommand(task.slug, task.kind, command.type);
      if (task.kind === "idea") {
        return yield* refuse("idea-never-parks", `"${task.slug}" is an idea; it already waits.`);
      }
      const waits = yield* activeWaits(ctx, task.id);
      if (waits.some((wait) => wait.kind === "parked")) {
        return yield* refuse("already-parked", `"${task.slug}" is already parked.`);
      }
      const other = waits[0];
      if (other !== undefined) {
        return yield* refuse(
          "waits-on-something-else",
          `"${task.slug}" has a "${other.kind}" wait. Clear it first if the task is to be set aside.`,
        );
      }
      yield* sql`
        INSERT INTO waits (task_id, kind, set_at, parked_at, words)
        VALUES (${task.id}, 'parked', ${ctx.at}, ${ctx.at}, ${command.words})
      `;
      // A park has no date: a parked call is no longer put off until a day.
      yield* sql`
        UPDATE decisions SET defer_until = NULL WHERE task_id = ${task.id} AND state = 'open'
      `;
      yield* dropLayoutHints(ctx, task.id);
      return { slug: task.slug, id: task.id };
    }
    case "task.unpark": {
      const task = yield* openTask(ctx, command.slug);
      const cleared = yield* sql`
        UPDATE waits SET cleared_at = ${ctx.at}
        WHERE task_id = ${task.id} AND kind = 'parked' AND cleared_at IS NULL
        RETURNING id
      `;
      if (cleared.length === 0) {
        return yield* refuse("not-parked", `"${task.slug}" is not parked.`);
      }
      // The user raised it today, so a call that comes back is asked as of now.
      yield* sql`
        UPDATE decisions SET asked_at = ${ctx.at} WHERE task_id = ${task.id} AND state = 'open'
      `;
      yield* dropLayoutHints(ctx, task.id);
      return { slug: task.slug, id: task.id };
    }
    case "link.add": {
      const task = yield* openTask(ctx, command.slug);
      yield* addLink(ctx, task, command.kind, command.target, command.reason ?? null);
      return { slug: task.slug, id: task.id };
    }
    case "link.remove": {
      const task = yield* openTask(ctx, command.slug);
      const removed = yield* sql`
        DELETE FROM links
        WHERE task_id = ${task.id} AND kind = ${command.kind} AND target_slug = ${command.target}
        RETURNING id
      `;
      if (removed.length === 0) {
        return yield* refuse(
          "no-such-link",
          `"${task.slug}" has no ${command.kind} link to "${command.target}".`,
        );
      }
      return { slug: task.slug, id: task.id };
    }
    case "wait.set": {
      const task = yield* openTask(ctx, command.slug);
      if (command.kind === "not-before") {
        yield* checkOwnCommand(task.slug, task.kind, command.type);
      }
      const waits = yield* activeWaits(ctx, task.id);
      if (waits.some((wait) => wait.kind === "parked")) {
        return yield* refuse(
          "parked",
          `"${task.slug}" is parked. Unpark it before it waits on anything else.`,
        );
      }
      const kind: WorkWaitKind = command.kind;
      const current = waits.find((wait) => wait.kind === kind);
      if (current === undefined) {
        yield* sql`
          INSERT INTO waits (task_id, kind, reason, until, set_at)
          VALUES (${task.id}, ${kind}, ${command.reason}, ${command.until ?? null}, ${ctx.at})
        `;
      } else {
        yield* sql`
          UPDATE waits SET reason = ${command.reason}, until = ${command.until ?? null}
          WHERE id = ${current.id}
        `;
      }
      yield* dropLayoutHints(ctx, task.id);
      return { slug: task.slug, id: task.id };
    }
    case "wait.clear": {
      const task = yield* openTask(ctx, command.slug);
      const cleared = yield* sql`
        UPDATE waits SET cleared_at = ${ctx.at}
        WHERE task_id = ${task.id} AND kind = ${command.kind} AND cleared_at IS NULL
        RETURNING id
      `;
      if (cleared.length === 0) {
        return yield* refuse("no-such-wait", `"${task.slug}" has no "${command.kind}" wait.`);
      }
      yield* dropLayoutHints(ctx, task.id);
      return { slug: task.slug, id: task.id };
    }
    case "decision.ask": {
      const task = yield* openTask(ctx, command.slug);
      if ((yield* openDecision(ctx, task.id)) !== undefined) {
        return yield* refuse(
          "already-asked",
          `"${task.slug}" already has an open question. Answer or close it before asking another.`,
        );
      }
      if ((yield* activeWaits(ctx, task.id)).some((wait) => wait.kind === "parked")) {
        return yield* refuse(
          "parked",
          `"${task.slug}" is parked. Unpark it before asking the user.`,
        );
      }
      const inserted = yield* sql<{ readonly id: number }>`
        INSERT INTO decisions (
          task_id, state, question, asked_at, origin, status_key, status_key_task,
          new_question, defer_until
        ) VALUES (
          ${task.id}, 'open', ${command.question}, ${ctx.at}, ${command.origin ?? null},
          ${command.statusKey?.key ?? null}, ${command.statusKey?.task ?? null},
          ${command.newQuestion ?? null}, ${command.deferUntil ?? null}
        )
        RETURNING id
      `;
      yield* dropLayoutHints(ctx, task.id);
      return { slug: task.slug, id: task.id, decision: inserted[0]!.id };
    }
    case "decision.putOff": {
      const task = yield* openTask(ctx, command.slug);
      const decision = yield* openDecision(ctx, task.id);
      if (decision === undefined) {
        return yield* refuse("no-open-question", `"${task.slug}" has no open question to put off.`);
      }
      yield* sql`
        UPDATE decisions
        SET defer_until = ${command.until}, put_off_at = ${command.until === null ? null : ctx.at}
        WHERE id = ${decision.id}
      `;
      yield* dropLayoutHints(ctx, task.id);
      return { slug: task.slug, id: task.id, decision: decision.id };
    }
    case "decision.answer": {
      const task = yield* openTask(ctx, command.slug);
      const decision = yield* openDecision(ctx, task.id);
      if (decision === undefined) {
        return yield* refuse("no-open-question", `"${task.slug}" has no open question to answer.`);
      }
      const words = trimNotes(command.words);
      yield* sql`
        UPDATE decisions SET
          state = 'answered', answer_kind = ${command.kind ?? "words"}, answer = ${words},
          selected = ${command.selected ?? null}, answered_at = ${ctx.at},
          digest = ${sha256(words)}, mode = ${command.mode}, recorded_by = ${ctx.meta.door},
          question = ${command.questionAsked ?? decision.question}, defer_until = NULL
        WHERE id = ${decision.id}
      `;
      yield* dropLayoutHints(ctx, task.id);
      return { slug: task.slug, id: task.id, decision: decision.id, digest: sha256(words) };
    }
    case "decision.close": {
      const task = yield* openTask(ctx, command.slug);
      const decision = yield* openDecision(ctx, task.id);
      if (decision === undefined) {
        return yield* refuse("no-open-question", `"${task.slug}" has no open question to close.`);
      }
      yield* sql`
        UPDATE decisions SET state = 'closed', closed_at = ${ctx.at}, defer_until = NULL
        WHERE id = ${decision.id}
      `;
      yield* dropLayoutHints(ctx, task.id);
      return { slug: task.slug, id: task.id, decision: decision.id };
    }
    case "request.open": {
      if (command.kind === "report") {
        return yield* refuse(
          "report-from-worker",
          "A report request opens when a worker reports; send report.import for a status line.",
        );
      }
      const timed = command.kind === "promise" || command.kind === "follow-up";
      if (command.due !== undefined && !timed) {
        return yield* refuse("due-not-for-kind", "Only a promise or a follow-up has a due time.");
      }
      if (command.kind === "follow-up" && command.due === undefined) {
        return yield* refuse("follow-up-needs-due", "A follow-up needs its due time, `due`.");
      }
      const task = command.slug === undefined ? undefined : yield* resolveSlug(sql, command.slug);
      const existing = yield* sql<{ readonly id: number; readonly due_at: string | null }>`
        SELECT id, due_at FROM requests
        WHERE kind = ${command.kind} AND key = ${command.key} AND resolved_at IS NULL
      `;
      const open = existing[0];
      if (open !== undefined) {
        if (command.due !== undefined && command.due !== open.due_at) {
          return yield* refuse(
            "request-open-differs",
            `Request ${open.id} "${command.key}" is open, due ${open.due_at ?? "at no time"}. Resolve it before opening it again with another due time.`,
          );
        }
        return { id: open.id, opened: false };
      }
      const inserted = yield* sql<{ readonly id: number }>`
        INSERT INTO requests (kind, key, task_id, detail, opened_at, due_at)
        VALUES (
          ${command.kind}, ${command.key}, ${task?.id ?? null}, ${command.detail}, ${ctx.at},
          ${command.due ?? null}
        )
        RETURNING id
      `;
      return { id: inserted[0]!.id, opened: true };
    }
    case "request.resolve": {
      const resolved = yield* sql`
        UPDATE requests SET resolved_at = ${ctx.at}, resolution = ${command.resolution}
        WHERE id = ${command.id} AND resolved_at IS NULL
        RETURNING id
      `;
      if (resolved.length === 0) {
        return yield* refuse("no-open-request", `There is no open request ${command.id}.`);
      }
      return { id: command.id };
    }
    case "record.import":
      return yield* importBacklog(ctx, command);
    case "record.check": {
      const findings = yield* findViolations(sql, ctx.day);
      const open = yield* sql<{ readonly id: number; readonly key: string }>`
        SELECT id, key FROM requests WHERE kind = 'invariant' AND resolved_at IS NULL
      `;
      const found = new Set(findings.map((finding) => finding.key));
      const known = new Set(open.map((row) => row.key));
      let opened = 0;
      for (const finding of findings) {
        if (known.has(finding.key)) continue;
        opened++;
        yield* sql`
          INSERT INTO requests (kind, key, task_id, detail, opened_at)
          VALUES ('invariant', ${finding.key}, ${finding.taskId}, ${finding.detail}, ${ctx.at})
        `;
      }
      const cleared = open.filter((row) => isRuleKey(row.key) && !found.has(row.key));
      for (const row of cleared) {
        yield* sql`
          UPDATE requests SET resolved_at = ${ctx.at}, resolution = 'no longer found'
          WHERE id = ${row.id}
        `;
      }
      return { findings: findings.length, opened, cleared: cleared.length };
    }
    case "experiment.start":
    case "experiment.change":
    case "experiment.end":
    case "review.add":
    case "review.run":
    case "review.move":
    case "review.end":
      return yield* applyExperimentCommand(ctx, command);
    case "agent.register":
    case "agent.retire":
    case "attempt.open":
    case "attempt.bind":
    case "attempt.close":
    case "attempt.adopt":
    case "attempt.lost":
    case "restart.record":
      return yield* applyAttemptCommand(ctx, command);
    case "seat.session":
    case "request.claim":
    case "request.fall-due":
      return yield* applySeatCommand(ctx, command);
    case "report.add":
    case "report.import":
    case "attempt.observe":
    case "attempt.lapse":
      return yield* applyReportCommand(ctx, command);
  }
});

/**
 * What an event keeps of a command: all of it in the schema's field order, so a repeat compares
 * equal whichever door built it, except an import's two whole files.
 */
const eventPayload = (command: WorkCommand) =>
  encodeJson(
    command.type === "record.import"
      ? {
          type: command.type,
          backlogSha256: sha256(command.backlog),
          archiveSha256: sha256(command.archive),
          replace: command.replace ?? false,
          allowLoss: command.allowLoss ?? false,
        }
      : command,
  ).pipe(Effect.orDie);

/**
 * Runs one command in one transaction and appends its event. A request id seen before returns
 * the first result, so a caller that cannot tell whether a command landed may send it again.
 * Every door's input is checked here, so anything off the closed list is refused by name.
 */
export const execute = Effect.fn("WorkEngine.execute")(function* (
  input: unknown,
  meta: CommandMeta,
): Effect.fn.Return<
  CommandResult,
  WorkRefused | SqlError.SqlError,
  SqlClient.SqlClient | DateTime.CurrentTimeZone
> {
  const command = yield* decodeCommand(input).pipe(
    Effect.catchTags({
      SchemaError: (error) =>
        refuse("not-a-command", `That is not a command the record knows: ${error.message}`),
    }),
  );
  if (!doorAllows(meta.door, command.type)) {
    return yield* refuse(
      "door-closed",
      `"${command.type}" is not open to the ${meta.door} door. Run it with \`t3 work\`.`,
    );
  }
  const sql = yield* SqlClient.SqlClient;
  const now = yield* DateTime.nowInCurrentZone;
  const ctx: CommandContext = {
    sql,
    meta,
    at: instantText(DateTime.toEpochMillis(now)),
    today: DateTime.formatIsoDate(now),
    day: scheduleDay(now),
  };
  return yield* sql.withTransaction(
    Effect.gen(function* () {
      const payload = yield* eventPayload(command);
      const prior = yield* sql<EventRow>`
        SELECT * FROM events WHERE request_id = ${meta.requestId}
      `;
      if (prior[0] !== undefined) {
        if (prior[0].payload !== payload) {
          return yield* refuse(
            "request-id-reused",
            `Request id "${meta.requestId}" already ran a different "${prior[0].command}". Use a new id.`,
          );
        }
        const first = yield* decodeJson(prior[0].result).pipe(Effect.orDie);
        return { ...(first as CommandResult), replayed: true };
      }
      const result = yield* apply(ctx, command);
      const stored = yield* encodeJson(result).pipe(Effect.orDie);
      yield* sql`
        INSERT INTO events (at, door, actor, request_id, command, payload, result)
        VALUES (
          ${ctx.at}, ${meta.door}, ${meta.actor}, ${meta.requestId}, ${command.type},
          ${payload}, ${stored}
        )
      `;
      return result;
    }),
  );
});
