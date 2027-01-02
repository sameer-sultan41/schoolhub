import type { PermissionKey } from "@schoolhub/types";

/**
 * Mirrors identifiers `apps/api/core/rbac/management/commands/seed_e2e_data.py` seeds.
 * There is no cross-language build-time coupling between the two — keep these in sync
 * manually if the Python side ever renames one — but centralizing the value here means
 * a second TS consumer greps to this file instead of hardcoding a second copy.
 */

/** Mirrors the name seed_e2e_data.py gives the `e2e-school` tenant. */
export const E2E_SCHOOL_NAME = "E2E School";

/** Mirrors seed_e2e_data.py's E2E_OTHER_ADMIN_EMAIL. */
export const E2E_OTHER_ADMIN_EMAIL = "e2e-admin-other@schoolhub.test";

/** Mirrors seed_e2e_data.py's E2E_SCHOOL_ADMIN_EMAIL — a real, minimally-privileged
 * `school_admin` identity (only the keys the admission->enrollment journey needs), not
 * the all-permissions `school_owner` admin. */
export const E2E_SCHOOL_ADMIN_EMAIL = "e2e-school-admin@schoolhub.test";

/** Mirrors the school admin's first + last name in seed_e2e_data.py ("E2E", "School Admin"). */
export const E2E_SCHOOL_ADMIN_NAME = "E2E School Admin";

/** Mirrors seed_e2e_data.py's E2E_STUDENT_EMAIL — a `student`-role user with
 * `RecordScope.OWN`, seeded with a real `Student` row linked via `user_id`. */
export const E2E_STUDENT_EMAIL = "e2e-student@schoolhub.test";

/**
 * Mirrors seed_e2e_data.py's E2E_CLASS_TEACHER_EMAIL — the only seeded identity
 * holding `attendance.student-attendance.mark`. §4 grants marking to
 * `teacher`/`class_teacher` and to nobody else, so the school-admin fixture
 * deliberately does not have it: a widened admin would let a spec assert a
 * permission the module does not actually grant. Also §7.2's level-1 leave
 * approver.
 */
export const E2E_CLASS_TEACHER_EMAIL = "e2e-class-teacher@schoolhub.test";

/**
 * Mirrors seed_e2e_data.py's E2E_GUARDIAN_EMAIL — a restricted `guardian` login holding only
 * `attendance.leave-request.create`/`.view` at `RecordScope.OWN`. §11 makes the requester the
 * student or a linked guardian, so this is the only seeded identity that can submit leave;
 * it sees a child only once `linkSeededGuardian` links it.
 */
export const E2E_GUARDIAN_EMAIL = "e2e-guardian@schoolhub.test";

/**
 * Mirrors seed_e2e_data.py's E2E_GUARDIAN_PHONE — the seeded `Guardian` row's addressable
 * attribute (ids are generated per seed run); `GET /guardians?search=` matches phone.
 */
export const E2E_GUARDIAN_PHONE = "+15550000010";

/**
 * Mirrors seed_e2e_data.py's E2E_PRINCIPAL_EMAIL — a `principal` identity holding
 * `academics.promotion.approve` and deliberately *not* `.execute`.
 *
 * It exists because academics.md §7.2 makes the approver a different person from the
 * preparer (`services.approve_batch` refuses a self-approval against the rows'
 * `created_by`): that rule cannot be proven with one identity, only refused.
 */
export const E2E_PRINCIPAL_EMAIL = "e2e-principal@schoolhub.test";

/** Mirrors seed_e2e_data.py's E2E_PRINCIPAL_PERMISSIONS, in its order: the mocked lane's
 * `principal` holds exactly these, so a mocked screen never passes on a key the live approver
 * lacks (L5, L27). */
export const E2E_PRINCIPAL_PERMISSIONS: PermissionKey[] = [
  "academics.promotion.view",
  "academics.promotion.approve",
  "academics.curriculum.view",
  "academics.teacher-allocation.view",
  "students.student.view",
  "students.transfer.approve",
  "school.campus.view",
  "school.academic-session.view",
  "school.class.view",
  "school.section.view",
  "school.house.view",
  "attendance.leave-request.view",
  "attendance.leave-request.approve",
  "exams.exam.view",
  "exams.schedule.view",
  "exams.marks.view",
  "exams.result.view",
  "exams.result.approve",
  "exams.result.publish",
  "exams.report-card.view",
  "exams.report-card.publish",
  "communication.thread.view",
  "communication.thread.oversee",
  "communication.broadcast.send",
  "platform.job.view",
  "platform.notification.view",
  "communication.notice.view",
  "communication.notice.publish",
  "admissions.decision.view",
  "admissions.decision.approve",
  "certificates.certificate.approve",
];

