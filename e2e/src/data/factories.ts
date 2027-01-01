import type { AuthenticatedUser, LoginResponse, PermissionKey, Role } from "@schoolhub/types";

/**
 * Deterministic builders for API-shaped test data.
 *
 * Every factory takes an overrides object and returns a complete, valid object, so a
 * test states only the field it cares about. Ids are stable rather than random — even
 * the UUID-shaped ones (`uuid`, `ORG_IDS`) — so a failing trace reads the same on every run.
 */

let sequence = 0;
/** Stable-per-run id, unique within a worker. */
export function id(prefix: string): string {
  sequence += 1;
  return `${prefix}-${String(sequence).padStart(4, "0")}`;
}

/**
 * Stable-per-run UUID-shaped id, unique within a worker, for the school-structure records
 * (campus, house, academic session, class, section) whose ids the dashboard reads back from
 * its own URL: a directory filter accepts only a UUID there and drops anything else
 * (`isUuid`, apps/dashboard/src/lib/helpers.ts). Shares `id`'s sequence, so the two never
 * collide, and is just as deterministic.
 */
export function uuid(): string {
  sequence += 1;
  return `00000000-0000-4000-8000-${String(sequence).padStart(12, "0")}`;
}

/**
 * Fixed ids for the school-structure records specs name directly. UUID-shaped for the same
 * reason as `uuid`; a different fourth group (`a000`), so they never meet a generated one.
 */
export const ORG_IDS = {
  mainCampus: "00000000-0000-4000-a000-000000000001",
  northCampus: "00000000-0000-4000-a000-000000000002",
  grade1: "00000000-0000-4000-a000-000000000011",
  sectionA: "00000000-0000-4000-a000-000000000021",
  sectionB: "00000000-0000-4000-a000-000000000022",
  currentSession: "00000000-0000-4000-a000-000000000031",
} as const;

export function buildRole(overrides: Partial<Role> = {}): Role {
  return {
    id: id("role"),
    slug: "school_admin",
    name: "School Admin",
    is_custom: false,
    scope: "all",
    ...overrides,
  };
}

/** A signed-in user as the mocks keep them: with each role's scope, which `/auth/me` leaves out. */
export interface MockUser extends Omit<AuthenticatedUser, "roles"> {
  roles: Role[];
}

/** The user as the API serializes them: `roles` is a list of slugs. */
export function toApiUser(user: MockUser): AuthenticatedUser {
  return { ...user, roles: user.roles.map((role) => role.slug) };
}

/** The tenant every built user belongs to. */
export const DEFAULT_TENANT_ID = "tenant-e2e";

/**
 * Permissions a school admin holds.
 *
 * `canAccessModule` shows a nav entry when the user holds *any* key prefixed with that
 * module (apps/dashboard/src/lib/permissions.ts), and `NAV_ITEMS` keys off `students`,
 * `staff`, `fees`, … — so this deliberately grants some of those modules and not others.
 * A set covering every module (or none of them) would make a filtering assertion vacuous.
 */
export const SCHOOL_ADMIN_PERMISSIONS: PermissionKey[] = [
  "school_organization.campus.view",
  "school_organization.campus.create",
  "school_organization.campus.update",
  "school_organization.class.view",
  "students.student.view",
  "staff.staff.view",
];

/**
 * The four keys the curriculum screen reads (academics.md §4), kept apart from
 * `SCHOOL_ADMIN_PERMISSIONS` so a spec that wants the Academics sidebar group (or its
 * absence) opts in, and the default admin still has none.
 */
export const ACADEMICS_CURRICULUM_PERMISSIONS: PermissionKey[] = [
  "academics.curriculum.view",
  "academics.curriculum.create",
  "academics.curriculum.update",
  "academics.curriculum.delete",
];

/**
 * The four keys the teacher-allocation screen reads (academics.md §4), kept apart from
 * `SCHOOL_ADMIN_PERMISSIONS` for the same reason as `ACADEMICS_CURRICULUM_PERMISSIONS`.
 */
