import { type MockUser, uuid } from "@/data/factories";
import { fail, harnessError, ok, type MockResponse } from "../envelope";
import { cursorPageOf } from "../list";
import type { MockModule } from "../router";
import { isDecision, isTrue, ordered, PERMISSION_DENIED } from "./attendance-approvals";
import { colonAction, hasWideScope } from "./attendance-mock-utils";
import {
  asTime,
  type BulkMarkBody,
  type BulkMarkEntry,
  onLeaveRefusal,
  refusal,
  registerRefusal,
} from "./attendance-register";
import {
  type AttendanceRegisterStore,
  type LateRegisterRecord,
  type RegisterSection,
  shiftIsoDate,
  todayUtc,
} from "./attendance-register-store";

/** The sentences `apps/api/apps/attendance/late_registers.py` sends, copied verbatim (L5). */
export const LATE_REGISTER_MESSAGES = {
  dayStillOpen: "This day is still open; submit the register instead.",
  alreadyWaiting: "This register is already waiting for approval.",
  alreadyMarked:
    "Some of these students already have a record for this day. Reload the register; a saved " +
    "record is changed through a correction request.",
  markedSinceSent:
    "Some of these students were marked after this register was sent. Reject it so it can be " +
    "sent again.",
  ownRegister: "Someone else must decide a register you sent (§11).",
  decided: (status: string) => `This register was already ${status}.`,
} as const;

const CREATED_AT = "2026-10-20T08:00:00Z";

/** `LateRegisterSerializer`'s `counts`. */
function countsOf(entries: readonly { status: string }[]): LateRegisterRecord["counts"] {
  const count = (status: string) => entries.filter((entry) => entry.status === status).length;
  return {
    present: count("present"),
    absent: count("absent"),
    late: count("late"),
    half_day: count("half_day"),
    excused: count("excused"),
  };
}

/** A pending request from another user; `counts` follow its entries. */
export function buildLateRegister(
  overrides: Partial<Omit<LateRegisterRecord, "counts">> = {},
): LateRegisterRecord {
  const entries = overrides.entries ?? [];
  return {
    id: uuid(),
    section_id: uuid(),
    section_name: "A",
    class_name: "Grade 5",
    period_id: null,
    period_name: null,
    academic_session_id: uuid(),
    attendance_date: shiftIsoDate(todayUtc(), -3),
    reason: "The class teacher was away.",
    status: "pending",
    requested_by: uuid(),
    requested_by_name: "Imran Siddiqui",
    reviewed_by: null,
    reviewed_by_name: null,
    reviewed_at: null,
    review_note: null,
    created_at: CREATED_AT,
    updated_at: CREATED_AT,
    ...overrides,
    counts: countsOf(entries),
    entries,
  };
}

/** The list's and the actions' shape: the register without its students. */
function summary({ entries: _entries, ...row }: LateRegisterRecord) {
  return structuredClone(row);
}

/**
 * `/late-registers` over the register's own store, for the caller `user`: the list and detail,
 * sending one, `:approve`, `:reject` and the sender's `:cancel`.
 *
 * Each route checks its key (403), then the record scope (404), then the service's rules in its
 * order: a register `:bulk-mark` would refuse, a student already marked (409), a day still open
 * (422), one already waiting (409); a decision on one already decided (409), then on the caller's
 * own (422). A caller reads their own requests, and every one under a wide approve scope.
 */