/**
 * Mirrors seed_e2e_data.py's baseline school_organization data — the admission->enrollment
 * browser journey selects these by their visible dropdown name (a real `<select>`'s
 * options aren't otherwise addressable without knowing the row's id up front).
 */
export const E2E_BASELINE_CAMPUS_NAME = "Main Campus";
export const E2E_BASELINE_CLASS_NAME = "Grade 1";
export const E2E_BASELINE_SECTION_NAME = "A";
export const E2E_BASELINE_SESSION_NAME = "E2E Baseline";

/**
 * Mirrors seed_e2e_data.py's second campus/section — the inter-campus transfer
 * journey's destination. Same `E2E_BASELINE_CLASS_NAME` class, a different campus.
 */
export const E2E_SECOND_CAMPUS_NAME = "North Campus";
export const E2E_SECOND_CAMPUS_SECTION_NAME = "B";

/**
 * Mirrors seed_e2e_data.py's academics baseline.
 *
 * The employee number is the *addressable* half of the seeded teacher: `Staff` ids are
 * generated per seed run, so a spec finds the row with `GET /staff?search=<number>`
 * (`StaffViewSet.search_fields` includes `employee_number`) rather than hardcoding a
 * uuid that changes every time the database is rebuilt.
 */
export const E2E_BASELINE_TEACHER_EMPLOYEE_NUMBER = "E2E-TEACHER-1";
export const E2E_BASELINE_TEACHER_NAME = "E2E Teacher";
export const E2E_BASELINE_SUBJECT_NAME = "E2E Mathematics";
export const E2E_BASELINE_SUBJECT_CODE = "E2E-MATH";

/**
 * Mirrors seed_e2e_data.py's timetable baseline.
 *
 * The *second* teacher exists only so a substitution has two sides: §11 and the
 * `substitutions_substitute_differs_from_absentee` check constraint both refuse a
 * substitute who is the absentee, so one teacher can only ever demonstrate the refusal.
 * Addressed by employee number for the same reason the first one is — `Staff` ids are
 * generated per seed run.
 */
export const E2E_BASELINE_SUBSTITUTE_EMPLOYEE_NUMBER = "E2E-TEACHER-2";

/**
 * The seeded bell schedule is **tenant-wide** (`campus_id === null`), which two things
 * depend on:
 *
 * - a spec may build its grid on its own run-unique campus without tripping
 *   `period_wrong_campus`, a hard conflict;
 * - a spec creating its *own* period must stay clear of 08:00-11:20, because
 *   `assert_period_does_not_overlap` compares against tenant-wide rows too
 *   (`buildLivePeriod` puts them in the evening for exactly this reason).
 *
 * The names below are what the week grid renders as its row headers, and the cell
 * buttons' accessible names are built from them ("Fill Monday · Period 1").
 */
export const E2E_BASELINE_FIRST_PERIOD_NAME = "Period 1";
export const E2E_BASELINE_BREAK_PERIOD_NAME = "Recess";

/**
 * Mirrors the `reason` on the one substitution seed_e2e_data.py leaves in `proposed`.
 *
 * It is the only addressable attribute: the row's id, its slot and its date are all
 * generated per seed run. A spec that decides this proposal has consumed the fixture —
 * anything needing a decidable proposal of its own builds one through the API.
 */
export const E2E_BASELINE_SUBSTITUTION_REASON = "e2e live-lane fixture";

/**
 * Mirrors `apps/api/apps/attendance/services.py`'s MAX_LOCK_WINDOW_DAYS: the lock window is
 * clamped to at most this many days, so a date further back is locked whatever the tenant
 * configured. The staff correction spec (`attendance-staff-reports.spec.ts`) marks a row past
 * it and asserts `is_locked`, so drift fails a test.
 */
export const MAX_LOCK_WINDOW_DAYS = 7;

/**
 * Mirrors seed_e2e_data.py's communication thread fixture. The guardian is linked, with
 * portal access and communications on, to the seeded comms student, who is enrolled in the
 * baseline section; that section's class teacher is a staff row whose `user_id` is the
 * `assigned`-scoped class teacher login. So a thread this guardian starts is routed to that
 * teacher (`threads/routing.py`), not to the fallback role.
 *
 * Separate from `E2E_GUARDIAN_EMAIL` and `E2E_CLASS_TEACHER_EMAIL`: the leave guardian is
 * linked to nobody on purpose, and the marking class teacher is `all`-scoped.
 */