export const ACADEMICS_ALLOCATION_PERMISSIONS: PermissionKey[] = [
  "academics.teacher-allocation.view",
  "academics.teacher-allocation.create",
  "academics.teacher-allocation.update",
  "academics.teacher-allocation.delete",
];

/**
 * Every key the promotion screens read (academics.md §4), kept apart from
 * `SCHOOL_ADMIN_PERMISSIONS` for the same reason as `ACADEMICS_CURRICULUM_PERMISSIONS`. All of
 * them are a `school_owner`'s set; a spec for a narrower role (an approver, who may not edit)
 * picks the keys it needs.
 */
export const ACADEMICS_PROMOTION_PERMISSIONS: PermissionKey[] = [
  "academics.promotion.view",
  "academics.promotion.create",
  "academics.promotion.update",
  "academics.promotion.approve",
  "academics.promotion.execute",
];

/**
 * The keys the timetable setup screens (periods, rooms) read (timetable.md §4): a
 * `school_admin`'s set, kept apart from `SCHOOL_ADMIN_PERMISSIONS` so the default admin has no
 * Timetable sidebar group unless a spec opts in.
 */
export const TIMETABLE_SETUP_PERMISSIONS: PermissionKey[] = [
  "timetable.timetable.view",
  "timetable.period.create",
  "timetable.period.update",
  "timetable.period.delete",
  "timetable.room.create",
  "timetable.room.update",
  "timetable.room.delete",
];

/**
 * The `school.*` keys `school_admin` holds for every School module section
 * (`apps/school_organization/permissions.py`: `CONFIG_MANAGERS`, `OWNER_ADMIN`,
 * `ACADEMIC_MANAGERS` and the session keys, which `school_admin` holds all of), kept apart from
 * `SCHOOL_ADMIN_PERMISSIONS` so the default admin has no School sidebar group unless a spec
 * opts in.
 */
export const SCHOOL_SETUP_PERMISSIONS: PermissionKey[] = [
  "school.settings.view",
  "school.settings.update",
  "school.campus.view",
  "school.campus.create",
  "school.campus.update",
  "school.campus.delete",
  "school.academic-session.view",
  "school.academic-session.create",
  "school.academic-session.update",
  "school.academic-session.activate",
  "school.academic-session.close",
  "school.class.view",
  "school.class.create",
  "school.class.update",
  "school.class.delete",
  "school.section.view",
  "school.section.create",
  "school.section.update",
  "school.section.delete",
  "school.subject.view",
  "school.subject.create",
  "school.subject.update",
  "school.subject.delete",
  "school.department.view",
  "school.department.create",
  "school.department.update",
  "school.department.delete",
  "school.house.view",
  "school.house.create",
  "school.house.update",
  "school.house.delete",
];

/**
 * The keys the week grid reads and writes (timetable.md §4): a `school_admin`'s set, plus the
 * academics reads its cell form uses (every staff role holds those).
 */
export const TIMETABLE_GRID_PERMISSIONS: PermissionKey[] = [
  "timetable.timetable.view",
  "timetable.slot.view",
  "timetable.slot.create",
  "timetable.slot.update",
  "timetable.slot.delete",
  "timetable.timetable.publish",
  "academics.curriculum.view",
  "academics.teacher-allocation.view",
  "staff.staff.view",
];

/** The cover keys (timetable.md §4): proposing it and deciding on it. */
export const TIMETABLE_COVER_PERMISSIONS: PermissionKey[] = [
  "timetable.timetable.view",
  "timetable.slot.view",
  "timetable.substitution.create",
  "timetable.substitution.approve",
  "staff.staff.view",
];

/**
 * A teacher at the register (attendance.md §4): marking, reading records, asking for a locked
 * row's correction, and the class and section reads the register's pickers make.
 */
export const ATTENDANCE_MARKER_PERMISSIONS: PermissionKey[] = [
  "attendance.student-attendance.mark",
  "attendance.student-attendance.view",
  "attendance.correction.create",
  "school.class.view",
  "school.section.view",
];

