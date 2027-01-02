import { admissionsEndpoints } from "./endpoints-admissions";
import { communicationEndpoints } from "./endpoints-communication";
import { certificatesEndpoints } from "./endpoints-certificates";
import { hrEndpoints } from "./endpoints-hr";
import { inventoryEndpoints } from "./endpoints-inventory";
import { libraryEndpoints } from "./endpoints-library";
import { reportingEndpoints } from "./endpoints-reporting";
import { staffEndpoints } from "./endpoints-staff";
import { transportEndpoints } from "./endpoints-transport";
import { websiteEndpoints } from "./endpoints-website";

/**
 * Every API endpoint path the dashboard calls, grouped by domain.
 *
 * A path is either a static string, or — when it needs a value only known at call time
 * (an id, a slug) — a function returning one, e.g. `students: { detail: (id: string) =>
 * `/students/${id}` }`. A component never reads this file directly and never hardcodes a
 * path string of its own: it calls `Services.<domain>.<action>(...)` (see
 * `src/services/index.ts`), and that domain's own `services/modules/<domain>/` file is the
 * one place that reads `endpoints.<domain>.*`. The one exception is `src/lib/auth.ts`'s own
 * client wiring (the transport layer's internal refresh-retry, which runs before any
 * service function does) — infrastructure, not a module's API call, but it still reads its
 * one path from here rather than hardcoding it.
 *
 * Add a new domain the moment a real module needs one — this file has exactly the paths
 * this app actually calls today, nothing speculative.
 */