export const E2E_COMMS_GUARDIAN_EMAIL = "e2e-comms-guardian@schoolhub.test";
export const E2E_COMMS_CLASS_TEACHER_EMAIL = "e2e-comms-class-teacher@schoolhub.test";
/**
 * Mirrors seed_e2e_data.py's E2E_COMMS_NOTICE_AUTHOR_APPROVER_EMAIL: a custom role holding
 * notice update and publish together, which no default role does. It replays L57's
 * sequence in communication-publishing.spec.ts: it resubmits a returned notice and is
 * refused at publish.
 */
export const E2E_COMMS_NOTICE_AUTHOR_APPROVER_EMAIL = "e2e-comms-notice-dual@schoolhub.test";
/** The comms student's addressable attribute; ids are generated per seed run. */
export const E2E_COMMS_STUDENT_ADMISSION_NUMBER = "E2E-STUDENT-COMMS";

/**
 * Mirrors the parent-portal fixtures `apps/parent_portal/management/commands/seed_e2e_portal.py`
 * writes for the comms student (run by seed_e2e_data.py): one invoice for the session's first
 * month, one published result, and one notice sent to the comms guardian alone. These are the
 * values the dashboard summary must report back.
 */
export const E2E_PORTAL_FEE_AMOUNT = "2500.00";
export const E2E_PORTAL_EXAM_NAME = "E2E Midterm";
/** 78 out of 100 at full weight: the result's percentage, and band "B" on the seeded scale. */
export const E2E_PORTAL_RESULT_PERCENTAGE = "78.00";
export const E2E_PORTAL_RESULT_GRADE = "B";
export const E2E_PORTAL_NOTICE_TITLE = "E2E Sports Day";
/** The book the comms student holds late, on two copies: each run of the library journey returns
 * one, and a re-seed lends it again. */
export const E2E_LATE_BOOK_TITLE = "E2E Overdue Atlas";
/** The seeded baseline student nobody is linked to: a guardian naming it gets a 404. */
export const E2E_UNLINKED_STUDENT_ADMISSION_NUMBER = "E2E-STUDENT-B";

/**
 * Mirrors seed_e2e_data.py's E2E_EXAM_STAFF_EMAIL — an `exam_staff` login at `all` scope,
 * holding the role's real `exams.*` keys (read from the registry by role) plus the reads its
 * pickers make. The admin builds a spec's scaffold; this identity writes the exams, so a key
 * the real role lacks fails here rather than passing on the admin's wider set.
 */
export const E2E_EXAM_STAFF_EMAIL = "e2e-exam-staff@schoolhub.test";

/**
 * Mirrors seed_e2e_data.py's E2E_TEACHER_EMAIL — a `teacher` login at `assigned` scope, with
 * its own active teaching `Staff` row and no allocation: it sees an exam only once a spec
 * allocates it to one of that exam's (class, subject) pairs in the exam's session.
 */
export const E2E_TEACHER_EMAIL = "e2e-teacher@schoolhub.test";

/**
 * Mirrors seed_e2e_data.py's E2E_TEACHER_LOGIN_EMPLOYEE_NUMBER — the teacher login's `Staff`
 * row, found through `GET /staff?search=` (ids are generated per seed run).
 */
export const E2E_TEACHER_LOGIN_EMPLOYEE_NUMBER = "E2E-TEACHER-LOGIN";

/**
 * Mirrors `apps/api/apps/examinations/management/commands/seed_e2e_examinations.py`'s
 * E2E_SCALE_NAME: the tenant's complete default grading scale, which an exam naming no scale
 * grades against.
 */
export const E2E_GRADING_SCALE_NAME = "E2E Percentage";

/**
 * Mirror seed_e2e_data.py's finance logins: one per default finance role, each holding exactly
 * that role's registry keys. The second accountant is the "other approver" — a refund or an
 * expense cannot be decided by whoever raised it.
 */
export const E2E_ACCOUNTANT_EMAIL = "e2e-accountant@schoolhub.test";
export const E2E_ACCOUNTANT_APPROVER_EMAIL = "e2e-accountant-approver@schoolhub.test";
export const E2E_FINANCE_STAFF_EMAIL = "e2e-finance-staff@schoolhub.test";
export const E2E_FINANCE_OWNER_EMAIL = "e2e-finance-owner@schoolhub.test";

/**
 * Mirror `apps/api/apps/fees_finance/management/commands/seed_e2e_fees.py`: a fee head mapped
 * to the income account, and a draft structure (one schedule) for the baseline session and
 * class at the second campus (NORTH), so activating it never clashes with the portal's active
 * "E2E Grade 1 Fees" structure at the main campus.
 */
export const E2E_FINANCE_FEE_HEAD_CODE = "E2E-LIBRARY";
export const E2E_FINANCE_FEE_HEAD_NAME = "E2E Library Fee";
export const E2E_FINANCE_DRAFT_STRUCTURE_NAME = "E2E Draft Fees";
export const E2E_FINANCE_DRAFT_AMOUNT = "750.00";