/** A reader of attendance records who may not mark: the Records tab and no Register tab. */
export const ATTENDANCE_VIEWER_PERMISSIONS: PermissionKey[] = [
  "attendance.student-attendance.view",
  "school.class.view",
  "school.section.view",
];

/** The Settings tab: reading the school's settings and changing them. */
export const ATTENDANCE_SETTINGS_PERMISSIONS: PermissionKey[] = [
  "attendance.student-attendance.view",
  "school.settings.view",
  "school.settings.update",
];

/** A correction approver (attendance.md §4: `principal`, `vice_principal`, `school_admin`). */
export const ATTENDANCE_CORRECTION_APPROVER_PERMISSIONS: PermissionKey[] = [
  "attendance.correction.approve",
  "attendance.student-attendance.view",
];

/**
 * A leave approver (attendance.md §4: `class_teacher`, `vice_principal`, `principal`): the queue,
 * the decision, and `platform.file.view` for an attachment, which every staff role holds.
 */
export const ATTENDANCE_LEAVE_APPROVER_PERMISSIONS: PermissionKey[] = [
  "attendance.leave-request.view",
  "attendance.leave-request.approve",
  "attendance.student-attendance.view",
  "platform.file.view",
];

/**
 * A staff member's manager (hr-leave.md §4: every staff role holds `hr.leave-request.create`, and
 * a `reports_to` step is decided with it): their own approvals queue and its decisions.
 */
export const HR_LEAVE_MANAGER_PERMISSIONS: PermissionKey[] = ["hr.leave-request.create"];

/**
 * HR with every key the approvals screen reads (hr-leave.md §4: `hr_staff`'s, plus `.approve`,
 * which `school_admin` holds): the wide read, the decision, the override and others' balances.
 */
export const HR_LEAVE_ADMIN_PERMISSIONS: PermissionKey[] = [
  "hr.leave-request.create",
  "hr.leave-request.view",
  "hr.leave-request.approve",
  "hr.leave-request.manage",
  "hr.leave-balance.update",
];

/** HR's reports (hr-leave.md §4, `REPORT_READERS`): run, export and summarise them. */
export const HR_REPORTS_PERMISSIONS: PermissionKey[] = [
  "hr.report.view",
  "hr.report.export",
  "hr.report.summarize",
];

/**
 * A staff member's own leave (hr-leave.md §4, every staff role): request it, cancel their own
 * before it starts, read their own balances, and upload and download its document.
 */
export const HR_STAFF_SELF_SERVICE_PERMISSIONS: PermissionKey[] = [
  "hr.leave-request.create",
  "hr.leave-request.update",
  "hr.leave-balance.view",
  "platform.file.create",
  "platform.file.view",
];

/**
 * HR at the staff register (attendance.md §4: `hr_staff`, `school_admin`): reading and marking
 * staff attendance, and asking for a locked staff row's correction.
 */
export const ATTENDANCE_HR_PERMISSIONS: PermissionKey[] = [
  "attendance.staff-attendance.view",
  "attendance.staff-attendance.mark",
  "attendance.correction.create",
];

/** A staff member reading their own attendance: the view key alone (every staff role, own). */
export const ATTENDANCE_STAFF_SELF_PERMISSIONS: PermissionKey[] = [
  "attendance.staff-attendance.view",
];

/** A report reader who may export (attendance.md §4), with the class and section pickers. */
export const ATTENDANCE_REPORT_PERMISSIONS: PermissionKey[] = [
  "attendance.report.view",
  "attendance.report.export",
  "school.class.view",
  "school.section.view",
];

/** `it_admin`'s historical import (§9), from the Records toolbar, and the session it files under.
 * No `.view`: the role holds the import key alone, so it never sees the records table. */
export const ATTENDANCE_IMPORT_PERMISSIONS: PermissionKey[] = [
  "attendance.student-attendance.import",
  "school.academic-session.view",
  "school.class.view",
  "school.section.view",
];

/**
 * A staff member in the inbox (communication.md §4): reading threads,
 * replying (which is also what `:mark-read` is keyed on) and closing or reopening them.
 */