export const endpoints = {
  auth: {
    login: "/login",
    logout: "/logout",
    me: "/auth/me",
    /** Through the auth proxy: it renews the refresh cookie (ADR-0065). */
    changePassword: "/change-password",
    refresh: "/refresh",
    /** Unauthenticated, straight to the API (no refresh cookie involved): the emailed
     * invitation and reset links (ADR-0033). Colon-actions, not nested paths. */
    invitationPreview: "/auth/invitations:preview",
    invitationAccept: "/auth/invitations:accept",
    passwordReset: "/auth/password-reset",
    passwordResetConfirm: "/auth/password-reset:confirm",
    /** The second factor. `:verify` and `:confirm` set the refresh cookie, so they go through
     * the auth proxy like login (`/api/auth/mfa:verify`); `:enroll` and `:disable` set none and
     * go direct. */
    mfaVerify: "/mfa:verify",
    mfaConfirm: "/mfa:confirm",
    mfaEnroll: "/auth/mfa:enroll",
    mfaDisable: "/auth/mfa:disable",
    /** The impersonation handoff (ADR-0037), straight to the API: no refresh cookie is involved.
     * `:exchange` is anonymous; `:end` releases the impersonated session's own grant. */
    impersonationExchange: "/auth/impersonation:exchange",
    impersonationEnd: "/auth/impersonation:end",
  },
  /** The school's profile and configuration: a singleton (`GET`/`PATCH`). */
  schoolSettings: {
    detail: "/school-settings",
  },
  /** The school's setup checklist: a singleton (`GET`/`PATCH`). */
  onboarding: {
    detail: "/onboarding",
  },
  dashboard: {
    students: "/students",
    staff: "/staff",
    /**
     * Id-scoped siblings of `staff`, not duplicates — same reasoning as `files.confirm`
     * below: `staffDetail` is a plain nested resource path (`PATCH /staff/{id}`), while
     * `staffExit` is a colon-action (`POST /staff/{id}:exit`, the real registered route
     * in `apps/api/apps/staff_management/staff/urls.py`, not a nested `/staff/{id}/exit`).
     */
    staffDetail: (id: string) => `/staff/${id}`,
    staffExit: (id: string) => `/staff/${id}:exit`,
    /** `POST /staff/{id}:invite`: creates the account and emails an invitation, or resends one. */
    staffInvite: (id: string) => `/staff/${id}:invite`,
    staffResetMfa: (id: string) => `/staff/${id}:reset-mfa`,
    /** `POST /staff-exports`/`POST /staff-imports` -> `202` + job
     * (`apps/api/apps/staff_management/staff/urls.py`) — each queues a `core.jobs`
     * background job; poll it via `jobs.detail` below. */
    staffExports: "/staff-exports",
    staffExportDownload: (jobId: string) => `/staff-exports/${jobId}:download`,
    staffImports: "/staff-imports",
    classes: "/classes",
    sections: "/sections",
    subjects: "/subjects",
    campuses: "/campuses",
    departments: "/departments",
    academicSessions: "/academic-sessions",
  },
  /**
   * The presigned upload flow (`core.files`, api-architecture.md §2.8) — real platform
   * infrastructure, not scoped to any one module. `confirm` is a colon-action, not a
   * nested path: the real registered route is `/files/{id}:confirm`
   * (`apps/api/core/files/urls.py`), not `/files/{id}/confirm`.
   */
  files: {
    create: "/files",
    confirm: (id: string) => `/files/${id}:confirm`,
    /** Colon-action, not a nested path — the real registered route is
     * `/files/{id}:download` (`apps/api/core/files/urls.py`). Returns
     * `{download_url}`, a signed, time-limited URL the browser can navigate to
     * directly — never proxied through this API. */
    download: (id: string) => `/files/${id}:download`,
  },
  /**
   * `core.jobs` — the generic `202 + job` polling contract any long-running endpoint
   * hands back a `job_id` for (staff import/export today; more later). Not
   * module-specific, same reasoning as `files` above.
   */
  jobs: {
    detail: (id: string) => `/jobs/${id}`,
  },
  schoolOrganization: {
    houses: "/houses",
    house: (id: string) => `/houses/${id}`,
    campuses: "/campuses",
    campus: (id: string) => `/campuses/${id}`,
    departments: "/departments",
    department: (id: string) => `/departments/${id}`,
    /** A singleton document: `PUT` replaces each list it names. */
    holidayCalendar: "/holiday-calendar",
    /**
     * Separate from `dashboard.classes`/`.sections`/`.academicSessions` above: those are
     * read only for `fetchDashboardOverview`'s counts, these are read for option-list
     * fetchers. Both sets point at the same real paths — two named callers of one URL,
     * not a duplication to clean up.
     */
    classes: "/classes",
    class: (id: string) => `/classes/${id}`,
    sections: "/sections",
    section: (id: string) => `/sections/${id}`,
    subjects: "/subjects",
    subject: (id: string) => `/subjects/${id}`,
    academicSessions: "/academic-sessions",
    academicSession: (id: string) => `/academic-sessions/${id}`,
    /** The lifecycle colon-actions (`apps/school_organization/academic_sessions/urls.py`). */
    academicSessionAction: (id: string, action: "activate" | "close" | "clone") =>
      `/academic-sessions/${id}:${action}`,
    sessionCloseReadiness: (id: string) => `/academic-sessions/${id}/close-readiness`,
    /** Filtered by `academic_session_id`; governed by the academic-session permission keys. */
    terms: "/terms",
    term: (id: string) => `/terms/${id}`,
  },
  /** Curriculum mapping (`class_subjects` in the database) is served at `/class-subjects`
   * (`apps/api/apps/academics/curriculum/urls.py`). */
  curriculum: {
    list: "/class-subjects",
    detail: (id: string) => `/class-subjects/${id}`,
    /** Collection colon-action, synchronous 200 with `{created, skipped}`. */
    clone: "/class-subjects:clone",
  },
  /** `/teacher-subject-allocations` (`apps/api/apps/academics/teacher_allocations/urls.py`). */
  teacherAllocations: {
    list: "/teacher-subject-allocations",
    detail: (id: string) => `/teacher-subject-allocations/${id}`,
    loadSummary: "/teacher-subject-allocations/load-summary",
  },
  /** The bell schedule (`apps/api/apps/timetable/periods/urls.py`). */
  periods: {
    list: "/periods",
    detail: (id: string) => `/periods/${id}`,
  },
  /** The week grid: `/timetable-slots`, and the section colon-actions on `/timetables/{id}`,
   * where the id is a **section** id (`apps/api/apps/timetable/slots/urls.py`). */
  timetableSlots: {
    list: "/timetable-slots",
    detail: (id: string) => `/timetable-slots/${id}`,
    validate: (sectionId: string) => `/timetables/${sectionId}:validate`,
    publish: (sectionId: string) => `/timetables/${sectionId}:publish`,
    /** The viewer's own effective week: a teacher's classes and cover, a learner's section. */
    my: "/timetables/my",
  },
  /** Cover: `/teacher-substitutions`, its colon-actions and the free-teacher lookup
   * (`apps/api/apps/timetable/substitutions/urls.py`). */
  teacherSubstitutions: {
    list: "/teacher-substitutions",
    candidates: "/teacher-substitutions/candidates",
    action: (id: string, action: "approve" | "reject" | "cancel") =>
      `/teacher-substitutions/${id}:${action}`,
  },
  /** `GET/PATCH /attendance-settings` (`apps/api/apps/attendance/urls.py`): one row per tenant. */
  attendanceSettings: {
    detail: "/attendance-settings",
  },
  /** `apps/api/apps/attendance/urls.py`: `:bulk-mark` is a colon-action on the collection. */
  studentAttendance: {
    list: "/student-attendance",
    register: "/student-attendance/register",
    myRegisters: "/student-attendance/my-registers",
    bulkMark: "/student-attendance:bulk-mark",
    /** `POST` (multipart) -> `202` + job: §9's historical import. */
    imports: "/student-attendance-imports",
  },
  /** `GET` runs a report (rows inline, or `202` + job when large); `POST` exports it as a job. */
  attendanceReports: {
    summary: "/reports/attendance-summary",
    exportDownload: (jobId: string) => `/attendance-report-exports/${jobId}:download`,
  },
  /** `FinanceReportView`: `GET` runs a report inline (`fees.report.view`; a 422 with `meta.row_limit` past 1000 rows), `POST` exports it as a job (`fees.report.export`). */
  financeReports: {
    summary: "/reports/finance-summary",
    exportDownload: (jobId: string) => `/finance-report-exports/${jobId}:download`,
    /** `GET` a student's whole statement (`fees.invoice.view`): rows in `data`, `meta.closing_balance`. */
    studentLedger: (studentId: string) => `/students/${studentId}/ledger`,
  },
  /** `ExamReportView`: `GET` runs a report inline (a `202` + job past 1000 rows), `POST` exports. */
  examReports: {
    summary: "/reports/exam-summary",
    exportDownload: (jobId: string) => `/exam-report-exports/${jobId}:download`,
  },
  /** `apps/api/apps/attendance/urls.py`: the register is routed before the router; check-out
   * is a colon-action on the row. */
  staffAttendance: {
    list: "/staff-attendance",
    register: "/staff-attendance/register",
    checkOut: (id: string) => `/staff-attendance/${id}:check-out`,
  },
  /** `apps/api/apps/attendance/urls.py`: approve and reject are colon-actions on the row. */
  attendanceCorrections: {
    list: "/attendance-corrections",
    action: (id: string, action: "approve" | "reject") => `/attendance-corrections/${id}:${action}`,
  },
  /** `apps/api/apps/attendance/urls.py`: approve and reject are colon-actions on the row. */
  leaveRequests: {
    list: "/leave-requests",
    /** `:cancel` is the requester's withdrawal, a colon-action like approve and reject. */
    cancel: (id: string) => `/leave-requests/${id}:cancel`,
    attachmentDownload: (id: string) => `/leave-requests/${id}/attachment:download`,
    action: (id: string, action: "approve" | "reject") => `/leave-requests/${id}:${action}`,
  },
  /** `/leave-types`: the catalogue. Read by anyone who works with leave; written by HR (`hr.leave-type.*`). */
  leaveTypes: {
    list: "/leave-types",
  },
  /** `apps/api/apps/examinations`: the scales, their bands and the colon-action. */
  gradingScales: {
    list: "/grading-scales",
    detail: (id: string) => `/grading-scales/${id}`,
    /** Colon-action, not a nested path: the registered route is `/grading-scales/{id}:set-default`. */
    setDefault: (id: string) => `/grading-scales/${id}:set-default`,
    bands: (scaleId: string) => `/grading-scales/${scaleId}/grade-bands`,
    band: (scaleId: string, bandId: string) => `/grading-scales/${scaleId}/grade-bands/${bandId}`,
  },
  /** `/question-banks` (`exams.question-bank.*`), its nested questions and two colon-actions. */
  questionBanks: {
    list: "/question-banks",
    detail: (id: string) => `/question-banks/${id}`,
    /** Colon-action: `202` + a job rendering the paper PDF, keyed `exams.question-bank.update`. */
    assemblePaper: (id: string) => `/question-banks/${id}:assemble-paper`,
    paperDownload: (jobId: string) => `/question-papers/${jobId}:download`,
    questions: (bankId: string) => `/question-banks/${bankId}/questions`,
    question: (bankId: string, id: string) => `/question-banks/${bankId}/questions/${id}`,
    /** Colon-action keyed `exams.question.approve`: an AI draft into the bank's usable pool. */
    approveQuestion: (bankId: string, id: string) =>
      `/question-banks/${bankId}/questions/${id}:approve`,
  },
  /** `/exams`: the exam, keyed `exams.exam.*`. */
  exams: {
    list: "/exams",
    detail: (id: string) => `/exams/${id}`,
    /** The exam's clash list, keyed `exams.schedule.view`. */
    scheduleConflicts: (id: string) => `/exams/${id}/schedule-conflicts`,
    /** Colon-action, not a nested path: the registered route is `/exams/{id}:publish-schedule`. */
    publishSchedule: (id: string) => `/exams/${id}:publish-schedule`,
    /** Colon-action: `202` + a render job, keyed `exams.admit-card.issue`. */
    issueAdmitCards: (id: string) => `/exams/${id}:issue-admit-cards`,
    /** Per (exam-subject, section) entry counts, keyed `exams.marks.view`. */
    marksProgress: (id: string) => `/exams/${id}/marks-progress`,
    /** Colon-actions on the exam's results: processing is `202` + a job (`exams.result.create`);
     * approve and send back take `exams.result.approve`, publish `exams.result.publish`. */
    processResults: (id: string) => `/exams/${id}:process-results`,
    approveResults: (id: string) => `/exams/${id}:approve-results`,
    sendResultsBack: (id: string) => `/exams/${id}:send-results-back`,
    publishResults: (id: string) => `/exams/${id}:publish-results`,
    /** Colon-actions on the exam's report cards: generating is `202` + a job
     * (`exams.report-card.create`), publishing takes `exams.report-card.publish`. */
    generateReportCards: (id: string) => `/exams/${id}:generate-report-cards`,
    publishReportCards: (id: string) => `/exams/${id}:publish-report-cards`,
  },
  /** `/results`: an exam's processed results, keyed `exams.result.*`. */
  results: {
    list: "/results",
    /** Colon-action, keyed `exams.result.publish`; the body carries the reason. */
    withhold: (id: string) => `/results/${id}:withhold`,
  },
  /** `/report-cards`: an exam's cards, keyed `exams.report-card.*`; the PATCH writes remarks only. */
  reportCards: {
    list: "/report-cards",
    detail: (id: string) => `/report-cards/${id}`,
    /** Colon-action, keyed `exams.report-card.view`: a signed link to the card's own PDF. */
    download: (id: string) => `/report-cards/${id}:download`,
  },
  /** `/admit-cards`: an exam's issued cards, keyed `exams.admit-card.*`. */
  admitCards: {
    list: "/admit-cards",
    /** Colon-action, keyed `exams.admit-card.issue`; the body carries the reason. */
    revoke: (id: string) => `/admit-cards/${id}:revoke`,
    /** Colon-action, keyed `exams.admit-card.view`: a signed link to the card's own PDF. */
    download: (id: string) => `/admit-cards/${id}:download`,
  },
  /** `/marks`: one section's grid (`exams.marks.view`), its whole-grid save (`exams.marks.create`)
   * and the sheet import (`exams.marks.import`, multipart, `202` + job). */
  marks: {
    /** The entered marks, filtered (`exam_id`, `student_id`): a student's subject marks. */
    list: "/marks",
    grid: "/marks/grid",
    bulkEntry: "/marks:bulk-entry",
    imports: "/marks-imports",
  },
  /** `/exam-schedules`: an exam's sittings, keyed `exams.schedule.*`. */
  examSchedules: {
    list: "/exam-schedules",
    detail: (id: string) => `/exam-schedules/${id}`,
  },
  /** `/exam-subjects`: one exam's per-class marks structure; writes are keyed `exams.exam.update`. */
  examSubjects: {
    list: "/exam-subjects",
    detail: (id: string) => `/exam-subjects/${id}`,
    /** Colon-actions keyed `exams.marks.lock`; the unlock is audited. */
    lockMarks: (id: string) => `/exam-subjects/${id}:lock-marks`,
    unlockMarks: (id: string) => `/exam-subjects/${id}:unlock-marks`,
  },
  /** `apps/api/apps/timetable/rooms/urls.py`. */
  rooms: {
    list: "/rooms",
    detail: (id: string) => `/rooms/${id}`,
  },
  students: {
    list: "/students",
    detail: (id: string) => `/students/${id}`,
    /** Colon-action, not a nested path — the real registered route is
     * `/students/{id}:withdraw`. */
    withdraw: (id: string) => `/students/${id}:withdraw`,
    /** Colon-actions, not nested paths — the real registered routes are
     * `/students/{id}:enroll`/`/students/{id}:change-section`. */
    enroll: (id: string) => `/students/${id}:enroll`,
    changeSection: (id: string) => `/students/${id}:change-section`,
    /** `POST /students/{id}:invite` (ADR-0033): portal invitation, or a resend. */
    invite: (id: string) => `/students/${id}:invite`,
    history: (id: string) => `/students/${id}/history`,
    emergencyContacts: (studentId: string) => `/students/${studentId}/emergency-contacts`,
    documents: (studentId: string) => `/students/${studentId}/documents`,
    /** `POST /student-imports` (multipart)/`POST /student-exports` -> `202` + job
     * (`apps/api/apps/student_management/urls.py`) — poll it via `jobs.detail` below. */
    imports: "/student-imports",
    /** An .xlsx, streamed: the school's own campuses, classes and sections to pick from. */
    importTemplate: "/student-imports/template",
    exports: "/student-exports",
    exportDownload: (jobId: string) => `/student-exports/${jobId}:download`,
  },
  /** A colon-action on the collection, not a nested path — the real registered route is
   * `POST /id-cards:generate` (`apps/api/apps/student_management/urls.py`) -> `202` + job
   * whose result is one merged PDF. `POST` only. */
  idCards: {
    generate: "/id-cards:generate",
    batchDownload: (jobId: string) => `/id-card-batches/${jobId}:download`,
  },
  /** Top-level access to a single document — `DELETE` and the `:verify`/`:download`
   * colon-actions. Upload (create) always goes through the nested `students.documents`
   * path above, where the student is unambiguous from the URL. */
  studentDocuments: {
    detail: (id: string) => `/student-documents/${id}`,
    verify: (id: string) => `/student-documents/${id}:verify`,
    download: (id: string) => `/student-documents/${id}:download`,
  },
  guardians: {
    list: "/guardians",
    detail: (id: string) => `/guardians/${id}`,
    /** Nested under one student — `GET` lists that student's links, `POST` creates one.
     * The guardian itself is not created here (see `guardians.list` above). */
    studentLinks: (studentId: string) => `/students/${studentId}/guardians`,
    /** `POST /guardians/{id}:invite` (ADR-0033): portal invitation to the email on file. */
    invite: (id: string) => `/guardians/${id}:invite`,
  },
  /** Guardians to review, then invite to the portal in one job (ADR-0073). */
  guardianInvitations: {
    list: "/guardian-invitations",
    summary: "/guardian-invitations/summary",
    selection: "/guardian-invitations/selection",
    bulkSend: "/guardian-invitations:bulk-send",
  },
  /** Top-level access to a single link — `PATCH` only (module doc §16: "link flags
   * updatable via PATCH /api/v1/student-guardians/{id}"). */
  studentGuardians: {
    detail: (id: string) => `/student-guardians/${id}`,
  },
  /** `GET/POST /student-transfers` plus the `:approve`/`:reject`/`:complete`
   * colon-actions — a top-level resource from the start, unlike `studentDocuments`
   * above (whose creation is nested under `students.documents`). */
  studentTransfers: {
    list: "/student-transfers",
    create: "/student-transfers",
    approve: (id: string) => `/student-transfers/${id}:approve`,
    reject: (id: string) => `/student-transfers/${id}:reject`,
    complete: (id: string) => `/student-transfers/${id}:complete`,
  },
  /** `/student-promotions` (`apps/api/apps/academics/promotions/urls.py`). Every `{id}` is a
   * batch id; `POST` on `list` creates a batch. The colon-actions are the real registered
   * routes, and `execute` answers `202` + a job, the rest `200` + `{updated}`. */
  promotions: {
    list: "/student-promotions",
    detail: (batchId: string) => `/student-promotions/${batchId}`,
    /** A decision is addressed by batch and student, not by its own row id. */
    decision: (batchId: string, studentId: string) =>
      `/student-promotions/${batchId}/decisions/${studentId}`,
    submit: (id: string) => `/student-promotions/${id}:submit`,
    approve: (id: string) => `/student-promotions/${id}:approve`,
    reject: (id: string) => `/student-promotions/${id}:reject`,
    execute: (id: string) => `/student-promotions/${id}:execute`,
    executeReadiness: (id: string) => `/student-promotions/${id}/execute-readiness`,
    revert: (id: string) => `/student-promotions/${id}:revert`,
  },
  /** `GET /parent-portal/dashboard`: the guardian's or student's home summary. */
  parentPortal: {
    dashboard: "/parent-portal/dashboard",
  },
  /** `/fee-invoices`: read-only for a guardian (published, non-draft rows only); staff write with `fees.invoice.create|update`. */
  feeInvoices: {
    list: "/fee-invoices",
    detail: (id: string) => `/fee-invoices/${id}`,
    /** Colon-actions, not nested paths: the registered routes are `/fee-invoices:generate` and `/fee-invoices/{id}:cancel`. */
    generate: "/fee-invoices:generate",
    cancel: (id: string) => `/fee-invoices/${id}:cancel`,
  },
  /** `/discounts`: read with `fees.discount.view`, written with `fees.discount.create`; `:revoke` needs `fees.discount.waive`. No DELETE route exists. */
  discounts: {
    list: "/discounts",
    detail: (id: string) => `/discounts/${id}`,
    /** Colon-action, not a nested path: the registered route is `/discounts/{id}:revoke`. */
    revoke: (id: string) => `/discounts/${id}:revoke`,
  },
  /** `/scholarships`: read with `fees.discount.view`, written with `fees.scholarship.create`; the lifecycle moves through PATCH `status`. No DELETE route exists. */
  scholarships: {
    list: "/scholarships",
    detail: (id: string) => `/scholarships/${id}`,
  },
  /** `/fines`: read with `fees.fine.view`, written with `fees.fine.create`; `:waive` needs `fees.fine.waive`. No DELETE route exists. */
  fines: {
    list: "/fines",
    detail: (id: string) => `/fines/${id}`,
    waive: (id: string) => `/fines/${id}:waive`,
  },
  /** `/student-charges`: read with `fees.charge.view`; `:waive` needs `fees.charge.waive`. */
  studentCharges: {
    list: "/student-charges",
    waive: (id: string) => `/student-charges/${id}:waive`,
    /** Bills one student's charges now; needs `fees.invoice.create`. */
    invoice: (studentId: string) => `/students/${studentId}:invoice-charges`,
  },
  /** `/payments`: read with `fees.payment.view` (also the key for receipts and vouchers). */
  payments: {
    list: "/payments",
    /** Colon-action, not a nested path: the registered route is `/payments:record` (`fees.payment.collect`). */
    record: "/payments:record",
  },
  /** `/vouchers`: a guardian reads the slips of their own child's invoices; `download` streams
   * a PDF (`?format=pdf|thermal`). */
  vouchers: {
    list: "/vouchers",
    download: (id: string) => `/vouchers/${id}/download`,
    /** Nested under the invoice (`fees.payment.collect`): the registered route is `/fee-invoices/{id}/vouchers`. */
    issue: (invoiceId: string) => `/fee-invoices/${invoiceId}/vouchers`,
    /** Colon-action, not a nested path: the registered route is `/vouchers/{id}:void` (`fees.payment.collect`). */
    void: (id: string) => `/vouchers/${id}:void`,
    /** One billing period's vouchers in one PDF: 202 + a job (`fees.payment.collect`). */
    issueRun: "/vouchers:issue-run",
    /** The periods a run can be asked for (`?academic_session_id=`). */
    runPeriods: "/voucher-run-periods",
    runDownload: (jobId: string) => `/voucher-runs/${jobId}:download`,
  },
  /** `/refunds`: read with `fees.payment.view`. Every transition is a colon-action: `:create` needs
   * `fees.payment.refund` (a collection action, not a plain POST), `:approve`, `:reject` and
   * `:process` need `fees.refund.approve`. */
  refunds: {
    list: "/refunds",
    create: "/refunds:create",
    approve: (id: string) => `/refunds/${id}:approve`,
    reject: (id: string) => `/refunds/${id}:reject`,
    process: (id: string) => `/refunds/${id}:process`,
  },
  /** `/voucher-collection-imports`: read with `fees.payment.view`; the multipart POST (202 + job)
   * needs `fees.payment.collect`. Staff-only. */
  settlementImports: {
    list: "/voucher-collection-imports",
    detail: (id: string) => `/voucher-collection-imports/${id}`,
  },
  /** `/receipts`; `download` streams a PDF (`?format=pdf|thermal`). */
  receipts: {
    list: "/receipts",
    download: (id: string) => `/receipts/${id}/download`,
  },
  /** `/ledger-accounts`: the chart of accounts. Read with `fees.ledger.view`, written with `fees.ledger.create`. */
  ledgerAccounts: {
    list: "/ledger-accounts",
    detail: (id: string) => `/ledger-accounts/${id}`,
  },
  /** `/ledger-entries`: the general ledger, read with `fees.ledger.view`. `:post-journal` needs `fees.ledger.create`. Entries are never edited or deleted. */
  ledgerEntries: {
    list: "/ledger-entries",
    postJournal: "/ledger-entries:post-journal",
  },
  /** `/expense-categories`: read with `fees.expense.view`, written with `fees.expense.create`. */
  expenseCategories: {
    list: "/expense-categories",
    detail: (id: string) => `/expense-categories/${id}`,
  },
  /** `/expenses`: read with `fees.expense.view`. `:submit` needs `.create`, `:approve`, `:reject` and `:reverse` need `.approve`, `:mark-paid` needs `.update`. No delete. */
  expenses: {
    list: "/expenses",
    detail: (id: string) => `/expenses/${id}`,
    submit: (id: string) => `/expenses/${id}:submit`,
    approve: (id: string) => `/expenses/${id}:approve`,
    reject: (id: string) => `/expenses/${id}:reject`,
    markPaid: (id: string) => `/expenses/${id}:mark-paid`,
    reverse: (id: string) => `/expenses/${id}:reverse`,
  },
  /** `/budgets`: read with `fees.expense.view`, written with `fees.budget.create`; `:approve` needs `fees.budget.approve`. No delete. */
  budgets: {
    list: "/budgets",
    detail: (id: string) => `/budgets/${id}`,
    approve: (id: string) => `/budgets/${id}:approve`,
  },
  /** `/fee-heads`: read with `fees.fee-structure.view`, written with `fees.fee-structure.create|update|delete`. */
  feeHeads: {
    list: "/fee-heads",
    detail: (id: string) => `/fee-heads/${id}`,
  },
  /** `/fee-structures` (`fees.fee-structure.view|create|update|delete`) and its lifecycle colon-actions, which need `.update`. */
  feeStructures: {
    list: "/fee-structures",
    detail: (id: string) => `/fee-structures/${id}`,
    /** Colon-action, not a nested path: the registered route is `/fee-structures/{id}:activate`. */
    activate: (id: string) => `/fee-structures/${id}:activate`,
    archive: (id: string) => `/fee-structures/${id}:archive`,
  },
  /** `/fee-schedules` (`fees.fee-structure.*`, the same keys as the structure): a structure's lines. */
  feeSchedules: {
    list: "/fee-schedules",
    detail: (id: string) => `/fee-schedules/${id}`,
  },
  /** Admissions (`endpoints-admissions.ts`): campaigns through enrollment. */
  admissions: admissionsEndpoints,
  /** The library (`endpoints-library.ts`): the catalogue, loans, fines and settings. */
  library: libraryEndpoints,
  /** Inventory (`endpoints-inventory.ts`): settings, suppliers and asset categories. */
  inventory: inventoryEndpoints,
  /** The website CMS (`endpoints-website.ts`): pages, news, events, gallery, settings, menus,
   * SEO and the contact inbox. */
  website: websiteEndpoints,
  /** The platform console (`/platform/*`, platform-admin.md §16): a platform token with a second
   * factor only; a school's token gets 404. Colon-actions, not nested paths. */
  platform: {
    tenants: "/platform/tenants",
    tenant: (id: string) => `/platform/tenants/${id}`,
    tenantAction: (id: string, action: string) => `/platform/tenants/${id}:${action}`,
    tenantJob: (id: string, jobId: string) => `/platform/tenants/${id}/jobs/${jobId}`,
    tenantJobDownload: (id: string, jobId: string) =>
      `/platform/tenants/${id}/jobs/${jobId}:download`,
    tenantUsage: (id: string) => `/platform/tenants/${id}/usage`,
    /** The school's users the console may impersonate (`?q=&role=`). */
    tenantUsers: (id: string) => `/platform/tenants/${id}/users`,
    subscription: (id: string) => `/platform/tenants/${id}/subscription`,
    subscriptionAction: (id: string, action: string) =>
      `/platform/tenants/${id}/subscription:${action}`,
    overrides: (id: string) => `/platform/tenants/${id}/feature-overrides`,
    override: (id: string, overrideId: string) =>
      `/platform/tenants/${id}/feature-overrides/${overrideId}`,
    plans: "/platform/plans",
    plan: (id: string) => `/platform/plans/${id}`,
    featureFlags: "/platform/feature-flags",
    featureFlag: (id: string) => `/platform/feature-flags/${id}`,
    report: (key: string) => `/platform/reports/${key}`,
  },
  ...communicationEndpoints,
  ...hrEndpoints,
  ...certificatesEndpoints,
  ...reportingEndpoints,
  ...staffEndpoints,
  ...transportEndpoints,
} as const;