/**
 * Mirror `apps/api/apps/website_cms/management/commands/seed_e2e_website.py`: the e2e tenant's
 * live site (published home, about and contact pages, one draft page, a news post, an event and
 * an album with one image) and the other tenant's live home page.
 */
export const E2E_WEBSITE_HOME_HEADING = "Welcome to E2E School";
export const E2E_WEBSITE_ABOUT_HEADING = "About E2E School";
export const E2E_WEBSITE_CONTACT_HEADING = "Write to E2E School";
export const E2E_WEBSITE_DRAFT_PAGE_SLUG = "e2e-draft-notes";
export const E2E_WEBSITE_DRAFT_PAGE_HEADING = "E2E draft notes";
export const E2E_WEBSITE_NEWS_SLUG = "e2e-website-launch";
export const E2E_WEBSITE_NEWS_TITLE = "E2E School launches its website";
export const E2E_WEBSITE_NEWS_BODY = "Families can now follow school news online.";
export const E2E_WEBSITE_EVENT_SLUG = "e2e-open-day";
export const E2E_WEBSITE_EVENT_TITLE = "E2E Open Day";
export const E2E_WEBSITE_ALBUM_SLUG = "e2e-campus-tour";
export const E2E_WEBSITE_ALBUM_TITLE = "E2E Campus Tour";
export const E2E_WEBSITE_IMAGE_ALT = "E2E campus courtyard";
export const E2E_WEBSITE_OTHER_HOME_HEADING = "Welcome to E2E Other School";

/**
 * Mirrors seed_e2e_data.py's E2E_PLATFORM_OPERATOR_EMAIL — a `platform_super_admin` with TOTP
 * on. It signs in with the admin password, then a code computed from the key below
 * (`createPlatformLiveSession` in `@/lib/live-platform`).
 */
export const E2E_PLATFORM_OPERATOR_EMAIL = "e2e-platform-operator@schoolhub.test";

/** Mirrors seed_e2e_data.py's E2E_PLATFORM_TOTP_KEY: RFC 6238's test key, the raw HMAC key. */
export const E2E_PLATFORM_TOTP_KEY = "12345678901234567890";

/**
 * Mirror seed_e2e_data.py's E2E_MFA_OWNER_*: an owner only the two-step sign-in journey signs in
 * as, and their staff record. Every seed turns their second factor off.
 */
export const E2E_MFA_OWNER_EMAIL = "e2e-mfa-owner@schoolhub.test";
export const E2E_MFA_OWNER_EMPLOYEE_NUMBER = "E2E-MFA-OWNER";

/** Mirrors seed_e2e_data.py's E2E_FRESH_OWNER_EMAIL — the owner of `fresh-school`
 * (E2E_FRESH_TENANT_SLUG), a school seeded with nothing set up, for the onboarding journey. The
 * email is used by no other school, so signing in by it lands in that school. */
export const E2E_FRESH_OWNER_EMAIL = "e2e-fresh-owner@schoolhub.test";

/**
 * Mirrors seed_e2e_reporting.py's E2E_REPORT_DELIVERY_ID: a scheduled report already sent to the
 * school's admin. Only the scheduler makes one, and no endpoint lists them.
 */
export const E2E_REPORT_DELIVERY_ID = "5e2e0000-0000-4000-8000-000000000001";

/**
 * Mirror seed_e2e_data.py's transport logins, each holding exactly its default role's registry
 * keys: a driver (`transport_staff`), who sees only the route they drive, and the manager.
 */
export const E2E_DRIVER_EMAIL = "e2e-driver@schoolhub.test";
export const E2E_DRIVER_NAME = "E2E Driver";
export const E2E_TRANSPORT_MANAGER_EMAIL = "e2e-transport-manager@schoolhub.test";

/**
 * Mirror `apps/api/apps/transport/management/commands/seed_e2e_transport.py`: a vehicle on the
 * route the driver login drives, a second route nobody drives, and the other tenant's own
 * vehicle. Every route has one stop, priced per month. No ride is seeded.
 */
export const E2E_TRANSPORT_VEHICLE = "E2E 1234";
export const E2E_TRANSPORT_ROUTE = "E2E Gulberg Route";
export const E2E_TRANSPORT_SECOND_ROUTE = "E2E Model Town Route";
export const E2E_TRANSPORT_STOP = "Main Market";
export const E2E_TRANSPORT_FEE = "3500.00";
export const E2E_TRANSPORT_OTHER_VEHICLE = "E2E 9876";