export const COMMUNICATION_INBOX_PERMISSIONS: PermissionKey[] = [
  "communication.thread.view",
  "communication.message.create",
  "communication.thread.close",
];

/** A reader of threads who may not reply: no composer, and no `:mark-read` call. */
export const COMMUNICATION_READER_PERMISSIONS: PermissionKey[] = ["communication.thread.view"];

/** Oversight (§4): every thread in the school, read-only, and nothing in the inbox. */
export const COMMUNICATION_OVERSIGHT_PERMISSIONS: PermissionKey[] = [
  "communication.thread.oversee",
];

/** The emergency broadcast (§4), with the class and section pickers its audience step reads. */
export const COMMUNICATION_BROADCAST_PERMISSIONS: PermissionKey[] = [
  "communication.broadcast.send",
  "school.class.view",
  "school.section.view",
];

/** An announcement author who also publishes (§4: `school_admin`), with the class picker. */
export const COMMUNICATION_ANNOUNCER_PERMISSIONS: PermissionKey[] = [
  "communication.announcement.view",
  "communication.announcement.create",
  "communication.announcement.update",
  "communication.announcement.delete",
  "communication.announcement.publish",
  "school.class.view",
  "school.section.view",
];

/** A notice author (§4: `school_admin`): drafts, edits and submits for approval. */
export const COMMUNICATION_NOTICE_AUTHOR_PERMISSIONS: PermissionKey[] = [
  "communication.notice.view",
  "communication.notice.create",
  "communication.notice.update",
  "school.class.view",
];

/** The administration tabs' keys (§4: `school_admin`, `it_admin`): templates and delivery
 * logs, plus the caller's own preferences, which every tenant role holds. */
export const COMMUNICATION_ADMIN_PERMISSIONS: PermissionKey[] = [
  "communication.template.view",
  "communication.template.update",
  "communication.delivery-log.view",
  "communication.notification-preference.update",
];

/** A notice approver (§4: `principal`, `school_owner`): publishes or returns. */
export const COMMUNICATION_NOTICE_APPROVER_PERMISSIONS: PermissionKey[] = [
  "communication.notice.view",
  "communication.notice.publish",
  "school.class.view",
];

/**
 * A guardian's keys, as the seeded `guardian` role holds them: the portal
 * summary, the inbox, notices, threads, and the fees, exam, attendance and timetable reads that
 * `filter_owned_by_user` then narrows to their own children. `fees.payment.view` is the receipts
 * and vouchers key; the leave keys and `platform.file.create` (a leave or thread attachment) are
 * what a guardian submits and uploads with.
 */
export const GUARDIAN_PERMISSIONS: PermissionKey[] = [
  "parent-portal.dashboard.view",
  "platform.notification.view",
  "communication.notice.view",
  "communication.notice.acknowledge",
  "communication.received-notice.view",
  "communication.thread.view",
  "communication.thread.create",
  "communication.message.create",
  "exams.result.view",
  "exams.report-card.view",
  "attendance.student-attendance.view",
  "attendance.leave-request.view",
  "attendance.leave-request.create",
  "platform.file.create",
  "timetable.timetable.view",
  "certificates.certificate.request",
  "fees.invoice.view",
  "fees.payment.view",
  "students.student.view",
  "library.issue.view",
  "library.fine.view",
  "library.book.view",
];

/**
 * The communication keys the seeded `accountant` holds (`apps/api/apps/communication/permissions.py`).
 * No `communication.notice.view`: that is the authors' and approvers' list.
 */
export const COMMUNICATION_ACCOUNTANT_PERMISSIONS: PermissionKey[] = [
  "communication.received-notice.view",
  "communication.notice.acknowledge",
];

/**
 * The setup keys the seeded `accountant` holds (`apps/api/apps/fees_finance/permissions.py`:
 * `STRUCTURE_AUTHORS` and `LEDGER_VIEWERS` plus the ledger write), and the three `ALL_STAFF`
 * school reads their session, class and campus pickers make. Not the role's whole key set: only
 * what the fees setup screens read. A role with a wider set would hide a control that leaks to
 * a narrower one (L55).
 */