export function lateRegistersModule(store: AttendanceRegisterStore, user: MockUser): MockModule {
  const canCreate = user.permissions.includes("attendance.correction.create");
  const canApprove = user.permissions.includes("attendance.correction.approve");
  const forbidden = (): MockResponse => fail(403, PERMISSION_DENIED);
  const approvable = () => (canApprove && hasWideScope(user) ? store.lateRegisters : []);
  const own = () => store.lateRegisters.filter((row) => row.requested_by === user.id);
  const visible = () => (approvable().length > 0 ? store.lateRegisters : own());

  /** The checks sending and approving share; a saved row is never overwritten. */
  function cannotBeWritten(
    section: RegisterSection,
    marks: Parameters<typeof registerRefusal>[2],
    alreadyMarked: string,
  ): MockResponse | undefined {
    const refused = registerRefusal(store, section, marks) ?? onLeaveRefusal(store, marks);
    if (refused) return refused;
    const { date, periodId, entries } = marks;
    return entries.some((entry) => store.find(entry.student_id, date, periodId))
      ? fail(409, alreadyMarked)
      : undefined;
  }

  return (api) => {
    api.get("/late-registers", (request) => {
      if (!canCreate && !canApprove) return forbidden();
      const params = request.searchParams;
      const mine = params.get("mine");
      const rows = visible()
        .filter(
          (row) =>
            (!params.get("status") || row.status === params.get("status")) &&
            (mine === null || isTrue(mine) === (row.requested_by === user.id)),
        )
        .map(summary);
      return cursorPageOf(ordered(rows, params.get("ordering")), params);
    });

    api.get("/late-registers/:id", (request) => {
      if (!canCreate && !canApprove) return forbidden();
      const row = visible().find((candidate) => candidate.id === request.params["id"]);
      return row ? ok(structuredClone(row)) : fail(404, "Not found.");
    });

    api.post("/late-registers", (request) => {
      if (!canCreate) return forbidden();
      const body = (request.json() as (BulkMarkBody & { reason?: string }) | null) ?? {};
      const section = store.sections.find((s) => s.id === body.section_id);
      if (!section) return fail(404, "Not found.");
      const date = body.attendance_date ?? "";
      const periodId = body.period_id ?? null;
      const entries = body.entries ?? [];
      const refused = cannotBeWritten(
        section,
        { date, periodId, entries },
        LATE_REGISTER_MESSAGES.alreadyMarked,
      );
      if (refused) return refused;
      if (date >= store.lockCutoff()) {
        return refusal("attendance_date", LATE_REGISTER_MESSAGES.dayStillOpen);
      }
      if (store.waitingLateRegister(section.id, date, periodId)) {
        return fail(409, LATE_REGISTER_MESSAGES.alreadyWaiting);
      }

      const now = new Date().toISOString();
      const sent = buildLateRegister({
        section_id: section.id,
        section_name: section.name,
        class_name: section.className,
        period_id: periodId,
        academic_session_id: store.session.id,
        attendance_date: date,
        reason: body.reason?.trim() ?? "",
        requested_by: user.id,
        requested_by_name: user.full_name,
        entries: entries.map((entry) => detailEntry(section, entry)),
        created_at: now,
        updated_at: now,
      });
      store.lateRegisters.push(sent);
      return ok(summary(sent), { status: 201, meta: { message: "Register sent for approval." } });
    });

    api.post("/late-registers/:lateAction", (request) => {
      const { id, action } = colonAction(request.params["lateAction"]);
      const now = new Date().toISOString();

      if (action === "cancel") {
        if (!canCreate) return forbidden();
        const row = own().find((candidate) => candidate.id === id);
        if (!row) return fail(404, "Not found.");
        if (row.status !== "pending") return fail(409, LATE_REGISTER_MESSAGES.decided(row.status));
        Object.assign(row, { status: "cancelled", updated_at: now });
        return ok(summary(row), { meta: { message: "Request withdrawn." } });
      }

      if (!isDecision(action)) return harnessError(`No mock for late register :${action ?? ""}`);
      if (!canApprove) return forbidden();
      const row = approvable().find((candidate) => candidate.id === id);
      if (!row) return fail(404, "Not found.");
      if (row.status !== "pending") return fail(409, LATE_REGISTER_MESSAGES.decided(row.status));
      if (row.requested_by === user.id) {
        return refusal("reviewed_by", LATE_REGISTER_MESSAGES.ownRegister);
      }
      if (action === "approve") {
        const section = store.sections.find((s) => s.id === row.section_id);
        if (!section) return harnessError(`No section ${row.section_id} in the register store`);
        const refused = cannotBeWritten(
          section,
          { date: row.attendance_date, periodId: row.period_id, entries: row.entries.map(toMark) },
          LATE_REGISTER_MESSAGES.markedSinceSent,
        );
        if (refused) return refused;
        for (const entry of row.entries) {
          const student = section.students.find((s) => s.id === entry.student_id);
          if (!student) continue;
          store.records.push(
            store.recordFor(section, student, row.attendance_date, {
              period_id: row.period_id,
              status: entry.status,
              check_in_time: entry.check_in_time,
              check_out_time: entry.check_out_time,
              remarks: entry.remarks,
              marked_by: row.requested_by,
            }),
          );
        }
      }
      const body = (request.json() as { review_note?: string } | null) ?? {};
      Object.assign(row, {
        status: action === "approve" ? "approved" : "rejected",
        reviewed_by: user.id,
        reviewed_by_name: user.full_name,
        reviewed_at: now,
        review_note: body.review_note ?? null,
        updated_at: now,
      });
      const message = action === "approve" ? "Register saved." : "Register rejected.";
      return ok(summary(row), { meta: { message } });
    });
  };
}

/** A sent mark as the detail returns it, with the student's name and number. */
function detailEntry(
  section: RegisterSection,
  entry: BulkMarkEntry,
): LateRegisterRecord["entries"][number] {
  const student = section.students.find((s) => s.id === entry.student_id);
  return {
    student_id: entry.student_id,
    student_name: student?.name ?? null,
    admission_number: student?.admissionNumber ?? null,
    status: entry.status,
    check_in_time: asTime(entry.check_in_time),
    check_out_time: asTime(entry.check_out_time),
    remarks: entry.remarks ?? null,
  };
}

/** A stored mark as `:bulk-mark`'s checks read one. */
function toMark({ student_id, status }: LateRegisterRecord["entries"][number]): BulkMarkEntry {
  return { student_id, status };
}
