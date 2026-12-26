import { LIVE_WORKER_BANDS } from "@/data/live-worker-bands";
import { env } from "@/env";

/**
 * Data builders for the live API lane (`e2e/tests/live/api/`).
 *
 * Deliberately separate from `@/data/factories`, which builds API-*shaped* objects for
 * stubbing with stable sequential ids so a mocked trace reads the same every run. These
 * builders create real rows in a real, possibly-persistent database instead, where that
 * property is exactly wrong: every value below is run-unique so a rerun against a dev
 * database that was never reset cannot collide with yesterday's leftover rows — which
 * matters most for `AcademicSession`/`Term`, since neither has a destroy endpoint
 * (`AcademicSessionViewSet`'s own docstring: a session is closed, never deleted, to keep
 * history addressable), so old rows are never cleaned up between runs.
 */

/** Compact, effectively-collision-free per-call tag — no dependency on a test's worker index. */
export function uniqueTag(): string {
  return `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;
}

function isoDate(date: Date): string {
  return date.toISOString().slice(0, 10);
}

export function buildLiveCampus(overrides: Partial<{ name: string; code: string }> = {}) {
  const tag = uniqueTag();
  return {
    name: `E2E Campus ${tag}`,
    code: `E2E${tag}`.slice(0, 20),
    is_active: true,
    ...overrides,
  };
}

export function buildLiveDepartment(overrides: Partial<{ name: string; code: string }> = {}) {
  const tag = uniqueTag();
  return {
    name: `E2E Department ${tag}`,
    code: `E2E${tag}`.slice(0, 20),
    is_active: true,
    ...overrides,
  };
}

export function buildLiveClass(overrides: Partial<{ name: string; level: number }> = {}) {
  const tag = uniqueTag();
  return {
    name: `E2E Class ${tag}`,
    // `level` is unique per tenant (the promotion ladder) and a Postgres SMALLINT column
    // (max 32767 — confirmed against the real API, which rejected an earlier version of
    // this range with "Ensure this value is less than or equal to 32767") — well clear of
    // both that ceiling and the seeded baseline class (level 1).
    level: 100 + Math.floor(Math.random() * 30_000),
    is_active: true,
    ...overrides,
  };
}

export function buildLiveSection(
  overrides: Partial<{ name: string; capacity: number | null }> = {},
) {
  const tag = uniqueTag();
  return {
    name: `E2E-${tag}`.slice(0, 30),
    capacity: 30,
    is_active: true,
    ...overrides,
  };
}

export function buildLiveSubject(overrides: Partial<{ name: string; code: string }> = {}) {
  const tag = uniqueTag();
  return {
    name: `E2E Subject ${tag}`,
    code: `E2E${tag}`.slice(0, 20),
    is_active: true,
    ...overrides,
  };
}

/**
 * An exam in `academicSessionId`, naming no grading scale and no dates: it grades against the
 * tenant default (the seeded `E2E_GRADING_SCALE_NAME`), and a dated exam would have to fall
 * inside the session's far-future window.
 */
export function buildLiveExam(
  academicSessionId: string,
  overrides: Partial<{ name: string; exam_type: string }> = {},
) {
  const tag = uniqueTag();
  return {
    academic_session_id: academicSessionId,
    name: `E2E Exam ${tag}`,
    exam_type: "midterm",
    ...overrides,
  };
}

export function buildLiveRoom(
  overrides: Partial<{ name: string; code: string; room_type: string; capacity: number }> = {},
) {
  const tag = uniqueTag();
  return {
    name: `E2E Room ${tag}`,
    code: `E2E${tag}`.slice(0, 20),
    room_type: "classroom",
    // Comfortably above any section this suite builds, so `room_over_capacity` — the
    // one soft finding a room can produce — never fires for a reason a spec did not ask
    // for. `RoomSerializer.validate_capacity` refuses anything below 1.
    capacity: 40,
    is_active: true,
    ...overrides,
  };
}

/**
 * A period on the caller's *own* campus, in the evening.
 *
 * The evening window is the load-bearing part. `assert_period_does_not_overlap` compares
 * a new period against the campus's own rows **and** every tenant-wide one, and
 * `seed_e2e_data` seeds the bell schedule tenant-wide across 08:00-11:20 — so a morning
 * fixture here would be refused with a 422 that has nothing to do with the spec.
 *
 * `index` separates two periods created on the *same* campus within one test: the
 * sequence is unique per (campus, sequence) and the times must not overlap each other
 * either. Across tests it does not need to vary, because every test builds its own
 * run-unique campus.
 */
export function buildLivePeriod(
  index = 0,
  overrides: Partial<{ name: string; sequence: number; is_break: boolean }> = {},
) {
  const tag = uniqueTag();
  const startHour = 18 + index;
  return {
    name: `E2E Period ${tag}`,
    // Well clear of the seeded schedule's 1-5 so a spec reading the bell schedule back
    // can tell the two apart by sequence alone.
    sequence: 90 + index,
    start_time: `${String(startHour).padStart(2, "0")}:00:00`,
    end_time: `${String(startHour).padStart(2, "0")}:45:00`,
    is_break: false,
    ...overrides,
  };
}

export function buildLiveHouse(overrides: Partial<{ name: string; code: string }> = {}) {
  const tag = uniqueTag();
  return {
    name: `E2E House ${tag}`,
    code: `E2E${tag}`.slice(0, 20),
    is_active: true,
    ...overrides,
  };
}

/**
 * A student the promotion lane can enroll and then promote.
 *
 * `last_name` carries the unique tag, not `first_name`: `services.assert_not_duplicate`
 * rejects an exact first-name + last-name + date-of-birth match (student-management §11),
 * so a fixed name would make the *second* run of any promotion spec fail as a duplicate
 * admission rather than for anything to do with promotion.
 */
export function buildLiveStudent(overrides: Partial<{ first_name: string }> = {}) {
  const tag = uniqueTag();
  return {
    first_name: "E2E",
    last_name: `Rollover ${tag}`,
    date_of_birth: "2015-05-05",
    gender: "unspecified",
    admission_date: "2026-01-01",
    ...overrides,
  };
}

/**
 * A teaching staff member on `campusId`. Cover is offered and accepted only from the slot's
 * own campus, and the seeded teachers sit on the seeded campus, not a spec's fresh one.
 */
export function buildLiveTeacher(campusId: string) {
  const tag = uniqueTag();
  return {
    first_name: "E2E",
    last_name: `Cover ${tag}`,
    staff_type: "teaching",
    campus_id: campusId,
    joining_date: "2026-01-01",
    phone: "+920000000000",
  };
}

/** A guardian — `enroll_student` refuses a student with no guardian link (§11). */
export function buildLiveGuardian() {
  const tag = uniqueTag();
  return {
    first_name: "E2E",
    last_name: `Guardian ${tag}`,
    phone: "+15551234567",
  };
}

/** An emergency contact — the other half of `assert_enrollment_prerequisites`. */
export function buildLiveEmergencyContact() {
  const tag = uniqueTag();
  return {
    name: `E2E Contact ${tag}`,
    relationship: "Mother",
    phone: "+15551234567",
  };
}

/**
 * A date window far enough from the seeded baseline session (roughly the current year)
 * to trivially avoid `assert_no_session_overlap` without reading the baseline's own dates
 * — and far enough from *every other call's* window, in this run or an earlier one, to
 * avoid colliding with it either. `AcademicSession` has no destroy endpoint
 * (`AcademicSessionViewSet`'s own docstring), so every prior run's rows are still there
 * for a new run to collide with; there is no server-side "is this window free?" check to
 * ask instead, so this leans on a wide enough spread that a real collision is negligible.
 *
 * Three versions have been too narrow against the real API (not assumed). A single random
 * day offset within one future year let two 364-day windows in a run overlap. A fix based on
 * the current second was only a few hundred days apart for reruns minutes apart. And a wide
 * random spread, shared by every worker, is a birthday problem: `sequence` is per process, so
 * with two workers and dozens of sessions a run, two windows overlapped (`Dates overlap
 * academic session`, `attendance-staff-reports`). Each worker now draws from its own band of
 * dates (`TEST_PARALLEL_INDEX`), so workers can't collide with each other, and `sequence`
 * steps (800 days) keep one worker's calls apart. Two cases can still land on one, both within
 * a worker's own band: a rerun against a database that kept an earlier run's sessions, and a
 * worker restarted after a failed test, which redraws its start in the same band.
 */
let sequence = 0;
/** Days in one worker's band: four bands end before year 9999, the API's last valid date. */
const WORKER_BAND_DAYS = 700_000;
/** The random part of a worker's start, well inside its band for ~500 sessions of 800 days. */
const BAND_RANDOM_DAYS = 300_000;

// A worker past the last band would share one; the config's cap is only a default (`--workers`
// overrides it), so the bands enforce it here. Only in a live run: without one, the run's own
// configuration error is the one worth seeing first.
if (env.LIVE_RUN && env.WORKER_INDEX >= LIVE_WORKER_BANDS) {
  throw new Error(
    `Live specs need at most ${String(LIVE_WORKER_BANDS)} workers (one date band each); ` +
      `this is worker ${String(env.WORKER_INDEX)}. Run with --workers=${String(LIVE_WORKER_BANDS)} or fewer.`,
  );
}

// Drawn once per process: a fresh draw per call would put a worker's own sessions at random
// spots in its band again, and they'd overlap (the birthday problem this band exists to avoid).
const bandStartDays =
  3650 + env.WORKER_INDEX * WORKER_BAND_DAYS + Math.floor(Math.random() * BAND_RANDOM_DAYS);

export function farFutureSessionWindow(): { start_date: string; end_date: string } {
  sequence += 1;
  const baseDays = bandStartDays + sequence * 800;
  const start = new Date();
  start.setDate(start.getDate() + baseDays);
  const end = new Date(start);
  end.setDate(end.getDate() + 364);
  return { start_date: isoDate(start), end_date: isoDate(end) };
}

export function buildLiveAcademicSession(
  overrides: Partial<{ name: string; start_date: string; end_date: string }> = {},
) {
  const tag = uniqueTag();
  return {
    name: `E2E Session ${tag}`,
    ...farFutureSessionWindow(),
    ...overrides,
  };
}

/**
 * A term covering exactly `session`'s window — `session_completeness_errors` requires the
 * first/last term to fully cover the session's start/end dates, so a one-term calendar must
 * match them exactly rather than nest strictly inside.
 */
export function buildLiveTerm(
  session: { start_date: string; end_date: string },
  overrides: Partial<{ name: string; sequence: number }> = {},
) {
  const tag = uniqueTag();
  return {
    name: `E2E Term ${tag}`,
    sequence: 1,
    start_date: session.start_date,
    end_date: session.end_date,
    ...overrides,
  };
}

/**
 * A guardian's thread about their child. The subject is run-unique because the delivery
 * log is searched by it: push rows carry the rendered subject, and nothing else on them
 * names the thread.
 */
export function buildLiveThread(studentId: string) {
  const tag = uniqueTag();
  return {
    subject: `E2E thread ${tag}`,
    thread_type: "guardian_school",
    student_id: studentId,
    body: `Is the field trip still on? (${tag})`,
  };
}

/** An emergency broadcast's message, run-unique so its delivery rows can be found by body. */
export function buildLiveBroadcastMessage(): string {
  return `E2E drill ${uniqueTag()}: school closes at noon.`;
}

/** A draft announcement; the run-unique title is what a search finds it (or not) by. */
export function buildLiveAnnouncement() {
  const tag = uniqueTag();
  return { title: `E2E announcement ${tag}`, body: `Sports day is on Friday. (${tag})` };
}

/** A draft notice; the caller supplies its audience. */
export function buildLiveNotice() {
  const tag = uniqueTag();
  return { title: `E2E notice ${tag}`, body: `Final exams begin next month. (${tag})` };
}

/** A tuition fee head posting to `ledgerAccountId` (the seeded 4000 fee income account). */
export function buildLiveFeeHead(ledgerAccountId: string) {
  const tag = uniqueTag();
  return {
    name: `E2E Tuition ${tag}`,
    code: `E2E-TUI-${tag}`.toUpperCase(),
    category: "tuition",
    ledger_account: ledgerAccountId,
  };
}

/** A fee structure pricing one class for one session. */
export function buildLiveFeeStructure(sessionId: string, classId: string) {
  const tag = uniqueTag();
  return {
    name: `E2E Fees ${tag}`,
    academic_session: sessionId,
    school_class: classId,
  };
}

/** A catalogue title; its copies are added on their own. */
export function buildLiveBookTitle() {
  return { title: `E2E Book ${uniqueTag()}`, authors: "E2E Author" };
}