export const FEES_SETUP_AUTHOR_PERMISSIONS: PermissionKey[] = [
  "fees.fee-structure.view",
  "fees.fee-structure.create",
  "fees.fee-structure.update",
  "fees.fee-structure.delete",
  "fees.ledger.view",
  "fees.ledger.create",
  "school.academic-session.view",
  "school.class.view",
  "school.campus.view",
];

/**
 * The invoicing keys the seeded `accountant` holds (`permissions.py`: `fees.invoice.view|create|update`
 * and `fees.payment.view`), plus the structure view and session read the pickers make. A role with
 * a wider set would hide a control that leaks to a narrower one (L55).
 */
export const FEES_INVOICING_PERMISSIONS: PermissionKey[] = [
  "fees.invoice.view",
  "fees.invoice.create",
  "fees.invoice.update",
  "fees.payment.view",
  "fees.fee-structure.view",
  "school.academic-session.view",
  "students.student.view",
];

/**
 * The counter's keys the seeded `finance_staff` holds (`permissions.py`: `FINANCE_STAFF` for
 * `fees.payment.collect`, `INVOICE_VIEWERS` for `fees.invoice.view` and `fees.payment.view`, the
 * key the receipt streams behind), plus the student read its picker makes (L55, L59).
 */
export const FEES_COUNTER_PERMISSIONS: PermissionKey[] = [
  "fees.payment.collect",
  "fees.payment.view",
  "fees.invoice.view",
  "students.student.view",
];

/**
 * The Payments page's keys the seeded `accountant` holds (`permissions.py`: `FINANCE_STAFF` for
 * `fees.payment.collect|refund`, `REFUND_APPROVERS` for `fees.refund.approve`, `INVOICE_VIEWERS`
 * for the two reads). No `students.student.view`: the Payments page reads no student list.
 */
export const FEES_PAYMENTS_ACCOUNTANT_PERMISSIONS: PermissionKey[] = [
  "fees.invoice.view",
  "fees.payment.view",
  "fees.payment.collect",
  "fees.payment.refund",
  "fees.refund.approve",
];

/**
 * The Payments page's keys the seeded `finance_staff` holds: the same, without
 * `fees.refund.approve` (§3: finance staff cannot approve refunds) (L55).
 */
export const FEES_PAYMENTS_STAFF_PERMISSIONS: PermissionKey[] = [
  "fees.invoice.view",
  "fees.payment.view",
  "fees.payment.collect",
  "fees.payment.refund",
];

/**
 * The Expenses page's keys the seeded `accountant` holds (`permissions.py`: `STRUCTURE_VIEWERS` for
 * the read, `FINANCE_STAFF` for create and update, `REFUND_APPROVERS` for approve, `ACCOUNTANTS`
 * for a budget) plus the ledger read behind its account picker (L59) and the campus read. Not
 * `fees.budget.approve`, which is the owner's alone (L55).
 */
export const FEES_SPEND_ACCOUNTANT_PERMISSIONS: PermissionKey[] = [
  "fees.expense.view",
  "fees.expense.create",
  "fees.expense.update",
  "fees.expense.approve",
  "fees.budget.create",
  "fees.ledger.view",
  "school.campus.view",
];

/** The ledger keys the seeded `accountant` holds for the journal (`permissions.py`): the read and the posting. */
export const FEES_LEDGER_JOURNAL_PERMISSIONS: PermissionKey[] = [
  "fees.ledger.view",
  "fees.ledger.create",
];

/**
 * The Reports page's keys the seeded `accountant` holds (`permissions.py`: `REPORT_VIEWERS` for
 * `fees.report.view` and `.export`), plus the four reads its filters make: campuses, sessions and
 * classes (`ALL_STAFF`) and the student a statement is for (L55, L59).
 */
export const FEES_REPORTS_ACCOUNTANT_PERMISSIONS: PermissionKey[] = [
  "fees.report.view",
  "fees.report.export",
  "school.settings.view",
  "school.campus.view",
  "school.academic-session.view",
  "school.class.view",
  "students.student.view",
];

/** The seeded `principal` reads the reports (`REPORT_VIEWERS`) and cannot export them. */
export const FEES_REPORTS_PRINCIPAL_PERMISSIONS: PermissionKey[] = [
  "fees.report.view",
  "school.settings.view",
  "school.campus.view",
  "school.academic-session.view",
  "school.class.view",
];

/** The read-only view of spend: the expense view key and nothing to write with. */
export const FEES_SPEND_VIEWER_PERMISSIONS: PermissionKey[] = ["fees.expense.view"];

/**
 * The grants keys the seeded `accountant` holds (`permissions.py`: the discount, scholarship and
 * fine keys, view, create and waive), plus the reads the create forms' pickers make: students,
 * sessions and fee heads (L55, L59).
 */
export const FEES_GRANTS_PERMISSIONS: PermissionKey[] = [
  "fees.discount.view",
  "fees.discount.create",
  "fees.discount.waive",
  "fees.scholarship.create",
  "fees.fine.view",
  "fees.fine.create",
  "fees.fine.waive",
  "fees.fee-structure.view",
  "school.academic-session.view",
  "students.student.view",
];

/** A module this user must *not* see, for the negative half of a filtering assertion. */
export const MODULE_WITHOUT_PERMISSION = "Fees & Finance";

export function buildUser(overrides: Partial<MockUser> = {}): MockUser {
  return {
    id: id("user"),
    email: "admin@cityschool.test",
    phone: null,
    full_name: "Ayesha Rahman",
    avatar_url: null,
    locale: "en",
    tenant_id: DEFAULT_TENANT_ID,
    tenant_summary: { name: "City School", slug: "cityschool" },
    roles: [buildRole()],
    permissions: SCHOOL_ADMIN_PERMISSIONS,
    ...overrides,
  };
}

/** A user with no permissions at all — for asserting the UI gates itself. */
export function buildUserWithoutPermissions(overrides: Partial<MockUser> = {}): MockUser {
  return buildUser({
    permissions: [],
    roles: [buildRole({ slug: "guest", name: "Guest" })],
    ...overrides,
  });
}

export function buildLoginResponse(overrides: Partial<LoginResponse> = {}): LoginResponse {
  return {
    access_token: "e2e-access-token",
    expires_in: 900,
    user: toApiUser(buildUser()),
    ...overrides,
  };
}

/**
 * A signed-in guardian: scope `own`, and `is_restricted_principal: true`, which is what sends
 * them to `/portal` and keeps them out of the staff dashboard (ADR-0032).
 */
export function buildGuardianUser(overrides: Partial<MockUser> = {}): MockUser {
  return buildUser({
    email: "guardian@cityschool.test",
    full_name: "Sana Khan",
    roles: [buildRole({ slug: "guardian", name: "Guardian", scope: "own" })],
    permissions: GUARDIAN_PERMISSIONS,
    is_restricted_principal: true,
    ...overrides,
  });
}

/**
 * An exam author (examinations.md §4: `exam_staff`, `school_admin`): the exam keys, reading the
 * grading scales an exam picks from, and the class, subject, session and curriculum reads the
 * exam and subject forms make.
 */
export const EXAMS_AUTHOR_PERMISSIONS: PermissionKey[] = [
  "exams.exam.view",
  "exams.exam.create",
  "exams.exam.update",
  "exams.exam.delete",
  "exams.grading-scale.view",
  "school.academic-session.view",
  "school.class.view",
  "school.subject.view",
  "academics.curriculum.view",
];

/** A scale author (§4: `school_admin`, `principal`): the grading scales and their bands. A
 * scale's removal is keyed `update` too; §4 registers no `delete` for scales. */
export const GRADING_SCALE_AUTHOR_PERMISSIONS: PermissionKey[] = [
  "exams.grading-scale.view",
  "exams.grading-scale.create",
  "exams.grading-scale.update",
];

/** A teacher (§4): reads the exams they teach and the scales, and writes neither. */
export const EXAMS_TEACHER_PERMISSIONS: PermissionKey[] = [
  "exams.exam.view",
  "exams.grading-scale.view",
];
